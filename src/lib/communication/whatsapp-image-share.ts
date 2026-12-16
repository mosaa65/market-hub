/**
 * Unified Print PNG-to-WhatsApp Image-Only Share Service.
 *
 * Behavior guarantees:
 * 1. Sends/prepares ONLY the rendered PNG image — NEVER writes or injects text/captions.
 * 2. Validates and normalizes recipient customer phone via `normalizeWhatsAppPhone`.
 * 3. Windows / Desktop priority:
 *    - Copies `image/png` to clipboard (or downloads PNG if clipboard image write is blocked)
 *    - Launches WhatsApp Desktop (`whatsapp://send?phone={digits}`) first
 *    - Falls back cleanly to WhatsApp Web (`https://web.whatsapp.com/send?phone={digits}`)
 *      if WhatsApp Desktop does not take focus.
 * 4. Mobile / Native file-share fallback: uses `navigator.share({ files: [pngFile] })`
 *    with NO text field.
 * 5. Extensible via `WhatsAppDesktopImageBridge` for future native desktop companions.
 */

import { normalizeWhatsAppPhone } from "./phone";
import { triggerFileDownload } from "./document-share";
import type { PngExportResult } from "@/lib/printing/image-export";

export interface WhatsAppDesktopImageBridge {
  isAvailable(): Promise<boolean>;
  openChatWithImage(params: {
    phoneDigits: string;
    pngBlob: Blob;
    filename: string;
  }): Promise<boolean>;
}

export type WhatsAppImageShareStatus =
  | "shared_via_bridge"
  | "shared_native"
  | "opened_desktop_clipboard"
  | "opened_web_clipboard"
  | "opened_desktop_download"
  | "opened_web_download"
  | "popup_blocked"
  | "canceled"
  | "missing_phone"
  | "invalid_phone"
  | "failed";

export interface WhatsAppImageShareResult {
  ok: boolean;
  status: WhatsAppImageShareStatus;
  normalizedPhone: string | null;
  desktopUrl: string | null;
  webUrl: string | null;
  clipboardCopied: boolean;
  downloadedFallback: boolean;
  popupBlocked: boolean;
  filename?: string;
  message: string;
}

export interface WhatsAppImageShareOptions {
  recipientPhone: string | null | undefined;
  /** Either an already rendered PNG result or an async generator invoked on valid phone */
  png: PngExportResult | (() => Promise<PngExportResult>);
  defaultCountryDialCode?: string;
  rtl?: boolean;
  /** Optional native Windows companion bridge for direct binary attachment */
  desktopBridge?: WhatsAppDesktopImageBridge;
  /** How long (ms) to wait for WhatsApp Desktop focus change before falling back to WhatsApp Web */
  desktopProbeTimeoutMs?: number;
  /** Override platform detection for testing */
  forcePlatform?: "desktop" | "mobile";
}

/**
 * Builds a WhatsApp Desktop URI (`whatsapp://send?phone={digits}`) with NO text parameter.
 */
export function buildWhatsAppDesktopChatUrl(
  phone: string | null | undefined,
  defaultCountryDialCode?: string,
): string | null {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryDialCode);
  if (!normalized) return null;
  return `whatsapp://send?phone=${normalized}`;
}

/**
 * Builds a WhatsApp Web URL (`https://web.whatsapp.com/send?phone={digits}` on desktop,
 * or `https://wa.me/{digits}` when `useShortWaMe` is true) with NO text parameter.
 */
export function buildWhatsAppWebChatUrl(
  phone: string | null | undefined,
  defaultCountryDialCode?: string,
  useShortWaMe = false,
): string | null {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryDialCode);
  if (!normalized) return null;
  return useShortWaMe
    ? `https://wa.me/${normalized}`
    : `https://web.whatsapp.com/send?phone=${normalized}`;
}

/**
 * Detects whether the current browser runs on a desktop OS (Windows/macOS/Linux)
 * vs mobile (Android/iOS).
 */
