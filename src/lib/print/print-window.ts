import {
  PRINT_PAPERS,
  thermalPageSizeCss,
  type PrintPaperId,
  type PrintPaperProfile,
} from "../printing/paper";

function detectPrintPaper(
  doc: Document,
  fallbackId: PrintPaperId = "a4",
): {
  paperId: PrintPaperId;
  profile: PrintPaperProfile;
} {
  const profileStyle = doc.querySelector<HTMLElement>(
    "style[data-paper-id], style[data-print-profile]",
  );
  const rawPaperId = (profileStyle?.dataset.paperId ?? profileStyle?.dataset.printProfile) as
    PrintPaperId | undefined;
  const paperId: PrintPaperId = rawPaperId && PRINT_PAPERS[rawPaperId] ? rawPaperId : fallbackId;
  return { paperId, profile: PRINT_PAPERS[paperId] };
}

function preparePrintPageSize(
  iframe: HTMLIFrameElement,
  printWindow: Window,
  fallbackId: PrintPaperId = "a4",
): void {
  const doc = printWindow.document;
  const { paperId, profile } = detectPrintPaper(doc, fallbackId);

  // Set the iframe dimensions to match the actual physical paper profile so layout
  // and media queries settle at the proper dimensions instead of wrapping inside 1px.
  iframe.style.width = `${profile.widthMm}mm`;
  if (profile.heightMm) {
    iframe.style.height = `${profile.heightMm}mm`;
  }
  void doc.documentElement.getBoundingClientRect();

  if (profile.thermal) {
    const applyPageSize = () => {
      const contentHeightPx = Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight);
      const css = thermalPageSizeCss(paperId, contentHeightPx);
      if (!css) return;

      let style = doc.querySelector<HTMLStyleElement>("style[data-thermal-print-page]");
      if (!style) {
        style = doc.createElement("style");
        style.media = "print";
        style.dataset.thermalPrintPage = "true";
        doc.head.appendChild(style);
      }
      style.textContent = css;
    };

    applyPageSize();
    printWindow.addEventListener("beforeprint", applyPageSize);
  }
}

/**
 * Shared print-window plumbing.
 *
 * Printing happens inside a hidden iframe so we never print the app shell
 * (sidebar / navbar / controls) and never open an extra about:blank tab.
 * Every print workflow (statements, reports, invoices) funnels through here
 * so there is exactly one place that owns the print lifecycle.
 */

export interface OpenPrintWindowOptions {
  /** Suggested title for the document (used as default PDF file name in Save as PDF) */
  title?: string;
}

export function openPrintWindow(html: string, options?: OpenPrintWindowOptions): void {
  if (typeof window === "undefined") return;

  const paperMatch =
    html.match(/data-paper-id="([^"]+)"/i) ?? html.match(/data-print-profile="([^"]+)"/i);
  const detectedPaperId = (paperMatch?.[1] as PrintPaperId) || "a4";
  const initialProfile = PRINT_PAPERS[detectedPaperId] ?? PRINT_PAPERS.a4;
  const initialWidth = initialProfile.widthMm;
  const initialHeight = initialProfile.heightMm ?? 297;

  const iframe = document.createElement("iframe");
  iframe.setAttribute("title", options?.title || "print");
  iframe.setAttribute("aria-hidden", "true");
  // Set dimensions matching paper profile right from creation so initial layout calculates accurately
  iframe.style.cssText = `position:fixed;top:0;left:0;width:${initialWidth}mm;height:${initialHeight}mm;border:0;opacity:0;pointer-events:none;z-index:-9999;`;
  document.body.appendChild(iframe);

  const cw = iframe.contentWindow;
  if (!cw) {
    iframe.remove();
    return;
  }

  const cleanup = () => iframe.remove();

  /** ينتظر تحميل الخطوط والصور داخل الـiframe قبل فتح نافذة الطباعة. */
  const settle = async (): Promise<void> => {
    const doc = cw.document;
    if (doc.fonts) {
      try {
        await doc.fonts.ready;
      } catch {
        // تجاهل — نكمل بالطباعة حتى لو فشل تقرير الخطوط
      }
    }
    const images = Array.from(doc.images);
    if (images.length > 0) {
      await Promise.all(
        images.map((img) => {
          if (img.complete) return Promise.resolve();
          return new Promise<void>((resolve) => {
            img.addEventListener("load", () => resolve(), { once: true });
            img.addEventListener("error", () => resolve(), { once: true });
          });
        }),
      );
    }
    // إطارا رسم لضمان اكتمال التخطيط النهائي
    await new Promise<void>((resolve) =>
      cw.requestAnimationFrame(() => cw.requestAnimationFrame(() => resolve())),
    );
  };

  iframe.onload = () => {
    void settle().then(() => {
      preparePrintPageSize(iframe, cw, detectedPaperId);
      const cleanTitle = options?.title?.trim();
      let prevParentTitle: string | null = null;
      if (cleanTitle) {
        cw.document.title = cleanTitle;
        prevParentTitle = document.title;
        document.title = cleanTitle;
      }
      cw.focus();
      cw.print();
      if (prevParentTitle !== null) {
        window.setTimeout(() => {
          document.title = prevParentTitle!;
        }, 2000);
      }
      window.setTimeout(cleanup, 2000);
    });
  };
  cw.document.open();
  cw.document.write(html);
  cw.document.close();
}
