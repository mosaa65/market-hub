/**
 * عملة المستند المطبوع — المصدر الواحد لكل القوالب (حراري، A4، A5، PDF، ESC/POS).
 *
 * المشكلة التي يحلها: كل قالب كان يقرر العملة بنفسه (`doc.currency ?? "ر.ي"` في
 * بعضها و`""` في غيرها)، ففاتورة بالدولار تُطبع بالريال، وعملة المنشأة غير
 * اليمنية تختفي، ولا يظهر سعر الصرف ولا المعادل بالعملة الأساسية.
 *
 * `normalizePrintDocument` يُستدعى في محرك الطباعة قبل أي قالب، فيضمن أن كل
 * مستند يحمل: رمز العملة، رمز ISO، سعر الصرف، العملة الأساسية، والمتبقي.
 */
import { getCachedCompanyProfile } from "./company-profile";
import { resolveCurrencySymbol } from "@/lib/format";
import { KNOWN_CURRENCIES, knownCurrency } from "@/lib/currency/currency-catalog";
import type { UnifiedDocumentData } from "@/lib/templates/types";

const ISO_CODE = /^[A-Za-z]{3}$/;

function isIsoCode(value: unknown): value is string {
  return typeof value === "string" && ISO_CODE.test(value.trim());
}

/** العملة الأساسية للمنشأة (رمز ISO + رمز العرض). */
export function companyBaseCurrency(): { code: string; symbol: string } {
  const company = getCachedCompanyProfile();
  const code = (
    company.currencyCode ||
    (isIsoCode(company.currency) ? company.currency : "") ||
    "YER"
  ).toUpperCase();
  return { code, symbol: resolveCurrencySymbol(code) };
}

/** يستنتج رمز ISO من رمز عرض (ر.ي → YER، $ → USD) عند غياب الرمز الصريح. */
function codeForSymbol(symbol: string, base: { code: string; symbol: string }): string | undefined {
  const trimmed = symbol.trim();
  if (!trimmed) return undefined;
  if (trimmed === base.symbol) return base.code;
  return KNOWN_CURRENCIES.find((currency) => currency.symbol === trimmed)?.code;
}

/** الاسم العربي/الإنجليزي للعملة: دولار أمريكي (USD). */
export function currencyDisplayName(code: string | undefined, rtl = true): string {
  if (!code) return "";
  const upper = code.toUpperCase();
  const known = knownCurrency(upper);
  if (known) return rtl ? known.name_ar : known.name_en;
  try {
    return new Intl.DisplayNames([rtl ? "ar" : "en"], { type: "currency" }).of(upper) || upper;
  } catch {
    return upper;
  }
}

function finiteOrUndefined(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * يكمل بيانات العملة والمبالغ في المستند دون تغيير أي مبلغ مُمرّر.
 * دالة نقية قابلة للاستدعاء أكثر من مرة (idempotent).
 */
export function normalizePrintDocument(doc: UnifiedDocumentData): UnifiedDocumentData {
  const base = doc.baseCurrencyCode
    ? {
        code: doc.baseCurrencyCode.toUpperCase(),
        symbol: doc.baseCurrency || resolveCurrencySymbol(doc.baseCurrencyCode),
      }
    : companyBaseCurrency();

  let code = doc.currencyCode?.trim().toUpperCase() || undefined;
  let symbol = doc.currency?.trim() || undefined;
  // مستندات قديمة تمرر رمز ISO في حقل الرمز (currency: "USD").
  if (symbol && isIsoCode(symbol)) {
    code = code || symbol.toUpperCase();
    symbol = undefined;
  }
  if (!code && symbol) code = codeForSymbol(symbol, base);
  if (!code) code = base.code;
  if (!symbol) symbol = resolveCurrencySymbol(code);

  const isForeign = code !== base.code;
  const rate = finiteOrUndefined(doc.exchangeRate);
  const exchangeRate = !isForeign ? 1 : rate && rate > 0 ? rate : undefined;

  const total = finiteOrUndefined(doc.total);
  const paid = finiteOrUndefined(doc.paid);
  // `paid` في الفواتير يشمل المسوّى من رصيد الطرف (advance_applied)؛ لا يُطرح مرتين.
  const balance =
    finiteOrUndefined(doc.balance) ??
    (total !== undefined && paid !== undefined
      ? Math.max(0, Math.round((total - paid) * 1e9) / 1e9)
      : undefined);

  return {
    ...doc,
    currency: symbol,
    currencyCode: code,
    exchangeRate,
    baseCurrencyCode: base.code,
    baseCurrency: base.symbol,
    balance,
  };
}

/** هل المستند بعملة غير الأساسية مع سعر صرف معروف؟ */
export function isForeignPrintDocument(doc: UnifiedDocumentData): boolean {
  return Boolean(
    doc.currencyCode &&
    doc.baseCurrencyCode &&
    doc.currencyCode.toUpperCase() !== doc.baseCurrencyCode.toUpperCase(),
  );
}
