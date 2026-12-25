/**
 * إعدادات دقة العرض المركزية — المصدر الوحيد لعدد المنازل العشرية «المعروضة».
 *
 * المبدأ: التخزين والحساب بأعلى دقة (numeric(24,9) لتكاليف الوحدة و28,9 للقيم)،
 * والتقريب عند العرض فقط. هذا الإعداد لا يلمس أي قيمة مخزنة ولا حقول الإدخال؛
 * يؤثر فقط على المنسّقات المركزية (`formatAmountNumber` ومن يبني عليها: money،
 * moneyCell، formatSystemNumber، بطاقات الإحصائيات، الطباعة وPDF).
 *
 * الإعداد يمثّل «الحد الأقصى» للمنازل، لا عددًا إلزاميًا: 1500 → 1,500 و1500.5 → 1,500.5.
 *
 * الحفظ: في `company_settings.catalog_modules.numberFormat` (لكل المنشأة وكل الأجهزة)،
 * مع نسخة محلية في localStorage للإقلاع الفوري قبل وصول إعدادات الخادم.
 */

export const DISPLAY_DECIMAL_OPTIONS = [0, 1, 2, 3, 4, 5, 6] as const;
export type DisplayDecimals = (typeof DISPLAY_DECIMAL_OPTIONS)[number];

export type DecimalsSource = "fixed" | "currency";

export interface NumberFormatSettings {
  /** الحد الأقصى للمنازل العشرية المعروضة للمبالغ والأسعار والتكاليف. */
  maxDecimals: DisplayDecimals;
  /**
   * fixed: نفس الحد لكل العملات.
   * currency: منازل العملة المعيارية (ISO 4217): ريال يمني 2، دينار كويتي 3، ين 0…
   */
  source: DecimalsSource;
}

export const DEFAULT_NUMBER_FORMAT: NumberFormatSettings = { maxDecimals: 2, source: "fixed" };

const STORAGE_KEY = "vortex_number_format";
export const NUMBER_FORMAT_EVENT = "vortex_number_format_changed";

let memory: NumberFormatSettings | null = null;

function clampDecimals(value: unknown): DisplayDecimals {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_NUMBER_FORMAT.maxDecimals;
  return Math.min(6, Math.max(0, n)) as DisplayDecimals;
}

export function normalizeNumberFormat(raw: unknown): NumberFormatSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_NUMBER_FORMAT };
  const r = raw as Record<string, unknown>;
  return {
    maxDecimals:
      r.maxDecimals === undefined
        ? DEFAULT_NUMBER_FORMAT.maxDecimals
        : clampDecimals(r.maxDecimals),
    source: r.source === "currency" ? "currency" : "fixed",
  };
}

export function getNumberFormatSettings(): NumberFormatSettings {
  if (memory) return memory;
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return DEFAULT_NUMBER_FORMAT;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    memory = raw ? normalizeNumberFormat(JSON.parse(raw)) : { ...DEFAULT_NUMBER_FORMAT };
  } catch {
    memory = { ...DEFAULT_NUMBER_FORMAT };
  }
  return memory;
}

/** يطبّق الإعداد فورًا على كل المنسّقات ويُعلم الواجهة لإعادة الرسم. */
export function applyNumberFormatSettings(next: unknown): NumberFormatSettings {
  const normalized = normalizeNumberFormat(next);
  const prev = memory;
  memory = normalized;
  if (typeof window !== "undefined" && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      /* ignore quota / private mode */
    }
    if (!prev || prev.maxDecimals !== normalized.maxDecimals || prev.source !== normalized.source) {
      window.dispatchEvent?.(new Event(NUMBER_FORMAT_EVENT));
    }
  }
  return normalized;
}

/** يقرأ الإعداد من صف `company_settings` (إن وُجد) ويطبّقه. */
export function syncNumberFormatFromCompanyRow(row: Record<string, unknown> | null | undefined) {
  const catalog = row?.catalog_modules as Record<string, unknown> | null | undefined;
  if (!catalog || typeof catalog !== "object" || !("numberFormat" in catalog)) return;
  applyNumberFormatSettings(catalog.numberFormat);
}

