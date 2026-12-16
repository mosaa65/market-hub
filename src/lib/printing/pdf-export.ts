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

import { openPrintWindow } from "../print/print-window";
import type { PrintPaperId, PrintOrientation } from "./paper";
import {
  getPaperWidthPx,
  sanitizeClonedDocumentForCanvas,
  sanitizeDocumentFilename,
  withIsolatedPrintFrame,
} from "./html-capture";

export { getPaperWidthPx };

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

/**
 * Sanitizes a filename for cross-platform PDF download and share.
 */
export function sanitizePdfFilename(rawName?: string, defaultTitle = "document"): string {
  return sanitizeDocumentFilename(rawName, "pdf", defaultTitle);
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
  const filename = sanitizePdfFilename(options.filename, options.title);

  return withIsolatedPrintFrame(
    {
      html: options.html,
      paperId: options.paperId,
      orientation: options.orientation,
      frameTitle: "vortex-pdf-engine",
    },
    async ({
      targetElement,
      targetWidthPx,
      scrollHeightPx,
      profile,
      orientation,
      isThermal,
      sanitizeCss,
    }) => {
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
            sanitizeClonedDocumentForCanvas(clonedDoc, sanitizeCss);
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

      const blob = (await (html2pdf() as any)
        .set(pdfOptions)
        .from(targetElement)
        .outputPdf("blob")) as Blob;

      const file = new File([blob], filename, { type: "application/pdf" });
      return { blob, file, filename };
    },
  );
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
