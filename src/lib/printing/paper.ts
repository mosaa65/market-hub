export type PrintOrientation = "portrait" | "landscape";
export type PrintPaperId = "a4" | "a5" | "thermal-80" | "thermal-58";

export interface PrintPaperProfile {
  id: PrintPaperId;
  nameAr: string;
  nameEn: string;
  widthMm: number;
  heightMm: number | null;
  orientation: PrintOrientation;
  marginsMm: { top: number; right: number; bottom: number; left: number };
  thermal: boolean;
}

export const PRINT_PAPERS: Record<PrintPaperId, PrintPaperProfile> = {
  a4: {
    id: "a4",
    nameAr: "A4",
    nameEn: "A4",
    widthMm: 210,
    heightMm: 297,
    orientation: "portrait",
    marginsMm: { top: 10, right: 10, bottom: 12, left: 10 },
    thermal: false,
  },
  a5: {
    id: "a5",
    nameAr: "A5",
    nameEn: "A5",
    widthMm: 148,
    heightMm: 210,
    orientation: "portrait",
    marginsMm: { top: 8, right: 8, bottom: 10, left: 8 },
    thermal: false,
  },
  "thermal-80": {
    id: "thermal-80",
    nameAr: "حراري 80mm",
    nameEn: "Thermal 80mm",
    widthMm: 80,
    heightMm: null,
    orientation: "portrait",
    marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
    thermal: true,
  },
  "thermal-58": {
    id: "thermal-58",
    nameAr: "حراري 58mm",
    nameEn: "Thermal 58mm",
    widthMm: 58,
    heightMm: null,
    orientation: "portrait",
    marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
    thermal: true,
  },
};

export function paperCss(profile: PrintPaperProfile, orientation = profile.orientation): string {
  const width =
    orientation === "landscape" && profile.heightMm ? profile.heightMm : profile.widthMm;
  const height =
    orientation === "landscape" && profile.heightMm ? profile.widthMm : profile.heightMm;
  const size = height ? `size:${width}mm ${height}mm;` : "";
  const m = profile.marginsMm;
  return `@page{${size}margin:${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;} :root{--print-width:${width}mm;--print-paper-width:${width}mm;}`;
}

export function thermalPageSizeCss(paperId: PrintPaperId, contentHeightPx: number): string | null {
  const profile = PRINT_PAPERS[paperId];
  if (!profile.thermal || !Number.isFinite(contentHeightPx)) return null;

  const contentHeightMm = Math.ceil((Math.max(contentHeightPx, 300) * 25.4) / 96);
  const pageHeightMm = Math.max(30, contentHeightMm + 3);
  return `@page{size:${profile.widthMm}mm ${pageHeightMm}mm;margin:0mm;}`;
}
