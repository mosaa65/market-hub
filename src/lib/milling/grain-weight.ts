/**
 * وزن الحبوب المستنتج من عدد الأكياس المكتوب في شاشة الطحن.
 *
 * - كل الأكياس ⇒ كل الوزن حرفياً (التقريب كان قد يتجاوز الرصيد بكسر فيمنع الحفظ).
 * - جزء من الأكياس ⇒ الأكياس × متوسط وزن الكيس في رصيد العميل (أو سعة الكيس إن لم يُسجَّل وزن).
 * - مسح الأكياس ⇒ يُمسح الوزن المحسوب معها حتى لا تُحتسب أجور على وزن قديم.
 */
export function deriveGrainKgFromBags(opts: {
  bags: number;
  previousBags: number;
  previousKg: string;
  balanceBags: number;
  balanceKg: number;
  capacityKg: number;
}): string {
  const { bags, previousBags, previousKg, balanceBags, balanceKg, capacityKg } = opts;
  if (bags <= 0) return previousBags > 0 ? "" : previousKg;
  if (balanceBags > 0 && balanceKg > 0 && bags >= balanceBags) return String(balanceKg);
  const unitWeight = balanceBags > 0 && balanceKg > 0 ? balanceKg / balanceBags : capacityKg || 0;
  if (unitWeight <= 0) return previousKg;
  return String(Math.round(bags * unitWeight * 1000) / 1000);
}