export function isDesktopPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  const ua = navigator.userAgent || "";
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return false;
  }
  return true;
}

/**
 * Checks whether `navigator.share` supports sharing PNG image files directly.
 */
export function canNativeSharePngFile(file: File): boolean {
  if (
    typeof navigator === "undefined" ||
    typeof navigator.share !== "function" ||
    typeof navigator.canShare !== "function"
  ) {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Ensures a Blob has explicit `image/png` MIME type.
 */
function normalizePngBlob(blob: Blob): Blob {
  return blob.type === "image/png" ? blob : new Blob([blob], { type: "image/png" });
}

/**
 * Writes a PNG Blob (or Promise<Blob> for Chromium gesture preservation) to the OS clipboard.
 * Never writes text alongside the image.
 */
export async function copyPngToClipboard(pngInput: Blob | Promise<Blob>): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== "function" ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }

  try {
    if (typeof window !== "undefined" && typeof window.focus === "function") {
      window.focus();
    }

    if (pngInput instanceof Promise) {
      try {
        const normalizedPromise = pngInput.then((b) => normalizePngBlob(b));
        const item = new ClipboardItem({ "image/png": normalizedPromise });
        await navigator.clipboard.write([item]);
        return true;
      } catch {
        // Older engines reject Promise values inside ClipboardItem; wait and retry with concrete Blob
        const resolvedBlob = await pngInput;
        return await copyPngToClipboard(resolvedBlob);
      }
    }

    const pngBlob = normalizePngBlob(pngInput);
    const item = new ClipboardItem({ "image/png": pngBlob });
    await navigator.clipboard.write([item]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Attempts to launch WhatsApp Desktop via `whatsapp://send?phone=...` without navigating
 * the current ERP tab, monitors blur/visibilitychange briefly, and opens WhatsApp Web
 * if WhatsApp Desktop did not take focus.
 */
export async function launchWhatsAppDesktopWithWebFallback(params: {
  desktopUrl: string;
  webUrl: string;
  timeoutMs?: number;
}): Promise<{ target: "desktop" | "web"; popupBlocked: boolean }> {
  const { desktopUrl, webUrl, timeoutMs = 1500 } = params;

  if (typeof window === "undefined" || typeof document === "undefined") {
    return { target: "web", popupBlocked: true };
  }

  return await new Promise((resolve) => {
    let settled = false;
    let focusLost = false;
    let activeTimerId: number | null = null;

    const cleanup = () => {
      window.removeEventListener("blur", onAppSwitch);
      window.removeEventListener("pagehide", onAppSwitch);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (activeTimerId !== null) window.clearTimeout(activeTimerId);
    };

    const finishDesktop = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ target: "desktop", popupBlocked: false });
    };

    const onAppSwitch = () => {
      focusLost = true;
      finishDesktop();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        focusLost = true;
        finishDesktop();
      }
    };

    window.addEventListener("blur", onAppSwitch, { once: true });
    window.addEventListener("pagehide", onAppSwitch, { once: true });
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Trigger protocol handler through an offscreen anchor click so the current page stays intact
    try {
      const anchor = document.createElement("a");
      anchor.href = desktopUrl;
      anchor.style.position = "fixed";
      anchor.style.left = "-9999px";
      anchor.style.opacity = "0";
      anchor.setAttribute("aria-hidden", "true");
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      // Fall through to timeout fallback
    }

    if (settled) return;

    activeTimerId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();

      if (focusLost || document.visibilityState === "hidden") {
        resolve({ target: "desktop", popupBlocked: false });
        return;
      }

      const openedWin = window.open(webUrl, "_blank", "noopener,noreferrer");
      resolve({ target: "web", popupBlocked: openedWin === null });
    }, timeoutMs);
  });
}

/**
 * Orchestrates sharing any rendered Unified Print PNG to the customer's WhatsApp chat.
 * Image-only: writes NO text message, leaves final Send confirmation to the user.
 */
