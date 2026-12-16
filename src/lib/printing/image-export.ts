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

/**
 * Computes a crisp yet safe canvas scale factor based on paper profile and height
 * so thermal receipts and A4/A5 pages remain sharp without overflowing browser canvas limits.
 */
export function computeSafePngScale(params: {
  widthPx: number;
  heightPx: number;
  isThermal: boolean;
  requestedScale?: number;
}): number {
  const { widthPx, heightPx, isThermal, requestedScale } = params;
  const maxDim = Math.max(widthPx, heightPx, 1);
  const desired =
    requestedScale && Number.isFinite(requestedScale) && requestedScale > 0
      ? requestedScale
      : isThermal
        ? 3
        : heightPx > 2600
          ? 1.75
          : 2.25;

  // Keep max rendered canvas side under 7200px to stay safely below Chromium/WebKit limits
  const maxAllowed = Math.max(1, Math.floor((7200 / maxDim) * 100) / 100);
  return Math.max(1, Math.min(desired, maxAllowed));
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

  const { default: html2canvas } = await import("html2canvas");
  const resolved = resolvePngRenderSource(options);

  return withIsolatedPrintFrame(
    {
      html: resolved.html,
      paperId: resolved.paperId,
      orientation: resolved.orientation,
      frameTitle: "vortex-png-engine",
    },
    async ({ targetElement, targetWidthPx, scrollHeightPx, isThermal, sanitizeCss }) => {
      const scale = computeSafePngScale({
        widthPx: targetWidthPx,
        heightPx: scrollHeightPx,
        isThermal,
        requestedScale: options.scale,
      });

      const canvas = await html2canvas(targetElement, {
        scale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#ffffff",
        logging: false,
        width: targetWidthPx,
        height: scrollHeightPx,
        windowWidth: targetWidthPx,
        windowHeight: scrollHeightPx,
        scrollX: 0,
        scrollY: 0,
        onclone: (clonedDoc: Document) => {
          sanitizeClonedDocumentForCanvas(clonedDoc, sanitizeCss);
          clonedDoc.documentElement.style.background = "#ffffff";
          clonedDoc.body.style.background = "#ffffff";
          clonedDoc.body.style.overflow = "visible";
          clonedDoc.body.style.margin = "0";
        },
      });

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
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
        widthPx: canvas.width,
        heightPx: canvas.height,
      };
    },
  );
}
