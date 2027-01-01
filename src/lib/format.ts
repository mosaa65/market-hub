import {
  amountFractionDigits,
  formatAmountNumber,
  stripBidiMarks,
  toSystemDigits,
  withCurrencySymbol,
} from "./format-preferences";

export { withCurrencySymbol, stripBidiMarks };
import { getCurrencySymbol } from "./currencies";
import {
  getCachedCompanyProfile,
  patchCompanyProfileCache,
  clearCompanyProfileCache,
  type CompanyProfile,
} from "./printing/company-profile";
import { setDefaultCurrencyResolver } from "./number-format-settings";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
/**
 * حقول العملة فقط — تُقرأ من Company Profile المركزي.
 * لم يعد هذا الملف يقرأ `localStorage` بنفسه: القراءة المباشرة للكاش
 * ممنوعة، والمصدر الوحيد هو `printing/company-profile.ts`.
 */
type CompanyCurrency = Pick<CompanyProfile, "currency">;

function readCompanyCurrency(): CompanyCurrency & { currencyCode?: string } {
  const profile = getCachedCompanyProfile();
  return { currency: profile.currency, currencyCode: profile.currencyCode };
}

/** رمز عرض لعملة: يقبل رمز ISO (USD) أو رمزًا جاهزًا (ر.ي، $). */
export function resolveCurrencySymbol(codeOrSymbol?: string | null): string {
  const raw = String(codeOrSymbol ?? "").trim();
  if (!raw) {
    const company = readCompanyCurrency();
    if (company.currency && !/^[A-Za-z]{3}$/.test(company.currency)) return company.currency;
    return getCurrencySymbol(company.currencyCode || company.currency || FALLBACK_BASE_CURRENCY);
  }
  if (/^[A-Za-z]{3}$/.test(raw)) {
    const code = raw.toUpperCase();
    const company = readCompanyCurrency();
    // عملة المنشأة: نحترم الرمز الذي اختاره المالك في الإعدادات.
    if (
      company.currencyCode &&
      company.currencyCode.toUpperCase() === code &&
      company.currency &&
      !/^[A-Za-z]{3}$/.test(company.currency)
    ) {
      return company.currency;
    }
    return getCurrencySymbol(code);
  }
  return raw;
}

// «منازل حسب العملة» تحتاج عملة المنشأة الافتراضية عند غياب عملة صريحة.
setDefaultCurrencyResolver(
  () => readCompanyCurrency().currencyCode || readCompanyCurrency().currency,
);

/** يُبقي الكاش متزامنًا مع Company Profile — من نفس الـ accessor المركزي. */
export function setCompanySettingsCache(settings: CompanyCurrency | null | undefined) {
  if (!settings) {
    clearCompanyProfileCache();
    return;
  }
  patchCompanyProfileCache({ currency: settings.currency });
}

export function getCompanyCurrencySymbol(): string {
  return resolveCurrencySymbol();
}

/**
 * فاصل غير قابل للكسر بين الرقم ورمز العملة: لا ينفصل الرمز عن الرقم في سطر آخر
 * ولا يلتصق به في RTL/LTR.
 */
export const AMOUNT_SYMBOL_GAP = "\u00A0";

export function money(n: number, currency?: string, locale?: string) {
  const settings = readCompanyCurrency();
  const currencyCode =
    currency || settings.currencyCode || settings.currency || FALLBACK_BASE_CURRENCY;
  // Numeric glyphs are a user preference, not a browser-language preference.
  // Format from Latin digits first, then let `toSystemDigits` apply the company's
  // selected digit style. Otherwise an Arabic browser locale leaks eastern
  // digits even when the user selected Latin digits in Settings.
  const numberLocale = locale || "en-US";
  const symbol = resolveCurrencySymbol(currency);
  const base = formatAmountNumber(n, { locale: numberLocale, currency: currencyCode });
  // الرمز يسار المبلغ في كل السياقات (RTL، ‎<Ltr>‎، dir="ltr").
  return withCurrencySymbol(toSystemDigits(base), symbol);
}

/** تنسيق مبلغ مع إشارة معزولة ضمن نفس اتجاه العملة والرقم. */
export function signedMoney(
  n: number,
  currency?: string,
  sign?: "+" | "-" | "−",
  locale = "en-US",
): string {
  const settings = readCompanyCurrency();
  const currencyCode =
    currency || settings.currencyCode || settings.currency || FALLBACK_BASE_CURRENCY;
  const value = Number.isFinite(n) ? n : 0;
  const resolvedSign = sign ?? (value < 0 ? "−" : "");
  const amount = toSystemDigits(
    formatAmountNumber(Math.abs(value), { locale, currency: currencyCode }),
  );
  return withCurrencySymbol(amount, resolveCurrencySymbol(currency), resolvedSign);
}

export function num(n: number, locale = "en-US") {
  return toSystemDigits(new Intl.NumberFormat(locale).format(n));
}

/**
 * دالة مركزية لتنسيق الأعداد الصحيحة والإحصائيات (أعداد العملاء، الموردين، الفواتير، الموظفين).
 * لا تضع رمز العملة أبداً.
 * مثال: 1520 → "1,520"
 */
