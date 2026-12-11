/**
 * Universal High-Fidelity PDF Generation and Sharing Engine for Vortex ERP.
 *
 * Solves:
 * 1. Mobile viewport distortion: Renders in an isolated, paper-sized offscreen sandbox
 *    (e.g. 794px for A4, 560px for A5, 302px for 80mm thermal) so PDF layout is 100%
 *    identical to physical print regardless of the user's phone, tablet, or screen size.
 * 2. Modern CSS / oklch crashes: Strips parent-application Tailwind stylesheets from
 *    cloned documents and converts any remaining modern CSS color functions (oklch, color-mix)
 *    to standard RGB/hex before html2canvas tokenization.
 * 3. Arabic font fidelity: Strictly waits for document fonts (Cairo, Tajawal, Inter) and
 *    images to load before capturing.
 * 4. Thermal receipt pagination: Generates a seamless single continuous roll for thermal
 *    paper without breaking across multiple A4 pages.
 * 5. Robust mobile sharing & download fallback: Handles Web Share API gesture expiration
 *    cleanly with instant download fallback and silences user-dismissed AbortErrors.
 */

import { PRINT_PAPERS, type PrintPaperId, type PrintOrientation } from "./paper";
import { openPrintWindow } from "../print/print-window";

export interface PdfExportOptions {
  /** The complete standalone HTML document string */
  html: string;
  /** Paper profile ID: "a4" | "a5" | "thermal-80" | "thermal-58" */
  paperId: PrintPaperId;
  /** Orientation for standard pages (default: portrait) */
  orientation?: PrintOrientation;
  /** Suggested file name */
  filename?: string;
  /** Document title for share dialog */
  title?: string;
  /** Document text summary for share dialog */
  shareText?: string;
}

export interface PdfExportResult {
  blob: Blob;
  file: File;
  filename: string;
}

const MODERN_COLOR_REGEX =
  /(?:oklch|oklab|lch|lab|color-mix|color)\([^()]*(?:\([^()]*\)[^()]*)*\)/gi;

/**
 * Resolves modern CSS color expressions to standard rgb/hex using an offscreen canvas context.
 */
