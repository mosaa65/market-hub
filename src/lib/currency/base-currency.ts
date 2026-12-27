/**
 * العملة الأساسية للشركة — المصدر الواحد في الواجهة (بند E3).
 *
 * العملة الأساسية تأتي من `company_settings.currency` دائماً. الرمز
 * `FALLBACK_BASE_CURRENCY` قيمة عرض مؤقتة فقط إلى أن تُحمَّل الإعدادات، ولا
 * يجوز أن تُكتب في قاعدة البيانات: لشركة عملتها الأساسية SAR كانت الأوعية
 * والحركات تُوسم YER لأن الحرف الثابت كان يُكتب عند الحفظ.
 */

/** قيمة عرض مؤقتة قبل تحميل إعدادات الشركة. لا تُحفظ أبداً. */
export const FALLBACK_BASE_CURRENCY = "YER";

/** ينظف رمز العملة (ISO 4217) ويعيد null للفارغ. */
export function normalizeCurrencyCode(code: string | null | undefined): string | null {
  const trimmed = typeof code === "string" ? code.trim().toUpperCase() : "";
  return trimmed ? trimmed : null;
}

/** العملة الأساسية للعرض: من الإعدادات إن وُجدت وإلا القيمة المؤقتة. */
export function displayBaseCurrency(code: string | null | undefined): string {
  return normalizeCurrencyCode(code) ?? FALLBACK_BASE_CURRENCY;
}

/**
 * يختار عملة السجل للحفظ: المُدخلة بعد تنظيفها، وإلا يقرأ العملة الأساسية
 * عبر `readBase` (التي ترمي خطأً صريحاً عند غيابها).
 */
export async function pickCurrencyForWrite(
  input: string | null | undefined,
  readBase: () => Promise<string>,
): Promise<string> {
  return normalizeCurrencyCode(input) ?? (await readBase());
}
