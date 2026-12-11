/**
 * محرك حساب الرواتب — قواعد نقية بلا قاعدة بيانات ولا إطار عمل.
 *
 * المصدر الوحيد للحساب: كل رقم في سطر الرواتب يمكن تتبعه إلى مكوّن أو إلى
 * حضور أو إلى تعديل. لا تقريب عائم: التقريب لمنزلتين لكل مكوّن ثم جمع
 * السطور المقرّبة — لا تقريب المجاميع مرة ثانية (يمنع انزلاق 1,000 موظف).
 *
 * المرجع: HRM_SYSTEM_IMPLEMENTATION_PLAN.md §11، §16.2 (E1–E20).
 */

export type ComponentType = "EARNING" | "DEDUCTION" | "EMPLOYER_CONTRIBUTION";

export type ComponentCalc =
  "FIXED" | "PERCENT_OF_BASIC" | "PERCENT_OF_GROSS" | "PER_DAY" | "PER_HOUR" | "FORMULA_REF";

export type ProrationBasis = "CALENDAR_DAYS" | "WORKING_DAYS";

/** تقريب نصف-أعلى إلى منزلتين — رقمي لا عائم. */
export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  // إضافة epsilon صغيرة تحاكي تقريب decimal نصف-أعلى (1.005 → 1.01).
  return sign * (Math.round((abs + Number.EPSILON) * 100) / 100);
}

export interface PayrollComponent {
  id: string;
  code: string;
  name: string;
  type: ComponentType;
  calc: ComponentCalc;
  /** النسبة أو القيمة الافتراضية من الدليل. */
  rate: number;
  amount: number;
  accountCode: string | null;
  isTaxable: boolean;
  isStatutory: boolean;
  /** القيمة الفعلية من إسناد الموظف (تتجاوز الدليل). */
  employeeAmount: number | null;
  employeeRate: number | null;
}

export interface PayrollAttendance {
  payableDays: number;
  absentDays: number;
  unpaidLeaveDays: number;
  overtimeMinutes: number;
}

export interface PayrollAdjustment {
  id: string;
  componentId: string;
  componentCode: string;
  componentName: string;
  componentType: ComponentType;
  amount: number;
  reason: string;
}

export interface PayrollLineInput {
  employeeId: string;
  employeeCode: string | null;
  employeeName: string;
  contractId: string | null;
  departmentId: string | null;
  departmentName: string | null;
  branchId: string | null;
  costCenterId: string | null;
  basicSalary: number;
  components: PayrollComponent[];
  attendance: PayrollAttendance;
  adjustments: PayrollAdjustment[];
  /** قسط القرض المستحق لهذه الفترة (0 إن لا يوجد). */
  loanInstalment: number;
  loanOutstanding: number;
  /** أجر الساعة المشتق من العقد؛ يُستخدم للوقت الإضافي. */
  hourlyRate: number | null;
}

export interface ComputedComponentLine {
  componentId: string | null;
  componentCode: string;
  componentName: string;
  componentType: ComponentType;
  calc: ComponentCalc | null;
  quantity: number | null;
  rate: number | null;
  amount: number;
  source:
    | "CONTRACT"
    | "ATTENDANCE"
    | "OVERTIME"
    | "LEAVE"
    | "ADJUSTMENT"
    | "LOAN"
    | "STATUTORY"
    | "ARREARS"
    | "TERMINATION";
  accountCode: string | null;
}

export interface ComputedPayrollLine {
  employeeId: string;
  employeeCode: string | null;
  employeeName: string;
  contractId: string | null;
  departmentId: string | null;
  departmentName: string | null;
  branchId: string | null;
  costCenterId: string | null;
  basicSalary: number;
  payableDays: number;
  absentDays: number;
  unpaidLeaveDays: number;
  overtimeMinutes: number;
  earnings: number;
  deductions: number;
  employerContributions: number;
  netPay: number;
  loansRecovered: number;
  taxAmount: number;
  socialEmployee: number;
  socialEmployer: number;
  components: ComputedComponentLine[];
  exceptions: string[];
}

