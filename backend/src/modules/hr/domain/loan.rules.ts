/**
 * قواعد القروض والسلف — منطق نقي (بلا قاعدة بيانات).
 *
 * عقد الخطة (§4 قواعد BR-R5، §16.2 الحالات E5/E6):
 *  - قسط القرض لا يتجاوز الرصيد المستحق.
 *  - قسط القرض لا يتجاوز الصافي المتاح (لا صافي سالب).
 *  - إجمالي الأقساط = الأصل بالضبط (آخر قسط يستوعب فرق التقريب).
 */

export interface LoanScheduleInput {
  principal: number;
  installmentsCount: number;
  /** المبلغ الشهري المطلوب؛ إن كان 0 يُوزَّع الأصل بالتساوي. */
  installmentAmount: number;
}

export interface LoanScheduleRow {
  installmentNo: number;
  amount: number;
}

export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100);
}

/**
 * يبني جدول الأقساط. المجموع يساوي الأصل بالضبط؛ آخر قسط يُعدَّل ليطابق
 * الباقي بلا أي تسرّب تقريب.
 */
export function buildLoanSchedule(input: LoanScheduleInput): LoanScheduleRow[] {
  const principal = round2(input.principal);
  const count = Math.max(1, Math.floor(input.installmentsCount || 1));
  if (principal <= 0) return [];

  let per = round2(input.installmentAmount);
  if (per <= 0) per = round2(principal / count);
  if (per <= 0) per = principal;

  const rows: LoanScheduleRow[] = [];
  let remaining = principal;
  for (let i = 1; i <= count; i += 1) {
    const isLast = i === count;
    const amount = isLast ? remaining : round2(Math.min(per, remaining));
    if (amount <= 0) break;
    rows.push({ installmentNo: i, amount });
    remaining = round2(remaining - amount);
    if (remaining <= 0) break;
  }
  // لو لم يكتمل العدد بسبب التحديد، يُضاف الباقي كقسط أخير.
  if (remaining > 0) {
    rows.push({ installmentNo: rows.length + 1, amount: remaining });
  }
  return rows;
}

/** مبلغ الاسترداد الفعلي في تشغيل: محدود بالرصيد والصافي المتاح. */
export function recoverableInstalment(
  dueInstalment: number,
  outstanding: number,
  netBeforeLoan: number,
): { recoverable: number; capped: boolean } {
  const cap = round2(Math.max(0, Math.min(outstanding, netBeforeLoan)));
  const wanted = round2(dueInstalment);
  if (wanted <= 0) return { recoverable: 0, capped: false };
  if (wanted <= cap) return { recoverable: wanted, capped: false };
  return { recoverable: cap, capped: true };
}

export function validateLoanInput(input: {
  principal: number;
  installmentsCount: number;
  installmentAmount: number;
}): string | null {
  if (!(input.principal > 0)) return "مبلغ القرض يجب أن يكون أكبر من صفر";
  if (input.installmentsCount < 1) return "عدد الأقساط يجب أن يكون 1 على الأقل";
  if (input.installmentAmount < 0) return "قيمة القسط لا يمكن أن تكون سالبة";
  if (input.installmentAmount > input.principal) {
    return "قيمة القسط أكبر من أصل القرض — عدّل الجدولة";
  }
  return null;
}
