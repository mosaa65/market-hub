/**
 * وحدة احتساب أجور الطحن بالكيس: الكيس المرجعي 50 كجم.
 *
 * الأجر المُدخل في بند «أجور الطحن» هو أجر كيس 50 كجم؛ كيس صنف سعته 25 كجم
 * يُحتسب نصف كيس، وكيس 10 كجم خُمس كيس. صنف بلا سعة معروفة يُحتسب كيسه كاملاً.
 * نفس قاعدة الخادم: backend/src/modules/milling/services/milling-fee-units.ts.
 */
export const MILLING_FEE_REFERENCE_KG = 50;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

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

export interface MillingFeeBreakdownRow {
  key: string;
  itemId: string;
  label: string;
  bags: number;
  kg: number;
  packKg: number | null;
  /** أكياس 50 كجم المكافئة لكل الكمية المطحونة من هذا الصنف. */
  equivalentBags: number;
  /** المدفوع مسبقاً من هذا الصنف بوحدة الفوترة. */
  prepaid: number;
  /** الكمية المفوترة بوحدة الفوترة بعد المدفوع مسبقاً. */
  billable: number;
  amount: number;
}

/**
 * يوزّع مبلغ أجور الطحن على أصناف الحبوب بالكمية المفوترة لكل صنف،
 * والسطر الأخير يأخذ فرق التقريب ليطابق المجموع إجمالي البند بالضبط.
 */
export function distributeFeeAmount<T extends { billable: number }>(
  rows: T[],
  total: number,
): Array<T & { amount: number }> {
  const basis = rows.reduce((s, r) => s + Math.max(0, r.billable), 0);
  let left = Math.round(total * 100) / 100;
  const billableRows = rows.filter((r) => r.billable > 0);
  let seen = 0;
  return rows.map((r) => {
    if (!(r.billable > 0) || !(basis > 0)) return { ...r, amount: 0 };
    seen += 1;
    const last = seen === billableRows.length;
    const amount = last ? left : Math.round(((total * r.billable) / basis) * 100) / 100;
    left = Math.round((left - amount) * 100) / 100;
    return { ...r, amount };
  });
}
