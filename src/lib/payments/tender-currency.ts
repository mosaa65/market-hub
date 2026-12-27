/**
 * عملة كل جزء دفع (tender) في نقطة البيع ونقطة المشتريات — بند E6.
 *
 * بعد أن صار الصندوق متعدد العملات لم يعد الوعاء يحدد عملة الدفعة، والخادم
 * (M3) يرفض أي tender نقدي بلا عملة صريحة. هذه الدوال النقية:
 *  • تحوّل مبلغ السطر من عملته إلى الأساسية بالسعر المجمّد على السطر.
 *  • لا تفترض الأساسية أبداً عند غياب العملة، ولا سعر 1 لعملة أجنبية لم يصل سعرها.
 *  • تقترح عملة السطر: عملة الحساب البنكي/المحفظة الثابتة، وإلا العملة الأساسية.
 */
import { normalizeCurrencyCode, vesselCurrencyOf, type VesselLike } from "./vessel-currency";

export interface TenderCurrencyLine {
  /** المبلغ بعملة السطر كما أدخله الكاشير. */
  amount: number | string | null | undefined;
  currencyCode?: string | null;
  /** كم وحدة أساسية تساوي وحدة واحدة من عملة السطر. */
  exchangeRate?: number | null;
}

export type TenderCurrencyIssue = "missing_currency" | "missing_rate";

export type ResolvedTenderCurrency =
  | {
      ok: true;
      currencyCode: string;
      exchangeRate: number;
      /** المبلغ بعملة السطر. */
      originalAmount: number;
      /** المعادل بالعملة الأساسية (ما يُرسل في amount). */
      baseAmount: number;
      isForeign: boolean;
    }
  | { ok: false; issue: TenderCurrencyIssue; currencyCode: string | null; originalAmount: number };

const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

function amountOf(raw: TenderCurrencyLine["amount"]): number {
  if (raw == null) return 0;
  if (typeof raw === "string" && raw.trim() === "") return 0;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function resolveTenderCurrency(
  line: TenderCurrencyLine,
  baseCurrency: string | null | undefined,
): ResolvedTenderCurrency {
  const originalAmount = round2(amountOf(line.amount));
  const currencyCode = normalizeCurrencyCode(line.currencyCode);
  if (!currencyCode) return { ok: false, issue: "missing_currency", currencyCode, originalAmount };

  const base = normalizeCurrencyCode(baseCurrency);
  if (!base) return { ok: false, issue: "missing_currency", currencyCode, originalAmount };
  if (currencyCode === base) {
    return {
      ok: true,
      currencyCode,
      exchangeRate: 1,
      originalAmount,
      baseAmount: originalAmount,
      isForeign: false,
    };
  }

  const rate = Number(line.exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { ok: false, issue: "missing_rate", currencyCode, originalAmount };
  }
  return {
    ok: true,
    currencyCode,
    exchangeRate: rate,
    originalAmount,
    baseAmount: round2(originalAmount * rate),
    isForeign: true,
  };
}

/** المعادل بالأساسية للعرض والإجماليات؛ صفر حتى تكتمل عملة السطر وسعره. */
export function tenderBaseAmount(
  line: TenderCurrencyLine,
  baseCurrency: string | null | undefined,
): number {
  const resolved = resolveTenderCurrency(line, baseCurrency);
  return resolved.ok ? resolved.baseAmount : 0;
}

/**
 * العملة المقترحة لسطر جديد أو عند تغيير الوعاء: البنك/المحفظة بعملته الثابتة،
 * والصندوق النقدي (متعدد العملات) بالعملة الأساسية.
 */
export function suggestTenderCurrency(
  vessel: VesselLike | null | undefined,
  baseCurrency: string | null | undefined,
): string | null {
  return vesselCurrencyOf(vessel) ?? normalizeCurrencyCode(baseCurrency);
}

export interface TenderValidationLine extends TenderCurrencyLine {
  label?: string | null;
  /** يُحقق فقط للسطور التي تمر على وعاء (ليست آجلاً ولا رصيد عميل). */
  isTender: boolean;
  /** الحساب البنكي/المحفظة للسطر إن وجد، للتحقق من العملة الثابتة. */
  fixedCurrencyVessel?: VesselLike | null;
}

/**
 * أول سبب يمنع الإرسال، أو null. يطابق رفض الخادم (M3) قبل الإرسال حتى يعرف
 * الكاشير السطر الذي يحتاج تصحيحاً.
 */
export function tenderCurrencyBlockReason(
  lines: readonly TenderValidationLine[],
  baseCurrency: string | null | undefined,
  lang: "ar" | "en" = "ar",
): string | null {
  for (const line of lines) {
    if (!line.isTender || amountOf(line.amount) <= 0) continue;
    const label = line.label?.trim() || (lang === "ar" ? "طريقة الدفع" : "Payment line");
    const resolved = resolveTenderCurrency(line, baseCurrency);
    if (!resolved.ok) {
      if (resolved.issue === "missing_currency") {
        return lang === "ar"
          ? `اختر عملة «${label}» قبل الحفظ — لا تُفترض العملة الأساسية تلقائياً.`
          : `Choose a currency for "${label}" before saving — the base currency is never assumed.`;
      }
      return lang === "ar"
        ? `لا يوجد سعر صرف فعّال لعملة «${label}» (${resolved.currencyCode}) — انتظر تحميل السعر أو أضفه من أسعار الصرف.`
        : `No effective exchange rate for "${label}" (${resolved.currencyCode}) — wait for it to load or add it in exchange rates.`;
    }
    const vesselCurrency = vesselCurrencyOf(line.fixedCurrencyVessel);
    if (vesselCurrency && vesselCurrency !== resolved.currencyCode) {
      const name = line.fixedCurrencyVessel?.name_ar?.trim() || label;
      return lang === "ar"
        ? `«${name}» حسابه بعملة ${vesselCurrency} ولا يستقبل ${resolved.currencyCode} — غيّر عملة «${label}» أو الحساب.`
        : `"${name}" holds ${vesselCurrency} and cannot receive ${resolved.currencyCode} — change the currency of "${label}" or the account.`;
    }
  }
  return null;
}
