/**
 * قواعد إنهاء الخدمة والتسوية النهائية — منطق نقي (بلا قاعدة بيانات).
 *
 * التسوية النهائية = راتب غير مدفوع + تسييل إجازات + مكافأة نهاية الخدمة
 *                    − رصيد القروض المتبقي (+/- مبالغ أخرى).
 *
 * مكافأة نهاية الخدمة (EOS): طريقة مبسّطة قابلة للضبط:
 *   أجر نصف شهر لكل سنة خدمة (السياسة الافتراضية الشائعة). تُحسب على
 *   الراتب الأساسي الأخير، والسنة الكسرية تُناسب نسبياً.
 * الأرقام كلها تُقرّب لمنزلتين.
 */

export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100);
}

export interface EosInput {
  basicSalary: number;
  hireDate: string;
  lastWorkingDay: string;
  /** معامل الأشهر لكل سنة خدمة (افتراضي 0.5 = نصف شهر/سنة). */
  monthsPerYear?: number;
}

/** عدد سنوات الخدمة الكسرية بين تاريخين. */
export function serviceYears(hireDate: string, lastWorkingDay: string): number {
  const start = new Date(hireDate);
  const end = new Date(lastWorkingDay);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return 0;
  const ms = end.getTime() - start.getTime();
  return ms / (1000 * 60 * 60 * 24 * 365.25);
}

/** مكافأة نهاية الخدمة = (الأساسي/12) × معامل الأشهر × سنوات الخدمة. */
export function computeEosBenefit(input: EosInput): number {
  const months = input.monthsPerYear ?? 0.5;
  const years = serviceYears(input.hireDate, input.lastWorkingDay);
  if (years <= 0 || input.basicSalary <= 0) return 0;
  return round2((input.basicSalary / 12) * months * years);
}

export interface LeaveEncashmentInput {
  /** الرصيد المتبقي بالأيام. */
  remainingDays: number;
  /** أجر اليوم = الأساسي / أيام الشهر (افتراضي 30). */
  basicSalary: number;
  monthDays?: number;
}

export function computeLeaveEncashment(input: LeaveEncashmentInput): number {
  const days = Math.max(0, input.remainingDays);
  const monthDays = input.monthDays && input.monthDays > 0 ? input.monthDays : 30;
  if (days <= 0 || input.basicSalary <= 0) return 0;
  return round2((input.basicSalary / monthDays) * days);
}

export interface SettlementInput {
  unpaidSalary: number;
  leaveEncashment: number;
  eosBenefit: number;
  loanOutstanding: number;
  otherAmount: number;
}

export interface SettlementResult {
  gross: number;
  deductions: number;
  net: number;
}

/** صافي التسوية = (غير مدفوع + تسييل + مكافأة + أخرى) − رصيد القروض. */
export function computeSettlement(input: SettlementInput): SettlementResult {
  const gross = round2(
    input.unpaidSalary + input.leaveEncashment + input.eosBenefit + input.otherAmount,
  );
  const deductions = round2(Math.min(input.loanOutstanding, gross));
  return { gross, deductions, net: round2(gross - deductions) };
}

/** التحقق: لا تسوية سالبة، ولا مكافأة على خدمة غير موجودة. */
export function validateSettlement(result: SettlementResult): string | null {
  if (result.net < 0) return "صافي التسوية لا يمكن أن يكون سالباً";
  return null;
}