/** نسبة أيام الأجر: أيام العمل / أيام الفترة أو أيام التقويم. */
export function prorationRatio(
  basis: ProrationBasis,
  periodDays: number,
  workingDaysInPeriod: number,
  payableDays: number,
): number {
  const denominator = basis === "WORKING_DAYS" ? workingDaysInPeriod : periodDays;
  if (denominator <= 0) return 1;
  const ratio = payableDays / denominator;
  if (!Number.isFinite(ratio)) return 0;
  return Math.max(0, Math.min(1.5, ratio));
}

/** يحسب مكوّنًا واحدًا بمعطياته. يعيد 0 حين لا يمكن حسابه. */
export function computeComponentAmount(
  component: PayrollComponent,
  context: {
    basicSalary: number;
    proratedBasic: number;
    grossSoFar: number;
    payableDays: number;
    overtimeMinutes: number;
    hourlyRate: number | null;
  },
): number {
  const amount = component.employeeAmount ?? component.amount ?? 0;
  const rate = component.employeeRate ?? component.rate ?? 0;

  switch (component.calc) {
    case "FIXED":
      return amount;
    case "PERCENT_OF_BASIC":
      return round2((context.basicSalary * rate) / 100);
    case "PERCENT_OF_GROSS":
      return round2((context.grossSoFar * rate) / 100);
    case "PER_DAY":
      return round2((amount || rate) * context.payableDays);
    case "PER_HOUR":
      return round2(((amount || rate) * context.overtimeMinutes) / 60);
    case "FORMULA_REF":
      // صيغ مرجعية (ضرائب تصاعدية) تُحسب لاحقاً في مرحلة الضرائب؛ الآن 0.
      return 0;
    default:
      return 0;
  }
}

/**
 * يحسب سطر موظف واحد كاملاً.
 *
 * القواعد المطبّقة:
 *  - لا صافي سالب: استقطاع يتجاوز الأجر يُقصّ ويُسجَّل استثناء.
 *  - قسط القرض لا يتجاوز الاستحقاق ولا الصافي.
 *  - العرض (employer contribution) لا يمس صافي الموظف.
 *  - غير المدفوعة/الغياب يخفضان الأجر الأساسي بالتناسب.
 */
