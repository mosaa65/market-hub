/**
 * Report Identity — إعدادات هوية التقارير والمستندات المطبوعة.
 *
 * مصدر واحد لكل ما يظهر في رأس التقارير: الألوان، الشعار اللفظي، وإظهار
 * معلومات المنشأة والتوقيعات وترقيم الصفحات. يقرأه محرك الطباعة الموحّد
 * (`luxury-document.ts`) فتنعكس أي تغييرات على كل التقارير والكشوف
 * والمستندات دون تعديل أي قالب بمفرده.
 *
 * التخزين: `company_settings.catalog_modules.reportIdentity` (JSONB موجود
 * مسبقاً) — لا تغيير في هيكل قاعدة البيانات. يصل إلى هنا عبر كاش
 * Company Profile الذي يحفظ صف الإعدادات كاملاً.
 */

export interface ReportIdentity {
  /** اللون الأساسي (الكحلي) — رؤوس الجداول وشارة العنوان والبطاقات. */
  primaryColor: string;
  /** لون التمييز (الذهبي) — الخطوط والأيقونات وبطاقة الرصيد. */
  accentColor: string;
  /** عبارة قصيرة تحت اسم المنشأة. */
  tagline: string;
  showLogo: boolean;
  showCompanyName: boolean;
  showTagline: boolean;
  showAddress: boolean;
  showContacts: boolean;
  showTaxNumber: boolean;
  /** تاريخ ووقت الإصدار أعلى التقرير. */
  showIssuedAt: boolean;
  showSignatures: boolean;
  /** مسميات التوقيعات؛ الفارغ يعني مسميات المستند الافتراضية. */
  signatureLabels: string[];
  showPageNumbers: boolean;
  /** الزخارف الهندسية الخفيفة في زاوية الرأس. */
  showDecorations: boolean;
  /** إطار الصفحة: موجة علوية وشريط سفلي يحمل رقم الصفحة في كل صفحة. */
  showPageFrame: boolean;
  /** رمز العملة في خلايا الجداول: آخر عمود مالي فقط، كل الأعمدة، أو بدون. */
  tableCurrency: ReportTableCurrency;
}

export type ReportTableCurrency = "last" | "all" | "none";
export const REPORT_TABLE_CURRENCY_MODES: ReportTableCurrency[] = ["last", "all", "none"];

export const DEFAULT_PRIMARY_COLOR = "#0f1f3a";
export const DEFAULT_ACCENT_COLOR = "#b8914f";

export const DEFAULT_REPORT_IDENTITY: ReportIdentity = {
  primaryColor: DEFAULT_PRIMARY_COLOR,
  accentColor: DEFAULT_ACCENT_COLOR,
  tagline: "",
  showLogo: true,
  showCompanyName: true,
  showTagline: true,
  showAddress: true,
  showContacts: true,
  showTaxNumber: true,
  showIssuedAt: true,
  showSignatures: true,
  signatureLabels: [],
  showPageNumbers: true,
  showDecorations: true,
  showPageFrame: true,
  tableCurrency: "last",
};

/** باليتة مقترحة للون الأساسي. */
export const IDENTITY_PRIMARY_PALETTE: { color: string; labelAr: string; labelEn: string }[] = [
  { color: "#0f1f3a", labelAr: "كحلي فخم", labelEn: "Royal navy" },
  { color: "#13294b", labelAr: "كحلي ملكي", labelEn: "Deep navy" },
  { color: "#1f2937", labelAr: "فحمي وقور", labelEn: "Charcoal" },
  { color: "#0f3b3a", labelAr: "زمردي داكن", labelEn: "Dark emerald" },
  { color: "#3b1f2b", labelAr: "عنابي داكن", labelEn: "Burgundy" },
];

