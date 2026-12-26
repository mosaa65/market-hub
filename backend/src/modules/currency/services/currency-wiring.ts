/**
 * دوال ربط العملة بالمستندات (نقية عدا قراءة العملة الافتراضية من المستودع).
 * تُستخدم من المبيعات والمشتريات (المرحلة 4) والخزينة (المرحلة 5).
 */
import type { PoolClient } from "pg";
import { BusinessRuleError, ValidationError } from "../../../core/errors/domain-error";
import { round2 } from "./fx-calculator";

export interface EffectiveCurrency {
  currencyCode: string;
  exchangeRate: number;
  baseCurrencyCode: string;
}

const ISO_RE = /^[A-Z]{3}$/;

/**
 * يحل عملة المستند وسعر الصرف إلى العملة الأساسية:
 *   - إن لم تُرسل عملة: تُستخدم العملة الافتراضية للطرف (إن وُجدت) أو الأساسية.
 *   - إن كانت العملة = الأساسية: السعر 1.
 *   - وإلا: يُستخدم السعر المُرسل إن وُجد، أو يُحلّ من exchange_rates (مباشر/معكوس/عابر).
 *
 * `rateResolver` دالة يوفّرها المستدعي (تستدعي CurrencyService.resolveRateInner)
 * لتجنّب الاعتماد الدائري بين الوحدات.
 */
export async function resolveDocumentCurrency(input: {
  requestedCurrency?: string | null;
  requestedRate?: number | null;
  partyDefaultCurrency?: string | null;
  baseCurrency: string;
  date: string;
  rateResolver: (from: string, to: string, date: string) => Promise<number>;
}): Promise<EffectiveCurrency> {
  // Y5: لا افتراض YER صامت — العملة الأساسية يجب أن تُمرَّر من إعدادات المنشأة.
  const base = (input.baseCurrency ?? "").trim().toUpperCase();
  if (!ISO_RE.test(base)) {
    throw new BusinessRuleError(
      "العملة الأساسية للمنشأة غير مضبوطة في إعدادات الشركة — اضبطها قبل تسجيل أي حركة مالية",
    );
  }
  const requestedRaw = input.requestedCurrency ?? input.partyDefaultCurrency ?? base;
  const currency = String(requestedRaw).trim().toUpperCase();
  if (!ISO_RE.test(currency)) {
    throw new ValidationError(`Invalid currency code: ${requestedRaw}`);
  }
  if (currency === base) {
    return { currencyCode: base, exchangeRate: 1, baseCurrencyCode: base };
  }
  // Always resolve the authoritative rate on the server. A client-supplied
  // rate may only repeat that value; manual overrides need a separate,
  // authorized and audited workflow.
  const rate = Number(await input.rateResolver(currency, base, input.date));
  if (!(rate > 0) || !Number.isFinite(rate)) {
    throw new BusinessRuleError(
      `سعر الصرف غير صالح للعملة ${currency} مقابل ${base}. أضف سعراً من شاشة أسعار الصرف.`,
    );
  }
  if (input.requestedRate != null) {
    const requestedRate = Number(input.requestedRate);
    if (!Number.isFinite(requestedRate) || requestedRate <= 0) {
      throw new ValidationError("Exchange rate must be a positive finite number");
    }
    if (Math.abs(requestedRate - rate) > 1e-8) {
      throw new BusinessRuleError(
        `The submitted exchange rate for ${currency}/${base} does not match the server rate`,
      );
    }
  }
  return {
    currencyCode: currency,
    exchangeRate: Math.round(rate * 1e10) / 1e10,
    baseCurrencyCode: base,
  };
}

/** يحوّل قائمة أسعار/تكاليف أصلية إلى العملة الأساسية بسعر مجمّد. */
export function convertLineAmounts<T extends { originalAmount: number }>(
  lines: T[],
  exchangeRate: number,
): Array<T & { baseAmount: number }> {
  return lines.map((l) => ({ ...l, baseAmount: round2(l.originalAmount * exchangeRate) }));
}

/**
 * العملة الافتراضية للعميل/المورد (default_currency_code) إن وُجدت.
 * قراءة خفيفة مباشرة (لا منطق عمل).
 */
export async function findPartyDefaultCurrency(
  tx: PoolClient,
  table: "customers" | "suppliers",
  id: string | null | undefined,
): Promise<string | null> {
  if (!id) return null;
  if (typeof (tx as { query?: unknown })?.query !== "function") return null;
  const tbl = table === "customers" ? "public.customers" : "public.suppliers";
  const { rows } = await tx.query<{ default_currency_code: string | null }>(
    `SELECT default_currency_code::text AS default_currency_code FROM ${tbl} WHERE id = $1::uuid`,
    [id],
  );
  return rows[0]?.default_currency_code?.trim().toUpperCase() || null;
}