export function computePayrollLine(
  input: PayrollLineInput,
  context: {
    prorationBasis: ProrationBasis;
    periodDays: number;
    workingDaysInPeriod: number;
  },
): ComputedPayrollLine {
  const exceptions: string[] = [];
  const components: ComputedComponentLine[] = [];

  /**
   * الوضع الأساسي (خطة تبسيط HR): الحضور اختياري — منشأة «كل يوم براتب
   * شهري» لا تسجّل حضوراً. حين لا توجد أي سجلات حضور للموظف في الفترة
   * (payableDays = 0) تعتبر أيام الأجر كاملة أيام العمل، حتى لا تخرج
   * تشغيلة الشهر بمبالغ صفرية تمنع الاعتماد. أي سجل حضور واحد يُلغي
   * هذا الاحتياط ويُعتمد التناسب على الحضور فعلاً.
   */
  const payableDays =
    input.attendance.payableDays > 0 || context.workingDaysInPeriod <= 0
      ? input.attendance.payableDays
      : context.workingDaysInPeriod;

  const ratio = prorationRatio(
    context.prorationBasis,
    context.periodDays,
    context.workingDaysInPeriod,
    payableDays,
  );
  const proratedBasic = round2(input.basicSalary * ratio);

  let earnings = 0;
  let deductions = 0;
  let employerContributions = 0;

  // 1) الأساسي بعد التناسب — يُحتسب دائماً في الاستحقاقات.
  //    يُضاف سطر تفصيلي فقط حين حدث تناسب فعلي (للشفافية)، لكن المبلغ
  //    يدخل الاستحقاقات في الحالتين. عدم ذلك يعني أجراً بلا راتب أساسي
  //    حين يكون الشهر كاملاً — وهو خطأ حقيقي كشفه اختبار الملف الذهبي.
  earnings = round2(proratedBasic);
  if (proratedBasic !== input.basicSalary) {
    components.push({
      componentId: null,
      componentCode: "BASIC_PRORATED",
      componentName: "الراتب الأساسي (تناسب)",
      componentType: "EARNING",
      calc: "FIXED",
      quantity: payableDays,
      rate: input.basicSalary,
      amount: proratedBasic,
      source: "ATTENDANCE",
      accountCode: null,
    });
  }

  // 2) مكوّنات العقد. الإسنادات المتجاوزة للدليل تُحسب بقيمتها.
  //    مكوّن BASIC في الدليل يمثّل الراتب الأساسي نفسه، وقد حُسب من
  //    «basicSalary» على العقد أعلاه — استثناؤه هنا يمنع ازدواج الراتب.
  const grossSoFar = () => earnings;
  for (const component of input.components) {
    if (component.code === "BASIC") continue;
    const amount = computeComponentAmount(component, {
      basicSalary: input.basicSalary,
      proratedBasic,
      grossSoFar: grossSoFar(),
      payableDays: payableDays,
      overtimeMinutes: input.attendance.overtimeMinutes,
      hourlyRate: input.hourlyRate,
    });
    if (amount <= 0) continue;

    components.push({
      componentId: component.id,
      componentCode: component.code,
      componentName: component.name,
      componentType: component.type,
      calc: component.calc,
      quantity: null,
      rate: component.employeeRate ?? component.rate,
      amount,
      source:
        component.calc === "PER_HOUR" && input.attendance.overtimeMinutes > 0
          ? "OVERTIME"
          : "CONTRACT",
      accountCode: component.accountCode,
    });

    if (component.type === "EARNING") earnings = round2(earnings + amount);
    else if (component.type === "DEDUCTION") deductions = round2(deductions + amount);
    else employerContributions = round2(employerContributions + amount);
  }

  // 3) الوقت الإضافي المعتمد — إن لم يكن مكوّن OT ضمن العقد.
  const hasOvertimeComponent = input.components.some((c) => c.code === "OT");
  if (!hasOvertimeComponent && input.attendance.overtimeMinutes > 0) {
    if (input.hourlyRate && input.hourlyRate > 0) {
      const otAmount = round2((input.hourlyRate * input.attendance.overtimeMinutes * 1.5) / 60);
      components.push({
        componentId: null,
        componentCode: "OT",
        componentName: "الوقت الإضافي",
        componentType: "EARNING",
        calc: "PER_HOUR",
        quantity: input.attendance.overtimeMinutes / 60,
        rate: round2(input.hourlyRate * 1.5),
        amount: otAmount,
        source: "OVERTIME",
        accountCode: "5221",
      });
      earnings = round2(earnings + otAmount);
    } else {
      exceptions.push("لا يوجد أجر ساعة مشتق من العقد لحساب الوقت الإضافي");
    }
  }

  // 4) الإجازة غير المدفوعة — تُسجَّل كسطر استقطاع للشفافية فقط،
  //    لأنها مُستبعدة أصلاً من ratio (أيام الأجر).
  if (input.attendance.unpaidLeaveDays > 0) {
    const dailyRate = input.basicSalary / Math.max(1, context.workingDaysInPeriod);
    const leaveDeduction = round2(dailyRate * input.attendance.unpaidLeaveDays);
    components.push({
      componentId: null,
      componentCode: "UNPAID_LEAVE",
      componentName: "إجازة غير مدفوعة",
      componentType: "DEDUCTION",
      calc: "PER_DAY",
      quantity: input.attendance.unpaidLeaveDays,
      rate: round2(dailyRate),
      amount: leaveDeduction,
      source: "LEAVE",
      accountCode: null,
    });
    // لا تُضاف إلى deductions لأن الأيام مستبعدة من التناسب أعلاه.
  }

  // 5) التعديلات اليدوية — بنود لا تعديلات على القيم.
  for (const adjustment of input.adjustments) {
    const amount = round2(Math.abs(adjustment.amount));
    components.push({
      componentId: adjustment.componentId,
      componentCode: adjustment.componentCode,
      componentName: adjustment.componentName,
      componentType: adjustment.componentType,
      calc: "FIXED",
      quantity: null,
      rate: null,
      amount,
      source: "ADJUSTMENT",
      accountCode: null,
    });
    if (adjustment.componentType === "EARNING") earnings = round2(earnings + amount);
    else if (adjustment.componentType === "DEDUCTION") deductions = round2(deductions + amount);
    else employerContributions = round2(employerContributions + amount);
  }

  // 6) قسط القرض: لا يتجاوز الاستحقاق ولا الصافي المتاح.
  let loansRecovered = 0;
  const grossBeforeLoans = round2(earnings - deductions);
  if (input.loanInstalment > 0) {
    if (input.loanOutstanding <= 0) {
      exceptions.push("قسط قرض مستحق لكن الرصيد صفر — تحقق من جدولة القرض");
    } else {
      const capped = Math.min(
        round2(input.loanInstalment),
        round2(input.loanOutstanding),
        Math.max(0, grossBeforeLoans),
      );
      if (capped < input.loanInstalment) {
        exceptions.push(
          `قسط القرض قُصّ من ${input.loanInstalment.toFixed(2)} إلى ${capped.toFixed(2)}`,
        );
      }
      loansRecovered = round2(capped);
      deductions = round2(deductions + loansRecovered);
    }
  }

  const netPay = round2(earnings - deductions);

  // 7) استثناءات المراجعة (FR-PAY-6).
  if (netPay < 0) {
    exceptions.push("الصافي سالب — يجب تصحيح الاستقطاعات");
  }
  if (payableDays <= 0) {
    exceptions.push("لا أيام أجر لهذه الفترة");
  }
  if (!input.contractId) {
    exceptions.push("لا يوجد عقد نشط لهذا الموظف");
  }

  const socialEmployee = round2(
    components
      .filter((c) => c.componentType === "DEDUCTION" && c.componentCode === "SI_EMP")
      .reduce((sum, c) => sum + c.amount, 0),
  );
  const socialEmployer = round2(
    components
      .filter((c) => c.componentType === "EMPLOYER_CONTRIBUTION")
      .reduce((sum, c) => sum + c.amount, 0),
  );
  const taxAmount = round2(
    components
      .filter((c) => c.componentType === "DEDUCTION" && c.componentCode === "TAX")
      .reduce((sum, c) => sum + c.amount, 0),
  );

  return {
    employeeId: input.employeeId,
    employeeCode: input.employeeCode,
    employeeName: input.employeeName,
    contractId: input.contractId,
    departmentId: input.departmentId,
    departmentName: input.departmentName,
    branchId: input.branchId,
    costCenterId: input.costCenterId,
    basicSalary: round2(input.basicSalary),
    payableDays,
    absentDays: input.attendance.absentDays,
    unpaidLeaveDays: input.attendance.unpaidLeaveDays,
    overtimeMinutes: input.attendance.overtimeMinutes,
    earnings,
    deductions,
    employerContributions,
    netPay: Math.max(0, netPay),
    loansRecovered,
    taxAmount,
    socialEmployee,
    socialEmployer,
    components,
    exceptions,
  };
}

export interface PayrollTotals {
  employeeCount: number;
  totalEarnings: number;
  totalDeductions: number;
  totalEmployerContributions: number;
  totalNet: number;
}

/** الإجماليات = مجموع السطور المقرّبة (لا تقريب جديد). */
export function computeTotals(lines: ComputedPayrollLine[]): PayrollTotals {
  return {
    employeeCount: lines.length,
    totalEarnings: round2(lines.reduce((s, l) => s + l.earnings, 0)),
    totalDeductions: round2(lines.reduce((s, l) => s + l.deductions, 0)),
    totalEmployerContributions: round2(lines.reduce((s, l) => s + l.employerContributions, 0)),
    totalNet: round2(lines.reduce((s, l) => s + l.netPay, 0)),
  };
}
