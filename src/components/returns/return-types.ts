/** أنواع شاشة إنشاء المرتجع المشتركة بين مرتجعات المبيعات والمشتريات. */

export type ParticleKind = "sales" | "purchase";

/** سطر مرتجع في المسودة — لا يُرسل إلا بعد التحقق من الكميات. */
export interface ReturnLineDraft {
  /** مفتاح ثابت داخل الشاشة (productId + uomId) لمنع تكرار الصنف نفسه. */
  key: string;
  productId: string;
  name: string;
  sku: string | null;
  uomId: string | null;
  unitLabel: string;
  /** سعر وحدة الإدخال — قابل للتعديل من المستخدم. */
  unitPrice: number;
  quantity: number;
  quantityStep: number;
  taxRate: number;
  maxQuantity: number | null;
  /** سطر الفاتورة الأصلي إن كان السطر مسحوبًا من فاتورة مرتبطة. */
  invoiceItemId: string | null;
  /** تكلفة الوحدة — تُستخدم في المشتريات فقط لحساب الإجمالي المتوقع. */
  costPrice?: number;
}

export function lineKeyOf(productId: string, uomId: string | null) {
  return `${productId}::${uomId ?? "base"}`;
}

/** الإجمالي لكل سطر: الكمية × (السعر + ضريبة الوحدة). */
export function lineTotals(line: ReturnLineDraft) {
  const net = round2(line.quantity * line.unitPrice);
  const tax = round2((net * line.taxRate) / 100);
  return { net, tax, total: round2(net + tax) };
}

export function round2(value: number) {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function draftTotals(lines: ReturnLineDraft[]) {
  let net = 0;
  let tax = 0;
  for (const line of lines) {
    const totals = lineTotals(line);
    net += totals.net;
    tax += totals.tax;
  }
  return { net: round2(net), tax: round2(tax), total: round2(net + tax) };
}
