/**
 * تكلفة وحدة شراء/بيع بديلة (كرتون، علبة...) من تكلفة وحدة الأساس.
 *
 * تكلفة الصنف الحقيقية هي المتوسط المتحرك لوحدة الأساس، ويحدّثها محرك المخزون مع
 * كل شراء. أما `product_uom_prices.purchase_price` فقيمة مخزّنة لا تتحدث مع الشراء،
 * وتفضيلها كان يُظهر في الفواتير تكلفة كرتون قديمة لا تساوي تكلفة الحبة × المعامل.
 *
 * القاعدة: متى وُجدت تكلفة أساس موجبة فتكلفة الوحدة = تكلفة الأساس × المعامل.
 * السعر المخزّن يُستخدم فقط احتياطياً لصنف لم تُسجَّل له تكلفة بعد.
 */
export function resolveUomUnitCost(
  baseCost: number | null | undefined,
  factorToBase: number | null | undefined,
  storedUnitPrice: number | null | undefined,
): number {
  const base = Number(baseCost ?? 0);
  const factor = Number(factorToBase ?? 0) > 0 ? Number(factorToBase) : 1;
  if (Number.isFinite(base) && base > 0) return base * factor;
  const stored = Number(storedUnitPrice ?? 0);
  return Number.isFinite(stored) && stored > 0 ? stored : 0;
}
