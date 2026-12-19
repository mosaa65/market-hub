/**
 * Unified High-Resolution PNG Image Rendering Engine for Vortex ERP.
 *
 * Designed generically for ALL Unified Print documents (invoices, milling tickets,
 * delivery notes, receipts, statements) — reusing `renderUnifiedDocument`,
 * `withIsolatedPrintFrame`, and `html2canvas` with high-DPI scaling and crisp
 * white paper framing independent of viewport size or preview zoom.
 */

import { renderUnifiedDocument, type PrintRequest } from "./engine";
import { getUnifiedPrintSettings } from "./settings";
import type { PrintOrientation, PrintPaperId } from "./paper";
import {
  sanitizeClonedDocumentForCanvas,
  sanitizeDocumentFilename,
  withIsolatedPrintFrame,
} from "./html-capture";

export interface PngExportOptions {
  /** Pre-rendered unified HTML (preferred when capturing exact active preview state) */
  html?: string;
  /** Unified PrintRequest (used when generating PNG directly without an open preview modal) */
  request?: PrintRequest;
  /** Paper profile ID: "a4" | "a5" | "thermal-80" | "thermal-58" */
  paperId?: PrintPaperId;
  /** Orientation for standard pages */
  orientation?: PrintOrientation;
  /** Suggested file name (with or without .png) */
  filename?: string;
  /** Fallback document title */
  title?: string;
  /** Optional explicit DPI scale multiplier override */
  scale?: number;
}

export interface PngExportResult {
  blob: Blob;
  file: File;
  filename: string;
  widthPx: number;
  heightPx: number;
}

/**
 * Sanitizes a filename and ensures a `.png` extension.
 */
export function sanitizePngFilename(rawName?: string, defaultTitle = "document"): string {
  return sanitizeDocumentFilename(rawName, "png", defaultTitle);
}

/** أقصى عدد بكسلات للوحة الرسم: أقل من حد Safari على iOS (16.7 مليون بكسل). */
const MAX_CANVAS_AREA = 16_000_000;
/** أقصى طول لأي ضلع في اللوحة (Chromium/WebKit). */
const MAX_CANVAS_SIDE = 16_000;
/** عرض الصورة الناتجة المستهدف بالبكسل: واضح عند تكبيره في واتساب دون حجم مبالغ فيه. */
const TARGET_OUTPUT_WIDTH = 1600;

/**
 * Computes a crisp yet safe canvas scale factor based on paper profile and height
 * so thermal receipts and A4/A5 pages remain sharp without overflowing browser canvas limits.
 *
 * الورق الضيق (الحراري) يُكبَّر أكثر حتى تبقى نصوصه واضحة بعد ضغط تطبيقات المراسلة.
 */
export function computeSafePngScale(params: {
  widthPx: number;
  heightPx: number;
  isThermal: boolean;
  requestedScale?: number;
}): number {
  const { requestedScale } = params;
  const widthPx = Math.max(1, params.widthPx);
  const heightPx = Math.max(1, params.heightPx);
  const desired =
    requestedScale && Number.isFinite(requestedScale) && requestedScale > 0
      ? requestedScale
      : Math.min(4, Math.max(2, TARGET_OUTPUT_WIDTH / widthPx));

  const maxBySide = MAX_CANVAS_SIDE / Math.max(widthPx, heightPx);
  const maxByArea = Math.sqrt(MAX_CANVAS_AREA / (widthPx * heightPx));
  const maxAllowed = Math.floor(Math.min(maxBySide, maxByArea) * 100) / 100;
  return Math.max(1, Math.min(desired, maxAllowed));
}

/* ───────────────────── تجهيز المستند للالتقاط ───────────────────── */

/**
 * أنماط وضع الالتقاط: تزيل خلفية المعاينة الرمادية والهوامش والظلال المخصصة
 * لعرض الشاشة، وتلغي الارتفاع الأدنى للورقة حتى تنتهي الصورة عند آخر المحتوى.
 */
