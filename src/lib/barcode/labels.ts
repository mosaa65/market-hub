/**
 * Barcode label sheets — layouts, design options and print HTML.
 *
 * Kept free of React so the preview and the printed output come from one
 * definition (sizes in mm, same fields, same symbology choice).
 */
import {
  detectLabelFormat,
  normalizeScannedCode,
  validateForFormat,
  type LabelFormat,
} from "./symbology";

export type LabelLayoutId =
  | "a4-5x13"
  | "a4-4x10"
  | "a4-3x8"
  | "a4-2x7"
  | "a4-2x5"
  | "roll-38x25"
  | "roll-50x30"
  | "roll-58x40";

export interface LabelLayout {
  id: LabelLayoutId;
  kind: "sheet" | "roll";
  cols: number;
  rows: number;
  /** Label size in millimetres. */
  widthMm: number;
  heightMm: number;
  labelAr: string;
  labelEn: string;
}

export const LABEL_LAYOUTS: LabelLayout[] = [
  {
    id: "a4-5x13",
    kind: "sheet",
    cols: 5,
    rows: 13,
    widthMm: 38,
    heightMm: 21,
    labelAr: "A4 · 65 ملصق",
    labelEn: "A4 · 65 labels",
  },
  {
    id: "a4-4x10",
    kind: "sheet",
    cols: 4,
    rows: 10,
    widthMm: 48,
    heightMm: 25,
    labelAr: "A4 · 40 ملصق",
    labelEn: "A4 · 40 labels",
  },
  {
    id: "a4-3x8",
    kind: "sheet",
    cols: 3,
    rows: 8,
    widthMm: 64,
    heightMm: 34,
    labelAr: "A4 · 24 ملصق",
    labelEn: "A4 · 24 labels",
  },
  {
    id: "a4-2x7",
    kind: "sheet",
    cols: 2,
    rows: 7,
    widthMm: 99,
    heightMm: 38,
    labelAr: "A4 · 14 ملصق",
    labelEn: "A4 · 14 labels",
  },
  {
    id: "a4-2x5",
    kind: "sheet",
    cols: 2,
    rows: 5,
    widthMm: 99,
    heightMm: 55,
    labelAr: "A4 · 10 ملصقات",
    labelEn: "A4 · 10 labels",
  },
  {
    id: "roll-38x25",
    kind: "roll",
    cols: 1,
    rows: 1,
    widthMm: 38,
    heightMm: 25,
    labelAr: "لفة حرارية 38×25",
    labelEn: "Thermal roll 38×25",
  },
  {
    id: "roll-50x30",
    kind: "roll",
    cols: 1,
    rows: 1,
    widthMm: 50,
    heightMm: 30,
    labelAr: "لفة حرارية 50×30",
    labelEn: "Thermal roll 50×30",
  },
  {
    id: "roll-58x40",
    kind: "roll",
    cols: 1,
    rows: 1,
    widthMm: 58,
    heightMm: 40,
    labelAr: "لفة حرارية 58×40",
    labelEn: "Thermal roll 58×40",
  },
];

export function getLayout(id: LabelLayoutId): LabelLayout {
  return LABEL_LAYOUTS.find((l) => l.id === id) ?? LABEL_LAYOUTS[1];
}

export interface LabelDesign {
  layout: LabelLayoutId;
  format: LabelFormat;
  showName: boolean;
  showPrice: boolean;
  showSku: boolean;
  showCompany: boolean;
  showDigits: boolean;
  /** Outline every label (useful on blank sheets for cutting). */
  showBorder: boolean;
  /** Start printing after N already-used positions on a partially used sheet. */
  skipPositions: number;
}

export const DEFAULT_LABEL_DESIGN: LabelDesign = {
  layout: "a4-4x10",
  format: "AUTO",
  showName: true,
  showPrice: true,
  showSku: false,
  showCompany: false,
  showDigits: true,
  showBorder: false,
  skipPositions: 0,
};

export interface LabelItem {
  id: string;
  name: string;
  code: string;
  sku?: string | null;
  priceText?: string;
}

/** Resolved symbology for a code, falling back to CODE128 when invalid. */
export function resolveLabelFormat(
  code: string,
  format: LabelFormat,
): Exclude<LabelFormat, "AUTO"> {
  if (format === "AUTO") return detectLabelFormat(code);
  return validateForFormat(code, format).ok ? format : "CODE128";
}

/** Barcode bar height (px in JsBarcode units) that fits the label. */
export function barHeightFor(layout: LabelLayout, design: LabelDesign): number {
  const textLines =
    Number(design.showName) +
    Number(design.showPrice) +
    Number(design.showCompany) +
    Number(design.showSku);
  const available = layout.heightMm - 4 - textLines * 3.2 - (design.showDigits ? 3 : 0);
  return Math.max(18, Math.round(available * 3.2));
}