/**
 * المتصفح يعيد منازل CLDR «العملية» (YER = 0، IQD = 0)، بينما المعيار ISO 4217
 * والمحاسبة في المنطقة تعتمد هذه القيم. نصحح هذه العملات صراحة.
 */
const ISO_MINOR_UNITS_OVERRIDES: Record<string, number> = {
  YER: 2,
  SYP: 2,
  LBP: 2,
  IQD: 3,
  IRR: 2,
};

/** منازل العملة المعيارية (ISO 4217)؛ YER = 2، KWD/BHD/OMR = 3، JPY = 0. */
export function currencyMinorUnits(currencyCode?: string | null): number {
  const code = String(currencyCode ?? "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return 2;
  if (code in ISO_MINOR_UNITS_OVERRIDES) return ISO_MINOR_UNITS_OVERRIDES[code];
  try {
    const digits = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).resolvedOptions().maximumFractionDigits;
    return Number.isFinite(digits) ? Math.min(6, Math.max(0, digits as number)) : 2;
  } catch {
    return 2;
  }
}

/**
 * الحد الأقصى للمنازل المعروضة لمبلغ (بعملة معيّنة إن وُجدت).
 * في وضع «حسب العملة» تُستخدم منازل العملة المعيارية للعملة المعروضة.
 */
export function getDisplayDecimals(
  currencyCode?: string | null,
  settings = getNumberFormatSettings(),
) {
  if (settings.source === "currency") {
    return currencyDisplayPlaces(currencyCode ?? getDefaultCurrencyCode());
  }
  return settings.maxDecimals;
}

/**
 * منازل كل عملة كما ضبطها المستخدم في كتالوج العملات (`currencies.decimal_places`).
 * تُسجَّل عند تحميل قائمة العملات؛ وفي وضع «حسب العملة» تتقدم على المعيار الدولي،
 * فما يختاره المحاسب لعملة ما هو ما يظهر في كل الشاشات.
 */
const catalogPlaces = new Map<string, number>();

export function registerCurrencyDecimals(
  rows: ReadonlyArray<{ code: string; decimal_places?: number | null }>,
) {
  let changed = false;
  for (const row of rows) {
    const code = String(row.code ?? "")
      .trim()
      .toUpperCase();
    const places = Number(row.decimal_places);
    if (!/^[A-Z]{3}$/.test(code) || !Number.isFinite(places)) continue;
    const next = Math.min(6, Math.max(0, Math.round(places)));
    if (catalogPlaces.get(code) !== next) {
      catalogPlaces.set(code, next);
      changed = true;
    }
  }
  if (changed && memory?.source === "currency" && typeof window !== "undefined") {
    window.dispatchEvent?.(new Event(NUMBER_FORMAT_EVENT));
  }
}

/** منازل العرض لعملة: إعداد الكتالوج أولًا ثم المعيار الدولي. */
export function currencyDisplayPlaces(currencyCode?: string | null): number {
  const code = String(currencyCode ?? "")
    .trim()
    .toUpperCase();
  return catalogPlaces.get(code) ?? currencyMinorUnits(code);
}

let defaultCurrencyResolver: () => string | null | undefined = () => null;
/** يحدده format.ts بعملة المنشأة حتى لا يحدث استيراد دائري. */
export function setDefaultCurrencyResolver(fn: () => string | null | undefined) {
  defaultCurrencyResolver = fn;
}
function getDefaultCurrencyCode() {
  try {
    return defaultCurrencyResolver() ?? "YER";
  } catch {
    return "YER";
  }
}

/** للاختبارات فقط. */
export function __resetNumberFormatForTests() {
  memory = null;
  catalogPlaces.clear();
}

/** يقرأ الإعداد «قيد التعديل» من نموذج إعدادات المنشأة (قبل الحفظ). */
export function readNumberFormatFromForm(form: Record<string, unknown>): NumberFormatSettings {
  const catalog = (form.catalog_modules as Record<string, unknown> | null) ?? {};
  return normalizeNumberFormat(catalog.numberFormat);
}