const CAPTURE_MODE_CSS = `
html, body {
  background: #ffffff !important;
  margin: 0 !important;
  padding: 0 !important;
  min-height: 0 !important;
  height: auto !important;
  overflow: visible !important;
}
/* قياس النص بدقة هندسية (بلا تقريب الخطوط الصغيرة) حتى يطابق القياسُ الرسمَ المكبّر
   فلا تلتف النصوص ولا تتداخل في الصورة. */
*, *::before, *::after {
  text-rendering: geometricPrecision !important;
}
`;

const NON_VISUAL_TAGS = new Set([
  "STYLE",
  "SCRIPT",
  "LINK",
  "META",
  "NOSCRIPT",
  "TEMPLATE",
  "TITLE",
]);

/**
 * يحدد "الورقة" الفعلية داخل المستند: العنصر المرئي الوحيد تحت body إن وجد،
 * وإلا body نفسه.
 */
function findPaperRoot(doc: Document): HTMLElement {
  const visible = Array.from(doc.body.children).filter((el): el is HTMLElement => {
    if (NON_VISUAL_TAGS.has(el.tagName)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  return visible.length === 1 ? visible[0] : doc.body;
}

function forceStyle(el: HTMLElement, prop: string, value: string) {
  el.style.setProperty(prop, value, "important");
}

/**
 * يستبدل روابط خطوط Google بأنماط مضمّنة حتى يقرأها محرك الالتقاط ويضمّن
 * الخط داخل الصورة؛ بدونها تُرسم العربية بخط بديل وتختل مواضع النصوص.
 */
async function inlineRemoteFontStylesheets(doc: Document): Promise<void> {
  const links = Array.from(
    doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]'),
  );
  await Promise.all(
    links.map(async (link) => {
      const href = link.href;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(href, { signal: controller.signal, cache: "force-cache" });
        if (!res.ok) return;
        const css = await res.text();
        const style = doc.createElement("style");
        style.setAttribute("data-capture-inline-font", href);
        style.textContent = css;
        link.replaceWith(style);
      } catch {
        // بدون اتصال: يبقى الرابط وتعمل طريقة الالتقاط الاحتياطية.
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  if (doc.fonts) {
    // استبدال الرابط يعيد تعريف الخطوط بحالة "غير محمّلة"؛ يجب تحميلها صراحةً قبل
    // القياس والالتقاط، وإلا قيس التخطيط بخط بديل ورُسمت الصورة بخط أعرض فتلتف النصوص.
    try {
      const faces = Array.from(doc.fonts as unknown as Iterable<FontFace>);
      await Promise.race([
        Promise.allSettled(faces.map((face) => face.load())),
        new Promise((r) => setTimeout(r, 5000)),
      ]);
      await Promise.race([doc.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
    } catch {
      // تجاهل
    }
  }
}

export interface CaptureBounds {
  root: HTMLElement;
  widthPx: number;
  heightPx: number;
}

/**
 * يجهز الإطار المعزول للالتقاط ويقيس حدود الورقة الفعلية:
 * الحراري من أول الإيصال لآخره، وA4/A5 بارتفاع المحتوى فقط (قد تخرج أفقية
 * عندما تكون الأصناف قليلة).
 */
export async function prepareDocumentForImageCapture(
  frameDoc: Document,
  frame: HTMLIFrameElement | null,
  fallbackWidthPx: number,
  isThermal = false,
): Promise<CaptureBounds> {
  await inlineRemoteFontStylesheets(frameDoc);

  const style = frameDoc.createElement("style");
  style.setAttribute("data-capture-mode", "true");
  style.textContent = CAPTURE_MODE_CSS;
  (frameDoc.head ?? frameDoc.documentElement).appendChild(style);

  const root = findPaperRoot(frameDoc);
  if (root !== frameDoc.body) {
    forceStyle(root, "margin", "0");
    forceStyle(root, "box-shadow", "none");
    forceStyle(root, "min-height", "0");
    forceStyle(root, "height", "auto");
  }

  // قوالب تعتمد على هامش @page للطباعة فقط تلتصق بحواف الصورة؛ نضمن هامشاً أبيض أدنى.
  const minPad = isThermal ? 6 : 18;
  const computed = frameDoc.defaultView?.getComputedStyle(root);
  if (computed) {
    for (const side of ["top", "right", "bottom", "left"] as const) {
      if ((parseFloat(computed.getPropertyValue(`padding-${side}`)) || 0) < minPad) {
        forceStyle(root, `padding-${side}`, `${minPad}px`);
      }
    }
  }

  // تصغير الإطار قبل القياس: ارتفاع نافذة الإطار لا يدخل في ارتفاع الورقة.
  if (frame) frame.style.height = "10px";
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

  const rect = root.getBoundingClientRect();
  const widthPx = Math.max(
    1,
    Math.ceil(root === frameDoc.body ? fallbackWidthPx : rect.width || fallbackWidthPx),
  );
  const heightPx = Math.max(
    120,
    Math.ceil(
      root === frameDoc.body ? root.scrollHeight : Math.max(rect.height, root.scrollHeight),
    ),
  );

  if (frame) frame.style.height = `${heightPx + 2}px`;
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

  return { root, widthPx, heightPx };
}

/**
 * يعلّم العناصر التي يظهر نصها في سطر واحد في المعاينة، ليُمنع التفافها في الصورة.
 * رسم النص بدقة أعلى (scale) يجعل عرض الحروف الصغيرة أعرض بكسور بكسل عن القياس،
 * فتنكسر عناوين وقيم قصيرة إلى سطرين وتتداخل مع ما تحتها.
 */
function markSingleLineText(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const marked = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || marked.has(parent) || !node.textContent?.trim()) continue;
    range.selectNodeContents(parent);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    if (rects.length === 0) continue;
    const top = Math.min(...rects.map((r) => r.top));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    const lineHeight = Math.max(...rects.map((r) => r.height));
    if (bottom - top <= lineHeight * 1.35) {
      parent.setAttribute(SINGLE_LINE_ATTR, "");
      marked.add(parent);
    }
  }
  range.detach?.();
}

const SINGLE_LINE_ATTR = "data-capture-single-line";

/** يتحقق أن اللوحة ليست فارغة بيضاء بالكامل (فشل صامت في بعض المتصفحات). */
function canvasLooksBlank(canvas: HTMLCanvasElement): boolean {
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return false;
    const w = canvas.width;
    const h = canvas.height;
    const samples = 24;
    for (let i = 0; i < samples; i++) {
      const x = Math.floor(((i % 6) + 0.5) * (w / 6));
      const y = Math.floor((Math.floor(i / 6) + 0.5) * (h / 4));
      const [r, g, b, a] = ctx.getImageData(x, y, 1, 1).data;
      if (a > 0 && (r < 245 || g < 245 || b < 245)) return false;
    }
    // فحص أدق لشريط علوي حيث توجد الترويسة غالباً.
    const strip = ctx.getImageData(0, 0, w, Math.min(h, Math.ceil(h * 0.25))).data;
    for (let i = 0; i < strip.length; i += 4 * 97) {
      if (strip[i + 3] > 0 && (strip[i] < 245 || strip[i + 1] < 245 || strip[i + 2] < 245)) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Strips script tags & inline onload handlers when rendering directly from a PrintRequest.
 */
function sanitizeUnifiedHtmlForCanvas(rawHtml: string): string {
  return rawHtml
    .replace(/\s+onload="[^"]*"/gi, "")
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
}

/**
 * Resolves effective HTML, paper profile, orientation, and filename from either
 * pre-rendered HTML or a `PrintRequest`.
 */
export function resolvePngRenderSource(options: PngExportOptions): {
  html: string;
  paperId: PrintPaperId;
  orientation: PrintOrientation;
  filename: string;
} {
  const req = options.request;
  const settings = req?.settings ?? getUnifiedPrintSettings();
  const docType = req?.documentType ?? req?.doc.docType ?? "customer_invoice";
  const override = settings.overrides[docType];

  const paperId: PrintPaperId =
    options.paperId ?? req?.paperId ?? override?.paperId ?? settings.paperId ?? "a4";
  const orientation: PrintOrientation =
    options.orientation ??
    req?.orientation ??
    override?.orientation ??
    settings.orientation ??
    "portrait";

  const rawHtml = options.html ?? (req ? renderUnifiedDocument(req) : "");
  if (!rawHtml.trim()) {
    throw new Error("لا يوجد محتوى مستند صالح لإنشاء الصورة.");
  }

  const rawNumber = req?.doc.number ? String(req.doc.number).trim() : "";
  const docTitle = options.title || req?.doc.title || "مستند";
  const defaultSuggestedName =
    rawNumber && rawNumber !== "—" ? `${docTitle}_${rawNumber}` : docTitle;

  return {
    html: sanitizeUnifiedHtmlForCanvas(rawHtml),
    paperId,
    orientation,
    filename: sanitizePngFilename(options.filename ?? defaultSuggestedName, "document"),
  };
}

/**
 * Renders any Unified Print document into a high-resolution PNG Blob and File.
 */
export async function exportUnifiedDocumentToPng(
  options: PngExportOptions,
): Promise<PngExportResult> {
  if (typeof window === "undefined" || !window.document) {
    throw new Error("PNG export is only supported in browser environments.");
  }

  const resolved = resolvePngRenderSource(options);

  return withIsolatedPrintFrame(
    {
      html: resolved.html,
      paperId: resolved.paperId,
      orientation: resolved.orientation,
      frameTitle: "vortex-png-engine",
    },
    async ({ frameDoc, targetWidthPx, isThermal, sanitizeCss }) => {
      const frame = (frameDoc.defaultView?.frameElement as HTMLIFrameElement | null) ?? null;
      const bounds = await prepareDocumentForImageCapture(
        frameDoc,
        frame,
        targetWidthPx,
        isThermal,
      );
      const scale = computeSafePngScale({
        widthPx: bounds.widthPx,
        heightPx: bounds.heightPx,
        isThermal,
        requestedScale: options.scale,
      });

      let canvas: HTMLCanvasElement | null = null;

      // 1) الالتقاط الأصلي عبر محرك المتصفح (SVG foreignObject): يحافظ على تشكيل
      //    الحروف العربية واتجاه النص ومواضعه كما في المعاينة تماماً.
      try {
        const { domToCanvas } = await import("modern-screenshot");
        markSingleLineText(bounds.root);
        canvas = await domToCanvas(bounds.root, {
          width: bounds.widthPx,
          height: bounds.heightPx,
          scale,
          backgroundColor: "#ffffff",
          timeout: 15000,
          maximumCanvasSize: MAX_CANVAS_SIDE,
          font: { preferredFormat: "woff2" },
          onCreateForeignObjectSvg: (svg) => {
            const style = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "style");
            style.textContent = `[${SINGLE_LINE_ATTR}]{white-space:nowrap!important}`;
            svg.insertBefore(style, svg.firstChild);
          },
        });
        if (canvasLooksBlank(canvas)) canvas = null;
      } catch (error) {
        console.warn("Native document capture failed, falling back to html2canvas", error);
        canvas = null;
      }

      // 2) احتياطي: html2canvas بنفس الحدود المقيسة.
      if (!canvas) {
        const { default: html2canvas } = await import("html2canvas");
        canvas = await html2canvas(bounds.root, {
          scale,
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          logging: false,
          width: bounds.widthPx,
          height: bounds.heightPx,
          windowWidth: targetWidthPx,
          windowHeight: bounds.heightPx,
          scrollX: 0,
          scrollY: 0,
          onclone: (clonedDoc: Document) => {
            sanitizeClonedDocumentForCanvas(clonedDoc, sanitizeCss);
            clonedDoc.documentElement.style.background = "#ffffff";
            clonedDoc.body.style.background = "#ffffff";
            clonedDoc.body.style.overflow = "visible";
            clonedDoc.body.style.margin = "0";
            // html2canvas يفكك الحروف العربية عند وجود تباعد أحرف.
            const fix = clonedDoc.createElement("style");
            fix.textContent = "*{letter-spacing:normal!important;word-spacing:normal!important}";
            clonedDoc.head.appendChild(fix);
          },
        });
      }

      const finalCanvas = canvas;
      const blob = await new Promise<Blob>((resolve, reject) => {
        finalCanvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error("تعذر تحويل المستند إلى صورة PNG."));
          },
          "image/png",
          1.0,
        );
      });

      const file = new File([blob], resolved.filename, { type: "image/png" });
      return {
        blob,
        file,
        filename: resolved.filename,
        widthPx: finalCanvas.width,
        heightPx: finalCanvas.height,
      };
    },
  );
}