/** باليتة مقترحة للون التمييز. */
export const IDENTITY_ACCENT_PALETTE: { color: string; labelAr: string; labelEn: string }[] = [
  { color: "#b8914f", labelAr: "ذهبي هادئ", labelEn: "Soft gold" },
  { color: "#c9a25a", labelAr: "ذهبي لامع", labelEn: "Bright gold" },
  { color: "#9c7a3c", labelAr: "برونزي", labelEn: "Bronze" },
  { color: "#8a9bb0", labelAr: "فضي", labelEn: "Silver" },
  { color: "#2f8f83", labelAr: "فيروزي", labelEn: "Teal" },
];

const HEX = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value.trim());
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** يقبل أي قيمة مخزنة (قديمة أو ناقصة أو تالفة) ويعيد إعدادات سليمة كاملة. */
export function normalizeReportIdentity(raw: unknown): ReportIdentity {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_REPORT_IDENTITY;
  const labels = Array.isArray(r.signatureLabels)
    ? r.signatureLabels.slice(0, 3).map((l) =>
        String(l ?? "")
          .trim()
          .slice(0, 40),
      )
    : [];
  return {
    primaryColor: isHexColor(r.primaryColor) ? r.primaryColor.trim() : d.primaryColor,
    accentColor: isHexColor(r.accentColor) ? r.accentColor.trim() : d.accentColor,
    tagline: typeof r.tagline === "string" ? r.tagline.trim().slice(0, 80) : d.tagline,
    showLogo: bool(r.showLogo, d.showLogo),
    showCompanyName: bool(r.showCompanyName, d.showCompanyName),
    showTagline: bool(r.showTagline, d.showTagline),
    showAddress: bool(r.showAddress, d.showAddress),
    showContacts: bool(r.showContacts, d.showContacts),
    showTaxNumber: bool(r.showTaxNumber, d.showTaxNumber),
    showIssuedAt: bool(r.showIssuedAt, d.showIssuedAt),
    showSignatures: bool(r.showSignatures, d.showSignatures),
    signatureLabels: labels.some(Boolean) ? labels : [],
    showPageNumbers: bool(r.showPageNumbers, d.showPageNumbers),
    showDecorations: bool(r.showDecorations, d.showDecorations),
    showPageFrame: bool(r.showPageFrame, d.showPageFrame),
    tableCurrency: REPORT_TABLE_CURRENCY_MODES.includes(r.tableCurrency as ReportTableCurrency)
      ? (r.tableCurrency as ReportTableCurrency)
      : d.tableCurrency,
  };
}

/** يقرأ الإعدادات من صف company_settings (catalog_modules.reportIdentity). */
export function reportIdentityFromRow(
  row: Record<string, unknown> | null | undefined,
): ReportIdentity {
  const modules = row?.catalog_modules;
  const raw =
    modules && typeof modules === "object"
      ? (modules as Record<string, unknown>).reportIdentity
      : undefined;
  return normalizeReportIdentity(raw);
}

// ---------------------------------------------------------------------------
// Color derivation
// ---------------------------------------------------------------------------

function toRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3)
    h = h
      .split("")
      .map((c) => c + c)
      .join("");
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** يمزج اللون مع الأبيض (amount 0..1 = نسبة الأبيض). */
export function tint(hex: string, amount: number): string {
  const [r, g, b] = toRgb(hex);
  return toHex([r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount]);
}

/** يغمّق اللون (amount 0..1). */
export function shade(hex: string, amount: number): string {
  const [r, g, b] = toRgb(hex);
  return toHex([r * (1 - amount), g * (1 - amount), b * (1 - amount)]);
}

export interface IdentityPalette {
  ink: string;
  ink2: string;
  gold: string;
  gold2: string;
  goldSoft: string;
  ivory: string;
  line: string;
  line2: string;
  zebra: string;
}

export function identityPalette(identity: ReportIdentity): IdentityPalette {
  const ink = identity.primaryColor;
  const gold = identity.accentColor;
  return {
    ink,
    ink2: tint(ink, 0.14),
    gold,
    gold2: tint(gold, 0.38),
    goldSoft: tint(gold, 0.86),
    ivory: tint(gold, 0.95),
    line: tint(gold, 0.78),
    line2: tint(gold, 0.6),
    zebra: tint(gold, 0.965),
  };
}