export async function shareUnifiedDocumentImageToWhatsApp(
  options: WhatsAppImageShareOptions,
): Promise<WhatsAppImageShareResult> {
  const rtl = options.rtl ?? true;
  const rawPhone = options.recipientPhone ? String(options.recipientPhone).trim() : "";

  if (!rawPhone) {
    return {
      ok: false,
      status: "missing_phone",
      normalizedPhone: null,
      desktopUrl: null,
      webUrl: null,
      clipboardCopied: false,
      downloadedFallback: false,
      popupBlocked: false,
      message: rtl
        ? "لا يوجد رقم هاتف مسجل للعميل في هذا المستند."
        : "No customer phone number is registered on this document.",
    };
  }

  const normalizedPhone = normalizeWhatsAppPhone(rawPhone, options.defaultCountryDialCode);
  if (!normalizedPhone) {
    return {
      ok: false,
      status: "invalid_phone",
      normalizedPhone: null,
      desktopUrl: null,
      webUrl: null,
      clipboardCopied: false,
      downloadedFallback: false,
      popupBlocked: false,
      message: rtl
        ? "رقم هاتف العميل المسجل غير صالح لفتح واتساب."
        : "The customer's registered phone number is invalid for WhatsApp.",
    };
  }

  const desktopUrl = buildWhatsAppDesktopChatUrl(normalizedPhone, options.defaultCountryDialCode);
  const desktopMode = options.forcePlatform
    ? options.forcePlatform === "desktop"
    : isDesktopPlatform();
  const webUrl = buildWhatsAppWebChatUrl(
    normalizedPhone,
    options.defaultCountryDialCode,
    !desktopMode,
  );

  // Kick off PNG rendering immediately (keeping user gesture alive for clipboard if needed)
  const pngPromise =
    typeof options.png === "function" ? options.png() : Promise.resolve(options.png);

  // Start clipboard image write synchronously via Promise<Blob> on Desktop when available
  const clipboardPromise = desktopMode
    ? copyPngToClipboard(pngPromise.then((res) => res.blob))
    : Promise.resolve(false);

  let pngResult: PngExportResult;
  try {
    pngResult = await pngPromise;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      status: "failed",
      normalizedPhone,
      desktopUrl,
      webUrl,
      clipboardCopied: false,
      downloadedFallback: false,
      popupBlocked: false,
      message: rtl
        ? `تعذر إنشاء صورة المستند: ${errMsg}`
        : `Failed to render document image: ${errMsg}`,
    };
  }

  // 1. Optional native desktop companion bridge (if present in future Windows wrapper/agent)
  if (options.desktopBridge) {
    try {
      if (await options.desktopBridge.isAvailable()) {
        const sentToBridge = await options.desktopBridge.openChatWithImage({
          phoneDigits: normalizedPhone,
          pngBlob: pngResult.blob,
          filename: pngResult.filename,
        });
        if (sentToBridge) {
          return {
            ok: true,
            status: "shared_via_bridge",
            normalizedPhone,
            desktopUrl,
            webUrl,
            clipboardCopied: false,
            downloadedFallback: false,
            popupBlocked: false,
            filename: pngResult.filename,
            message: rtl
              ? "تم تجهيز الصورة وفتح محادثة واتساب — اضغط إرسال عند المراجعة."
              : "Image attached in WhatsApp chat — click Send when ready.",
          };
        }
      }
    } catch {
      // Continue cleanly to browser flow
    }
  }

  // 2. Mobile browsers supporting native file share (attaches PNG directly with NO text)
  if (!desktopMode && canNativeSharePngFile(pngResult.file)) {
    try {
      await navigator.share({
        files: [pngResult.file],
      });
      return {
        ok: true,
        status: "shared_native",
        normalizedPhone,
        desktopUrl,
        webUrl,
        clipboardCopied: false,
        downloadedFallback: false,
        popupBlocked: false,
        filename: pngResult.filename,
        message: rtl ? "تمت مشاركة صورة المستند بنجاح." : "Document image shared successfully.",
      };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return {
          ok: false,
          status: "canceled",
          normalizedPhone,
          desktopUrl,
          webUrl,
          clipboardCopied: false,
          downloadedFallback: false,
          popupBlocked: false,
          filename: pngResult.filename,
          message: rtl ? "تم إلغاء المشاركة." : "Share canceled.",
        };
      }
      // Fall through to download + WhatsApp chat fallback
    }
  }

  // 3. Desktop Windows primary path (or mobile fallback): clipboard PNG (or download fallback) + WhatsApp Desktop -> Web
  let clipboardCopied = await clipboardPromise;
  if (!clipboardCopied && desktopMode) {
    clipboardCopied = await copyPngToClipboard(pngResult.blob);
  }

  let downloadedFallback = false;
  if (!clipboardCopied) {
    triggerFileDownload(pngResult.blob, pngResult.filename);
    downloadedFallback = true;
  }

  if (!desktopUrl || !webUrl) {
    return {
      ok: false,
      status: "invalid_phone",
      normalizedPhone: null,
      desktopUrl: null,
      webUrl: null,
      clipboardCopied,
      downloadedFallback,
      popupBlocked: false,
      filename: pngResult.filename,
      message: rtl ? "تعذر بناء رابط محادثة واتساب." : "Unable to build WhatsApp chat URL.",
    };
  }

  const launchOutcome = await launchWhatsAppDesktopWithWebFallback({
    desktopUrl,
    webUrl,
    timeoutMs: options.desktopProbeTimeoutMs ?? 1500,
  });

  if (launchOutcome.target === "web" && launchOutcome.popupBlocked) {
    return {
      ok: true,
      status: "popup_blocked",
      normalizedPhone,
      desktopUrl,
      webUrl,
      clipboardCopied,
      downloadedFallback,
      popupBlocked: true,
      filename: pngResult.filename,
      message: clipboardCopied
        ? rtl
          ? "تم نسخ صورة المستند للحافظة. اضغط لفتح محادثة واتساب ويب ثم الصق الصورة (Ctrl+V) وأرسلها."
          : "Document PNG copied to clipboard. Click to open WhatsApp Web, paste (Ctrl+V), and send."
        : rtl
          ? "تم تنزيل صورة المستند. اضغط لفتح محادثة واتساب ويب وأرفق الصورة."
          : "Document PNG downloaded. Click to open WhatsApp Web and attach the image.",
    };
  }

  const isDesktop = launchOutcome.target === "desktop";
  const status: WhatsAppImageShareStatus = isDesktop
    ? clipboardCopied
      ? "opened_desktop_clipboard"
      : "opened_desktop_download"
    : clipboardCopied
      ? "opened_web_clipboard"
      : "opened_web_download";

  const message = clipboardCopied
    ? rtl
      ? isDesktop
        ? "تم نسخ صورة الفاتورة وفتح واتساب سطح المكتب — الصق الصورة (Ctrl+V) واضغط إرسال."
        : "تم نسخ صورة الفاتورة وفتح واتساب ويب — الصق الصورة (Ctrl+V) واضغط إرسال."
      : isDesktop
        ? "Document PNG copied & WhatsApp Desktop opened — paste (Ctrl+V) and press Send."
        : "Document PNG copied & WhatsApp Web opened — paste (Ctrl+V) and press Send."
    : rtl
      ? isDesktop
        ? "تم تنزيل صورة الفاتورة وفتح واتساب سطح المكتب — أرفق الصورة واضغط إرسال."
        : "تم تنزيل صورة الفاتورة وفتح واتساب ويب — أرفق الصورة واضغط إرسال."
      : isDesktop
        ? "Document PNG downloaded & WhatsApp Desktop opened — attach image and press Send."
        : "Document PNG downloaded & WhatsApp Web opened — attach image and press Send.";

  return {
    ok: true,
    status,
    normalizedPhone,
    desktopUrl,
    webUrl,
    clipboardCopied,
    downloadedFallback,
    popupBlocked: false,
    filename: pngResult.filename,
    message,
  };
}
