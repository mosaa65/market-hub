/**
 * قواعد تبديل وحدة سطر في البيع والشراء (فاتورة، نقطة بيع، نقطة مشتريات).
 *
 * القاعدة المعتمدة: تبديل الوحدة لا يحوّل الكمية. السطر يبدأ بكمية «1» من الوحدة
 * الجديدة (أو أقل مضاعف لخطوة الوحدة يغطي 1)، ويتغيّر سعر الوحدة إلى سعر الوحدة
 * المختارة، ويُحسب الأثر المخزني بالكمية × معامل التحويل للوحدة الأساسية.
 *
 * التحويل النسبي القديم (12 حبة ⇄ 1 كرتون) كان يُنتج كميات ومبالغ غير متوقعة،
 * ويحجز من المخزون أكثر مما يقصده المستخدم فيظهر «نفدت الكمية» عند إعادة
 * التبديل أو إعادة اختيار الصنف.
 */

/** تقريب آمن لتفادي بقايا الفاصلة العائمة (0.1 + 0.2). */
function clean(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

/**
 * الكمية الافتراضية عند اختيار وحدة: 1، أو أقل مضاعف لخطوة الوحدة لا يقل عن 1.
 *   خطوة 1 → 1 · خطوة 0.25 → 1 · خطوة 5 → 5 · خطوة 0.3 → 1.2
 */
export function defaultQuantityForUnit(increment?: number | null): number {
  const step = Number(increment);
  if (!Number.isFinite(step) || step <= 0) return 1;
  const multiples = Math.ceil(1 / step - 1e-9);
  return clean(Math.max(1, multiples) * step);
}

/** معامل تحويل صالح (> 0)، وإلا 1 للوحدة الأساسية. */
export function safeFactor(factor?: number | null): number {
  const value = Number(factor);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/** الكمية بالوحدة الأساسية التي يحجزها/يخصمها سطر واحد. */
export function lineBaseQuantity(
  quantity: number | string | null | undefined,
  factor?: number | null,
) {
  const qty = Number(quantity);
  return (Number.isFinite(qty) && qty > 0 ? qty : 0) * safeFactor(factor);
}

/** هل يكفي المخزون المتاح (بالوحدة الأساسية) لكمية معيّنة من وحدة؟ */
export function fitsAvailableStock(args: {
  available: number;
  reservedByOtherLines: number;
  quantity: number;
  factor?: number | null;
}): boolean {
  const required = lineBaseQuantity(args.quantity, args.factor);
  return required <= Number(args.available || 0) - Number(args.reservedByOtherLines || 0) + 1e-9;
}

/** المتاح للسطر معبّرًا بوحدته (للعرض في رسائل الخطأ). */
export function availableInUnit(args: {
  available: number;
  reservedByOtherLines: number;
  factor?: number | null;
}): number {
  const free = Math.max(0, Number(args.available || 0) - Number(args.reservedByOtherLines || 0));
  return Math.floor((free / safeFactor(args.factor)) * 1000 + 1e-9) / 1000;
}
