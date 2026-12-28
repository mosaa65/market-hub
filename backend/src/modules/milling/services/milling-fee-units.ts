/**
 * وحدة احتساب أجور الطحن بالكيس: الكيس المرجعي 50 كجم.
 *
 * أجر الكيس المُدخل هو أجر كيس 50 كجم؛ كيس صنف سعته 25 كجم يُحتسب نصف كيس،
 * وكيس 10 كجم خُمس كيس. السعة من بطاقة الصنف (package_weight_kg) أو من اسمه
 * («قمح 25 كجم»)، وصنف بلا سعة معروفة يُحتسب كيسه كيساً كاملاً كما كان سابقاً.
 * نفس القاعدة في الواجهة: src/lib/milling/fee-units.ts.
 */
export const MILLING_FEE_REFERENCE_KG = 50;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function packKgOfProduct(
  product:
    | { package_weight_kg?: unknown; name_ar?: string | null; name?: string | null }
    | null
    | undefined,
): number | null {
  const v = Number(product?.package_weight_kg ?? 0);
  if (Number.isFinite(v) && v > 0) return v;
  const name = product?.name_ar || product?.name || "";
  const match = name.match(/(\d+(?:\.\d+)?)\s*(?:كجم|كيلو|كج|kg)/i);
  if (match) {
    const parsed = parseFloat(match[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/** معامل كيس الصنف إلى الكيس المرجعي (25 كجم ⇒ 0.5). */
export function feeBagFactor(packKg: number | null | undefined): number {
  const kg = Number(packKg ?? 0);
  return Number.isFinite(kg) && kg > 0 ? kg / MILLING_FEE_REFERENCE_KG : 1;
}

/** عدد أكياس 50 كجم المكافئة لعدد أكياس صنف بسعته. */
export function equivalentFeeBags(bags: number, packKg: number | null | undefined): number {
  const b = Number(bags) || 0;
  if (!(b > 0)) return 0;
  return round3(b * feeBagFactor(packKg));
}
