/**
 * احتساب ضريبة البنود بعد توزيع خصم رأس الفاتورة نسبيًا.
 *
 * السبب: الإيراد يُسجَّل صافيًا بعد الخصم (subtotal - discount) بينما كانت
 * الضريبة تُحسب على الإجمالي قبل الخصم — فتتضخم ضريبة القيمة المضافة
 * وتتعارض مع وعاء الضريبة الصحيح (الصافي بعد الخصم).
 *
 * التوزيع: يُخصم من كل سطر بنسبة نصيبه من إجمالي البنود (proportional).
 * يُضبط السطر الأخير لفروق التقريب حتى مجموع البنود بعد الخصم = total - discount.
 */

export interface DiscountableTaxLine {
  /** إجمالي السطر قبل الخصم والضريبة (كمية × سعر الوحدة). */
  lineSubtotal: number;
  /** نسبة الضريبة (0..100). */
  taxRate: number;
}

export interface TaxedLineResult {
  /** نصيب السطر من الخصم. */
  discountAllocated: number;
  /** الوعاء الخاضع للضريبة بعد الخصم. */
  taxableAmount: number;
  taxAmount: number;
  /** إجمالي السطر = الوعاء + الضريبة. */
  total: number;
}

import { roundMoney } from "../../common/money/money";

export function computeDiscountedLineTaxes<T extends DiscountableTaxLine>(
  lines: readonly T[],
  discount: number,
  /** M-8: عدد منازل تقريب المبالغ (افتراضي 2 للتوافق؛ يمرر المستدعي منازل العملة). */
  decimalPlaces = 2,
): { results: TaxedLineResult[]; totalTax: number } {
  const round2 = (value: number) => roundMoney(value, decimalPlaces);
  const subtotal = round2(lines.reduce((sum, l) => sum + l.lineSubtotal, 0));
  const discountRounded = round2(Math.max(0, Math.min(discount, subtotal)));

  let allocated = 0;
  let totalTax = 0;
  const results = lines.map((line, index) => {
    const isLast = index === lines.length - 1;
    const proportional =
      subtotal > 0 ? round2(discountRounded * (line.lineSubtotal / subtotal)) : 0;
    const discountAllocated = isLast
      ? round2(discountRounded - allocated)
      : Math.min(proportional, round2(discountRounded - allocated));
    allocated = round2(allocated + discountAllocated);

    const taxableAmount = round2(Math.max(0, line.lineSubtotal - discountAllocated));
    const taxAmount = round2(taxableAmount * (line.taxRate / 100));
    totalTax = round2(totalTax + taxAmount);
    return {
      discountAllocated,
      taxableAmount,
      taxAmount,
      total: round2(taxableAmount + taxAmount),
    };
  });

  return { results, totalTax };
}