function createColorSanitizer(): (cssText: string) => string {
  if (typeof window === "undefined" || !window.document) {
    return (s) => s;
  }

  const canvas = window.document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d");

  const resolveColor = (expr: string): string => {
    if (!ctx) return "#1e293b";
    try {
      ctx.fillStyle = "rgba(1, 2, 3, 0.5)";
      ctx.fillStyle = expr;
      const res = ctx.fillStyle;
      if (
        res &&
        res !== "rgba(1, 2, 3, 0.5)" &&
        !/^(?:oklch|oklab|lch|lab|color-mix|color)\(/i.test(res)
      ) {
        return res;
      }
    } catch {
      // Fallback below
    }
    if (/white/i.test(expr)) return "#ffffff";
    if (/transparent/i.test(expr)) return "rgba(0,0,0,0)";
    return "#1e293b";
  };

  return (cssText: string): string => {
    if (!MODERN_COLOR_REGEX.test(cssText)) return cssText;
    MODERN_COLOR_REGEX.lastIndex = 0;
    return cssText.replace(MODERN_COLOR_REGEX, (match) => resolveColor(match));
  };
}

/**
 * Calculates paper width in standard CSS pixels (96 DPI).
 */
export function getPaperWidthPx(
  paperId: PrintPaperId,
  orientation: PrintOrientation = "portrait",
): number {
  const profile = PRINT_PAPERS[paperId] ?? PRINT_PAPERS.a4;
  if (profile.thermal) {
    return profile.id === "thermal-58" ? 220 : 302;
  }
  if (profile.id === "a5") {
    return orientation === "landscape" ? 794 : 560;
  }
  // A4 default
  return orientation === "landscape" ? 1123 : 794;
}

/**
 * Sanitizes a filename for cross-platform PDF download and share.
 */
export function sanitizePdfFilename(rawName?: string, defaultTitle = "document"): string {
  const base = (rawName || defaultTitle).trim();
  const cleaned = base.replace(/[^\p{L}\p{N}_.-]/gu, "_").replace(/_+/g, "_");
  const finalBase = cleaned.length > 0 && cleaned !== "_" ? cleaned : "document";
  return finalBase.toLowerCase().endsWith(".pdf") ? finalBase : `${finalBase}.pdf`;
}

/**
 * Generates a high-definition PDF Blob and File from unified HTML.
 */
export async function exportUnifiedDocumentToPdf(
  options: PdfExportOptions,
): Promise<PdfExportResult> {
  if (typeof window === "undefined" || !window.document) {
    throw new Error("PDF export is only supported in browser environments.");
  }

  const { default: html2pdf } = await import("html2pdf.js");
  const profile = PRINT_PAPERS[options.paperId] ?? PRINT_PAPERS.a4;
  const orientation: PrintOrientation = options.orientation ?? profile.orientation ?? "portrait";
  const isThermal = Boolean(profile.thermal);
  const targetWidthPx = getPaperWidthPx(profile.id, orientation);
  const filename = sanitizePdfFilename(options.filename, options.title);

  // 1. Create an isolated off-screen sandbox iframe
  const hiddenFrame = window.document.createElement("iframe");
  hiddenFrame.setAttribute("title", "vortex-pdf-engine");
  hiddenFrame.setAttribute("aria-hidden", "true");
  hiddenFrame.style.cssText = `
    position: fixed;
    left: -12000px;
    top: 0;
    width: ${targetWidthPx}px;
    height: 1200px;
    border: 0;
    opacity: 0;
    pointer-events: none;
    z-index: -9999;
    background: #ffffff;
  `;
  window.document.body.appendChild(hiddenFrame);

  try {
    const frameDoc = hiddenFrame.contentDocument;
    if (!frameDoc) {
      throw new Error("تعذر الوصول إلى محرك إعداد المستند.");
    }

    // 2. Write the complete document HTML
    frameDoc.open();
    frameDoc.write(options.html);
    frameDoc.close();

    // 3. Wait for webfonts and layout (capped to avoid hanging on slow/blocked fonts)
    if (frameDoc.fonts) {
      try {
        await Promise.race([
          frameDoc.fonts.ready,
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch {
        // Continue even if fonts fail to report ready
      }
    }

    // 4. Wait for all images inside the iframe to settle (with defensive timeout)
    const images = Array.from(frameDoc.images);
    if (images.length > 0) {
      await Promise.race([
        Promise.all(
          images.map((img) => {
            if (img.complete) return Promise.resolve();
            return new Promise<void>((resolve) => {
              img.addEventListener("load", () => resolve(), { once: true });
              img.addEventListener("error", () => resolve(), { once: true });
            });
          }),
        ),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
    }

    // Wait two animation frames for styles & reflow
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const scrollHeightPx = Math.max(
      frameDoc.documentElement.scrollHeight,
      frameDoc.body.scrollHeight,
      300,
    );
    const contentHeightMm = Math.max(
      profile.heightMm ?? 0,
      Math.ceil((scrollHeightPx * 25.4) / 96) + 3,
    );

    // Limit maximum canvas scale defensively to avoid freezing weak devices or hitting canvas memory limits
    const maxPixelDimension = Math.max(targetWidthPx, scrollHeightPx);
    const safeScale = isThermal
      ? Math.min(2, Math.max(1, Math.floor(4000 / maxPixelDimension) || 1.5))
      : scrollHeightPx > 3200
        ? 1.25
        : scrollHeightPx > 1800
          ? 1.5
          : 2;

    const sanitizeCss = createColorSanitizer();

    const pdfOptions = {
      margin: 0,
      filename,
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: {
        scale: safeScale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#ffffff",
        logging: false,
        width: targetWidthPx,
        windowWidth: targetWidthPx,
        onclone: (clonedDoc: Document) => {
          // Remove parent-application Tailwind stylesheets (which contain oklch)
          // Keep only Google Fonts or embedded webfonts
          clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
            const href = link.getAttribute("href") || "";
            if (!href.includes("fonts.googleapis.com") && !href.includes("fonts.gstatic.com")) {
              link.remove();
            }
          });

          // Sanitize inline styles and style blocks for any unsupported modern color syntax
          clonedDoc.querySelectorAll("style").forEach((styleEl) => {
            if (styleEl.textContent) {
              styleEl.textContent = sanitizeCss(styleEl.textContent);
            }
          });

          clonedDoc.querySelectorAll<HTMLElement>("[style]").forEach((el) => {
            const inline = el.getAttribute("style");
            if (inline) {
              el.setAttribute("style", sanitizeCss(inline));
            }
          });
        },
      },
      jsPDF: {
        unit: "mm",
        format: isThermal
          ? [profile.widthMm, Math.max(30, contentHeightMm)]
          : profile.id === "a5"
            ? "a5"
            : "a4",
        orientation: isThermal ? "portrait" : orientation,
        compress: true,
      },
      pagebreak: isThermal
        ? { mode: [] } // Single continuous roll for thermal receipts!
        : {
            mode: ["css", "legacy"],
            avoid: [
              "tr",
              ".signatures-row",
              ".signatures-grid",
              ".luxury-header-wrap",
              ".corporate-header-wrap",
              ".parties-grid",
              ".summary-container",
              ".total-card",
              ".sig-box",
              ".invoice-barcode-bottom",
            ],
          },
    };

    const targetElement = frameDoc.body;
    const blob = (await (html2pdf() as any)
      .set(pdfOptions)
      .from(targetElement)
      .outputPdf("blob")) as Blob;

    const file = new File([blob], filename, { type: "application/pdf" });
    return { blob, file, filename };
  } finally {
    hiddenFrame.remove();
  }
}

/**
 * Downloads a PDF Blob directly to user's device.
 */
export function downloadPdfBlob(blob: Blob, filename: string): void {
  if (typeof window === "undefined" || !window.document) return;
  const url = URL.createObjectURL(blob);
  const a = window.document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  window.document.body.appendChild(a);
  a.click();
  // إلغاء الرابط لاحقًا: بعض المتصفحات (خصوصًا على الجوال) تبدأ التنزيل
  // بشكل غير متزامن، والإلغاء الفوري يقطع التنزيل.
  window.document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Shares a PDF file using navigator.share when available, with automatic
 * download fallback on desktop or when the user gesture times out.
 */
export async function shareOrDownloadPdf(params: {
  file: File;
  blob: Blob;
  filename: string;
  title?: string;
  text?: string;
  rtl?: boolean;
}): Promise<"shared" | "downloaded" | "canceled"> {
  const { file, blob, filename, title, text } = params;

  if (
    typeof navigator !== "undefined" &&
    navigator.share &&
    typeof navigator.canShare === "function"
  ) {
    let canShareFile = false;
    try {
      canShareFile = navigator.canShare({ files: [file] });
    } catch {
      canShareFile = false;
    }

    if (canShareFile) {
      try {
        await navigator.share({
          title: title || filename,
          text: text || "",
          files: [file],
        });
        return "shared";
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "canceled";
        }
        // If transient activation expired or share failed, fallback to direct download below
        console.warn("Mobile Web Share API failed or expired, falling back to download:", err);
      }
    }
  }

  // Direct download fallback
  downloadPdfBlob(blob, filename);
  return "downloaded";
  // ملاحظة: فشل navigator.share لأي سبب يعيد "downloaded" بحيث يبقى
  // الملف متاحًا للمستخدم — لا نعتبرها مشاركة ناجحة.
}

/**
 * يفتح نافذة المتصفح المخصصة لحفظ المستند كملف PDF عالي الجودة والدقة.
 * يستفيد من محرك المتصفح الأصلي لضمان خطوط عربية سليمة 100% ورسوميات متجهة.
 */
export function printDocumentAsPdf(options: {
  html: string;
  filename?: string;
  title?: string;
}): void {
  const cleanTitle = sanitizePdfFilename(options.filename, options.title).replace(/\.pdf$/i, "");
  openPrintWindow(options.html, { title: cleanTitle });
}