export function formatCount(n: number | string | null | undefined, locale = "en-US"): string {
  const value = typeof n === "string" ? Number(n) : n;
  if (value == null || !Number.isFinite(value)) return "0";
  return toSystemDigits(
    new Intl.NumberFormat(locale, { maximumFractionDigits: 0, useGrouping: true }).format(value),
  );
}

/**
 * دالة مركزية لتنسيق كميات الأصناف والمخزون.
 * لا تضع رمز عملة، وتدعم إلحاق اسم الوحدة (كيس، كرتون، قطعة).
 * تزيل الأصفار الزائدة بعد الفاصلة في حال كان الرقم صحيحاً.
 */
export function formatQuantity(
  n: number | string | null | undefined,
  unit?: string | null,
  options?: { maxDecimals?: number; locale?: string },
): string {
  const value = typeof n === "string" ? Number(n) : n;
  if (value == null || !Number.isFinite(value)) return "0" + (unit ? ` ${unit}` : "");
  const maxDecimals = options?.maxDecimals ?? (Number.isInteger(value) ? 0 : 3);
  const locale = options?.locale ?? "en-US";
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
    useGrouping: true,
  }).format(value);
  const result = toSystemDigits(formatted);
  return unit ? `${result} ${unit}` : result;
}

/**
 * دالة مركزية لتنسيق النسب المئوية.
 * مثال: 15.5 → "15.5%"
 */
function formatPercent(
  n: number | string | null | undefined,
  decimals = 1,
  locale = "en-US",
): string {
  const value = typeof n === "string" ? Number(n) : n;
  if (value == null || !Number.isFinite(value)) return "0%";
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value);
  return `${toSystemDigits(formatted)}%`;
}

/**
 * يفصل القيمة الرقمية عن رمز العملة إن كان الرمز مدمجاً مسبقاً داخل النص.
 * يمنع تكرار الرمز في بطاقات الملخصات.
 */
export function splitAmountAndCurrency(
  input: string | number,
  fallbackCurrency?: string,
): { amount: string; currency: string | null } {
  if (typeof input === "number") {
    return {
      amount: formatAmountNumber(input),
      currency: fallbackCurrency || null,
    };
  }
  const str = stripBidiMarks(String(input))
    .replace(/\u00A0/g, " ")
    .trim();
  // Match common currency words/symbols: ر.ي, ر.س, د.إ, د.ك, ج.م, ISO codes, $, €, £, ريال, etc.
  const currencyMatch = str.match(
    /(?:ر\.?ي|ر\.?س|د\.?إ|د\.?ك|د\.?ب|ر\.?ع|ر\.?ق|د\.?أ|ج\.?م|ريال|\b(?:YER|SAR|USD|EUR|GBP|AED|KWD|QAR|OMR|BHD|JOD|EGP|TRY|INR|CNY|JPY)\b|\$|€|£)/i,
  );
  if (currencyMatch) {
    const symbol = currencyMatch[0];
    const cleaned = str.replace(symbol, "").trim();
    return { amount: cleaned, currency: symbol };
  }
  return { amount: str, currency: fallbackCurrency || null };
}

/**
 * عدد المنازل العشرية الحقيقية للمبلغ (حتى 9 منازل مطابقة لدقة التخزين).
 * الكسور الدقيقة الناتجة من التحويل بين الوحدات أو المتوسط المرجح (0.000333 أو
 * 2000.34568) لا تُقص إلى منزلتين، والرقم الصحيح يعود 0.
 */
export function moneyFractionDigits(n: number, max = 9): number {
  return amountFractionDigits(n, Math.max(max, 0));
}

/**
 * Money for dense table cells: always grouped with thousands separators, the real
 * fraction (up to 9 decimals) only when the amount has one, no currency symbol (the column header carries the unit).
 *
 * IMPORTANT: this is display-only. The stored value is untouched — formatting
 * never round-trips back into the database.
 *
 * المنازل = حد إعداد الدقة المركزي، بلا أصفار وهمية.
 * Examples (2 places): 12500 → "12,500" · 1234567.5 → "1,234,567.5" · 2000.34568 → "2,000.35"
 */
export function moneyCell(n: number | string | null | undefined, locale = "en-US"): string {
  const value = typeof n === "string" ? Number(n) : n;
  if (value == null || !Number.isFinite(value)) return "—";
  return toSystemDigits(formatAmountNumber(value, { locale }));
}

/**
 * Grouped integer for quantities/counts (no decimals).
 * Example: 12500 → "12,500"
 */
export function qtyCell(n: number | string | null | undefined, locale = "en-US"): string {
  const value = typeof n === "string" ? Number(n) : n;
  if (value == null || !Number.isFinite(value)) return "—";
  return toSystemDigits(
    new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: true }).format(value),
  );
}

/**
 * Currency with grouping — the full-form alternative to `money()`.
 * Example: 12500 → "ر.ي 12,500" · 12.5 → "ر.ي 12.5"
 */
function moneyGrouped(n: number, locale?: string) {
  const settings = readCompanyCurrency();
  const numberLocale = locale || "en-US";
  const currencyCode = settings.currencyCode || settings.currency || FALLBACK_BASE_CURRENCY;
  const base = formatAmountNumber(n, { locale: numberLocale, currency: currencyCode });
  return withCurrencySymbol(toSystemDigits(base), resolveCurrencySymbol());
}
