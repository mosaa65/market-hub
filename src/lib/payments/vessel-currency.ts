/**
 * العملة الافتراضية/المقترحة للوعاء المالي (صندوق، بنك، أو محفظة إلكترونية).
 *
 * جميع الأوعية متعددة العملات وتقبل أي عملة مفعّلة في النظام؛ لا يوجد منع بسبب
 * اختلاف عملة الدفع عن العملة الافتراضية للوعاء.
 */

export interface VesselLike {
  id: string;
  name_ar?: string | null;
  currency_code?: string | null;
  /** حقل قديم في الحسابات البنكية — يُستخدم فقط إن غاب currency_code. */
  currency?: string | null;
}

export function normalizeCurrencyCode(code: string | null | undefined): string | null {
  const value = (code ?? "").trim().toUpperCase();
  return value || null;
}

/** العملة الافتراضية/المقترحة للوعاء — أو null إن لم تكن محددة. */
export function vesselCurrencyOf(vessel: VesselLike | null | undefined): string | null {
  if (!vessel) return null;
  return normalizeCurrencyCode(vessel.currency_code) ?? normalizeCurrencyCode(vessel.currency);
}

/** جميع الأوعية متعددة العملات وتقبل جميع العملات المفعّلة، فلا يوجد عدم تطابق مانع. */
export function isVesselCurrencyMismatch(
  _paymentCurrency: string | null | undefined,
  _vessel: VesselLike | null | undefined,
): boolean {
  return false;
}

/**
 * أول وعاء من القائمة بعملة الدفع المطلوبة — يُفضَّل الافتراضي إن طابق.
 * لا يُرجع وعاءً بلا عملة محددة حتى لا نخمّن.
 */
export function findVesselForCurrency<T extends VesselLike & { is_default?: boolean | null }>(
  vessels: ReadonlyArray<T>,
  currency: string | null | undefined,
): T | undefined {
  const ccy = normalizeCurrencyCode(currency);
  if (!ccy) return undefined;
  const matches = vessels.filter((v) => vesselCurrencyOf(v) === ccy);
  return matches.find((v) => v.is_default) ?? matches[0];
}

export function vesselCurrencyMismatchMessage(
  lang: "ar" | "en",
  vessel: VesselLike,
  paymentCurrency: string,
): string {
  const vesselCcy = vesselCurrencyOf(vessel) ?? "";
  const ccy = normalizeCurrencyCode(paymentCurrency) ?? "";
  const name = vessel.name_ar?.trim() || "";
  return lang === "ar"
    ? `«${name}» حسابه بعملة ${vesselCcy} ولا يستقبل ${ccy} — اختر صندوقاً أو حساباً بعملة ${ccy}، أو غيّر عملة الدفع إلى ${vesselCcy}.`
    : `"${name}" holds ${vesselCcy} and cannot receive ${ccy} — pick a ${ccy} cashbox/account or switch the payment currency to ${vesselCcy}.`;
}