export function labelsPerPage(layout: LabelLayout): number {
  return layout.cols * layout.rows;
}

/** Expands queue entries into the ordered list of physical labels. */
export function expandQueue<T extends { copies: number }>(entries: T[], skip = 0): (T | null)[] {
  const out: (T | null)[] = Array.from({ length: Math.max(0, skip) }, () => null);
  for (const entry of entries) {
    for (let i = 0; i < Math.max(0, entry.copies); i++) out.push(entry);
  }
  return out;
}

export function pageCount(totalLabels: number, layout: LabelLayout, skip = 0): number {
  const total = totalLabels + (layout.kind === "sheet" ? skip : 0);
  if (total <= 0) return 0;
  return layout.kind === "roll" ? total : Math.ceil(total / labelsPerPage(layout));
}

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Builds the printable HTML. `renderSvg` turns (code, format, height) into an
 * SVG string — injected so this module stays testable without a DOM.
 */
export function buildLabelsHtml(options: {
  items: (LabelItem | null)[];
  design: LabelDesign;
  companyName?: string;
  rtl: boolean;
  renderSvg: (code: string, format: Exclude<LabelFormat, "AUTO">, height: number) => string;
}): string {
  const { items, design, companyName, rtl, renderSvg } = options;
  const layout = getLayout(design.layout);
  const barHeight = barHeightFor(layout, design);
  const svgCache = new Map<string, string>();

  const cell = (item: LabelItem | null) => {
    if (!item) return `<div class="lbl empty"></div>`;
    const code = normalizeScannedCode(item.code);
    const fmt = resolveLabelFormat(code, design.format);
    const key = `${code}|${fmt}`;
    if (!svgCache.has(key)) svgCache.set(key, renderSvg(code, fmt, barHeight));
    return `<div class="lbl">
      ${design.showCompany && companyName ? `<div class="co">${esc(companyName)}</div>` : ""}
      ${design.showName ? `<div class="nm">${esc(item.name)}</div>` : ""}
      <div class="bc">${svgCache.get(key)}</div>
      ${design.showSku && item.sku ? `<div class="sku" dir="ltr">${esc(item.sku)}</div>` : ""}
      ${design.showPrice && item.priceText ? `<div class="pr">${esc(item.priceText)}</div>` : ""}
    </div>`;
  };

  const isRoll = layout.kind === "roll";
  const per = labelsPerPage(layout);
  const pages: string[] = [];
  if (isRoll) {
    for (const item of items)
      if (item) pages.push(`<section class="page roll">${cell(item)}</section>`);
  } else {
    for (let i = 0; i < items.length; i += per) {
      pages.push(
        `<section class="page sheet">${items
          .slice(i, i + per)
          .map(cell)
          .join("")}</section>`,
      );
    }
  }

  const pageCss = isRoll
    ? `@page { size: ${layout.widthMm}mm ${layout.heightMm}mm; margin: 0; }
       .page.roll { width: ${layout.widthMm}mm; height: ${layout.heightMm}mm; page-break-after: always; break-after: page; }
       .page.roll .lbl { width: 100%; height: 100%; }`
    : `@page { size: A4; margin: 6mm; }
       .page.sheet { display: grid; grid-template-columns: repeat(${layout.cols}, ${layout.widthMm}mm);
         grid-auto-rows: ${layout.heightMm}mm; justify-content: center; align-content: start;
         gap: 0; page-break-after: always; break-after: page; }
       .page.sheet:last-child { page-break-after: auto; break-after: auto; }`;

  return `<!doctype html><html dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8" />
  <title>Barcode labels</title>
  <style data-paper-id="${isRoll ? "custom" : "a4"}">
    ${pageCss}
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { font-family: "Cairo", "Tajawal", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
      -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .lbl { overflow: hidden; padding: 1.4mm 1.6mm; display: flex; flex-direction: column;
      align-items: center; justify-content: center; text-align: center; gap: 0.3mm;
      ${design.showBorder ? "outline: 0.2mm dashed #9ca3af; outline-offset: -0.2mm;" : ""} }
    .co { font-size: 6.5pt; color: #444; letter-spacing: .3px; line-height: 1.1; }
    .nm { font-size: 7.5pt; font-weight: 700; line-height: 1.15; max-height: 2.3em; overflow: hidden;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .bc { width: 100%; display: flex; justify-content: center; }
    .bc svg { max-width: 100%; height: auto; display: block; }
    .sku { font-size: 6pt; color: #333; font-family: ui-monospace, monospace; }
    .pr { font-size: 9pt; font-weight: 800; line-height: 1.1; }
  </style></head><body>${pages.join("")}</body></html>`;
}
