/**
 * Shared Offscreen Document Rendering & Sanitization Helpers.
 * Used by both PDF export and high-DPI PNG image capture pipelines so
 * isolated iframe layout, font/image readiness, paper sizing, and modern
 * CSS color sanitization stay consistent without duplication.
 */

import {
  PRINT_PAPERS,
  type PrintOrientation,
  type PrintPaperId,
  type PrintPaperProfile,
} from "./paper";

const MODERN_COLOR_REGEX =
  /(?:oklch|oklab|lch|lab|color-mix|color)\([^()]*(?:\([^()]*\)[^()]*)*\)/gi;

/**
 * Resolves modern CSS color expressions to standard rgb/hex using an offscreen canvas context.
 */
export function createColorSanitizer(): (cssText: string) => string {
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
  return orientation === "landscape" ? 1123 : 794;
}

/**
 * Sanitizes a filename and ensures the requested extension.
 */
export function sanitizeDocumentFilename(
  rawName: string | undefined,
  extension: "pdf" | "png",
  defaultTitle = "document",
): string {
  const base = (rawName || defaultTitle).trim();
  const cleaned = base
    .replace(/\.(?:pdf|png)$/i, "")
    .replace(/[^\p{L}\p{N}_.-]/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  const finalBase = cleaned.length > 0 ? cleaned : defaultTitle;
  return `${finalBase}.${extension}`;
}

/**
 * Cleans cloned HTML document stylesheets and modern color functions before html2canvas runs.
 */
export function sanitizeClonedDocumentForCanvas(
  clonedDoc: Document,
  sanitizeCss: (cssText: string) => string = createColorSanitizer(),
): void {
  // Remove parent-application Tailwind stylesheets (which contain oklch)
  // Keep only Google Fonts or embedded webfonts.
  clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
    const href = link.getAttribute("href") || "";
    if (!href.includes("fonts.googleapis.com") && !href.includes("fonts.gstatic.com")) {
      link.remove();
    }
  });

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
}

export interface IsolatedPrintFrameContext {
  frameDoc: Document;
  targetElement: HTMLElement;
  targetWidthPx: number;
  scrollHeightPx: number;
  profile: PrintPaperProfile;
  orientation: PrintOrientation;
  isThermal: boolean;
  sanitizeCss: (cssText: string) => string;
}

/**
 * Mounts standalone unified print HTML inside an isolated offscreen iframe at exact paper width,
 * waits for fonts and images to settle, executes the callback, and cleans up reliably.
 */
export async function withIsolatedPrintFrame<T>(
  options: {
    html: string;
    paperId: PrintPaperId;
    orientation?: PrintOrientation;
    frameTitle?: string;
  },
  runner: (ctx: IsolatedPrintFrameContext) => Promise<T>,
): Promise<T> {
  if (typeof window === "undefined" || !window.document) {
    throw new Error("Offscreen document capture is only supported in browser environments.");
  }

  const profile = PRINT_PAPERS[options.paperId] ?? PRINT_PAPERS.a4;
  const orientation: PrintOrientation = options.orientation ?? profile.orientation ?? "portrait";
  const isThermal = Boolean(profile.thermal);
  const targetWidthPx = getPaperWidthPx(profile.id, orientation);

  const hiddenFrame = window.document.createElement("iframe");
  hiddenFrame.setAttribute("title", options.frameTitle || "vortex-capture-engine");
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

    frameDoc.open();
    frameDoc.write(options.html);
    frameDoc.close();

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

    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const scrollHeightPx = Math.max(
      frameDoc.documentElement.scrollHeight,
      frameDoc.body.scrollHeight,
      300,
    );

    // Resize hidden iframe height to actual document height so full-page captures never clip
    hiddenFrame.style.height = `${scrollHeightPx}px`;

    return await runner({
      frameDoc,
      targetElement: frameDoc.body,
      targetWidthPx,
      scrollHeightPx,
      profile,
      orientation,
      isThermal,
      sanitizeCss: createColorSanitizer(),
    });
  } finally {
    hiddenFrame.remove();
  }
}
