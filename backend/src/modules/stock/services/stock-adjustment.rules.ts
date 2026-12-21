/**
 * قواعد التسوية الجردية الصافية (بلا قاعدة بيانات) — تُختبر وحدها وتستدعيها الخدمة.
 *
 * السياسات المعتمدة هنا موثقة في docs/audits/2026-12-21_stock-adjustment-fix-report-ar.md:
 *  - الفرق = الكمية المعدودة − رصيد النظام المقفول لحظة الترحيل (لا يُقبل فرق من العميل).
 *  - تقييم الزيادة من طبقة تكلفة المستودع نفسها، فلا يتغير المتوسط المتحرك بسبب تسوية.
 *  - تاريخ المستند = تاريخ الحركة = تاريخ القيد = اليوم التشغيلي.
 */
import { createHash } from "node:crypto";
import { BusinessRuleError } from "../../../core/errors/domain-error";
import { roundN } from "../infrastructure/stock.repository";

export type AdjustmentValuationSource =
  | "LAYER_AVERAGE"
  | "NEGATIVE_LAYER_AVERAGE"
  | "LAST_UNIT_COST"
  | "COMPANY_AVERAGE"
  | "MANUAL"
  | "ZERO";

export interface AdjustmentRequestLine {
  productId: string;
  countedQty: number;
  expectedQty: number;
  manualUnitCost?: number | null;
  note?: string | null;
}

export interface AdjustmentRequest {
  warehouseId: string;
  reason: string;
  note?: string | null;
  effectiveDate?: string | null;
  idempotencyKey?: string | null;
  items: AdjustmentRequestLine[];
}

/** الكميات المخزنية تُحفظ بثلاث منازل؛ نقرّب ما ينتج عن جمع/طرح الأعداد العشرية. */
export function qty3(value: number): number {
  return roundN(value, 3);
}

/**
 * سياسة التاريخ: التسوية تُرحَّل بتاريخ اليوم التشغيلي فقط.
 * السبب: المحرك يقيّم الحركة بتكلفة لحظة الترحيل ولا يعيد احتساب المتوسط للحركات
 * اللاحقة لتاريخ سابق، والحركة المخزنية تُختم بوقت الترحيل الفعلي. أي تاريخ آخر يجعل
 * المستند والقيد في يوم/فترة والحركة والتقييم في يوم آخر.
 */
export function resolveAdjustmentDate(requested: string | null | undefined, today: string): string {
  if (!requested || requested === today) return today;
  if (requested > today) {
    throw new BusinessRuleError(
      `لا يمكن ترحيل تسوية بتاريخ مستقبلي (${requested}). التسوية تُرحَّل بتاريخ اليوم ${today}.`,
      { requested, today },
    );
  }
  throw new BusinessRuleError(
    `التسوية تُرحَّل بتاريخ اليوم ${today} فقط، ولا تُقبل بتاريخ سابق (${requested}): الحركة المخزنية تُقيَّم بتكلفة لحظة الترحيل، وترحيل القيد بتاريخ سابق يفصل القيد عن الحركة. اذكر تاريخ الجرد الفعلي في الملاحظات.`,
    { requested, today },
  );
}

/** الصنف لا يتكرر في مستند واحد؛ يعيد أول تكرار أو null. */
export function findDuplicateProduct(
  items: Array<{ productId: string }>,
): { productId: string; first: number; second: number } | null {
  const seen = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const prev = seen.get(items[i].productId);
    if (prev !== undefined) return { productId: items[i].productId, first: prev, second: i };
    seen.set(items[i].productId, i);
  }
  return null;
}

/** بصمة ثابتة لمحتوى الطلب (مستقلة عن ترتيب الأسطر) لربطها بمفتاح منع التكرار. */
export function adjustmentRequestHash(input: AdjustmentRequest): string {
  const canonical = {
    warehouseId: input.warehouseId,
    reason: input.reason.trim(),
    note: input.note?.trim() || null,
    items: [...input.items]
      .map((i) => ({
        productId: i.productId,
        countedQty: qty3(i.countedQty),
        expectedQty: qty3(i.expectedQty),
        manualUnitCost: i.manualUnitCost ?? null,
        note: i.note?.trim() || null,
      }))
      .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/**
 * تكلفة وحدة الزيادة الجردية — من بيانات النظام وحدها، بالترتيب:
 *  1) متوسط طبقة المستودع إن كان الرصيد موجباً وقيمته غير سالبة (الزيادة بنفس المتوسط
 *     لا تغيّره: (Q·a + q·a)/(Q+q) = a).
 *  2) المتوسط المؤقت للرصيد السالب (قيمة/كمية) — نفس التكلفة التي صُرف بها العجز،
 *     فتغطية العجز لا تولّد إعادة تقييم وهمية.
 *  3) آخر تكلفة وحدة مسجلة في طبقة المستودع.
 *  4) متوسط تكلفة الصنف على مستوى الشركة.
 *  5) صفر (تتحدث الكمية بلا قيمة؛ لا يُنشأ قيد بمبلغ متخيَّل).
 * التكلفة اليدوية تُقبل فقط إذا كانت تكلفة النظام صفراً ومن دور مصرح.
 */
export function resolveSurplusUnitCost(f: {
  layerQty: number;
  layerValue: number;
  lastUnitCost: number | null;
  companyAverage: number | null;
}): { unitCost: number; source: AdjustmentValuationSource } {
  if (f.layerQty > 0 && f.layerValue >= 0) {
    const avg = roundN(f.layerValue / f.layerQty, 9);
    return { unitCost: avg, source: avg > 0 ? "LAYER_AVERAGE" : "ZERO" };
  }
  if (f.layerQty < 0 && f.layerValue < 0) {
    return { unitCost: roundN(f.layerValue / f.layerQty, 9), source: "NEGATIVE_LAYER_AVERAGE" };
  }
  if (f.lastUnitCost !== null && f.lastUnitCost > 0) {
    return { unitCost: roundN(f.lastUnitCost, 9), source: "LAST_UNIT_COST" };
  }
  if (f.companyAverage !== null && f.companyAverage > 0) {
    return { unitCost: roundN(f.companyAverage, 9), source: "COMPANY_AVERAGE" };
  }
  return { unitCost: 0, source: "ZERO" };
}
