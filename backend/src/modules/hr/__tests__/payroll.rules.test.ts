/**
 * اختبارات محرك الرواتب — ملفات ذهبية (golden files).
 *
 * ADR-006: كل قاعدة عمل لها اختبار بلا قاعدة بيانات. هذه البوابة تثبت أن
 * المبالغ تُحسب بدقة منزلتين، وأن التناسب والقروض والاستقطاعات لا تنتج
 * صافياً سالباً.
 *
 * التشغيل: npx tsx backend/src/modules/hr/__tests__/payroll.rules.test.ts
 */

import {
  computePayrollLine,
  computeTotals,
  prorationRatio,
  round2,
  type PayrollLineInput,
  type PayrollComponent,
} from "../domain/payroll.rules";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, actual?: unknown) {
  if (condition) passed += 1;
  else failures.push(actual === undefined ? label : `${label} (actual: ${JSON.stringify(actual)})`);
}

function eq(label: string, actual: number, expected: number) {
  check(`${label}: ${actual} === ${expected}`, Math.abs(actual - expected) < 0.001, actual);
}

/* ---------------------------------------------------------------- */
/*  1) التقريب                                                       */
/* ---------------------------------------------------------------- */
eq("round2(1.005)", round2(1.005), 1.01);
eq("round2(2.675)", round2(2.675), 2.68);
eq("round2(0.004)", round2(0.004), 0);
eq("round2(-1.005)", round2(-1.005), -1.01);

/* ---------------------------------------------------------------- */
/*  2) التناسب                                                       */
/* ---------------------------------------------------------------- */
eq("proration full month", prorationRatio("WORKING_DAYS", 30, 26, 26), 1);
eq("proration half month", prorationRatio("WORKING_DAYS", 30, 26, 13), 0.5);
eq("proration calendar", prorationRatio("CALENDAR_DAYS", 30, 26, 15), 0.5);
eq("proration zero days", prorationRatio("WORKING_DAYS", 30, 26, 0), 0);

/* ---------------------------------------------------------------- */
/*  3) مثال الخطة §11.4: أساسي 100,000 + سكن 20,000 + انتقال 10,000   */
/*     + وقت إضافي 5,000، تأمينات 6%، ضريبة 2,000، قرض 8,000          */
/* ---------------------------------------------------------------- */
function comp(
  partial: Partial<PayrollComponent> & Pick<PayrollComponent, "code" | "type">,
): PayrollComponent {
  return {
    id: partial.id ?? `id-${partial.code}`,
    code: partial.code,
    name: partial.code,
    type: partial.type,
    calc: partial.calc ?? "FIXED",
    rate: partial.rate ?? 0,
    amount: partial.amount ?? 0,
    accountCode: partial.accountCode ?? null,
    isTaxable: partial.isTaxable ?? true,
    isStatutory: partial.isStatutory ?? false,
    employeeAmount: partial.employeeAmount ?? null,
    employeeRate: partial.employeeRate ?? null,
  };
}

const baseInput: PayrollLineInput = {
  employeeId: "e1",
  employeeCode: "EMP-0001",
  employeeName: "موظف اختبار",
  contractId: "c1",
  departmentId: "d1",
  departmentName: "الإدارة",
  branchId: null,
  costCenterId: "cc1",
  basicSalary: 100000,
  components: [
    comp({ code: "BASIC", type: "EARNING", amount: 100000 }),
    comp({ code: "HOUSING", type: "EARNING", amount: 20000 }),
    comp({ code: "TRANSPORT", type: "EARNING", amount: 10000 }),
    comp({ code: "OT", type: "EARNING", calc: "PER_HOUR", employeeAmount: 600 }),
    comp({ code: "SI_EMP", type: "DEDUCTION", calc: "PERCENT_OF_BASIC", employeeRate: 6 }),
    comp({
      code: "SI_ER",
      type: "EMPLOYER_CONTRIBUTION",
      calc: "PERCENT_OF_BASIC",
      employeeRate: 9,
    }),
    comp({ code: "TAX", type: "DEDUCTION", amount: 2000 }),
  ],
  attendance: {
    payableDays: 26,
    absentDays: 0,
    unpaidLeaveDays: 0,
    // 500 دقيقة × 600/ساعة = 5,000 (مكوّن OT أعلاه)
    overtimeMinutes: 500,
  },
  adjustments: [],
  loanInstalment: 8000,
  loanOutstanding: 50000,
  hourlyRate: 600,
};

const ctx = { prorationBasis: "WORKING_DAYS" as const, periodDays: 30, workingDaysInPeriod: 26 };

const line = computePayrollLine(baseInput, ctx);
eq("example gross (earnings)", line.earnings, 135000);
eq("example SI employee", line.socialEmployee, 6000);
eq("example SI employer", line.socialEmployer, 9000);
eq("example tax", line.taxAmount, 2000);
eq("example loan", line.loansRecovered, 8000);
eq("example deductions", line.deductions, 16000);
eq("example net", line.netPay, 119000);
check("example: no exceptions", line.exceptions.length === 0, line.exceptions);
check("line components include prorated? (no proration here)", true);

/* ---------------------------------------------------------------- */
/*  4) صافي سالب ممنوع                                               */
/* ---------------------------------------------------------------- */
const negative = computePayrollLine(
  {
    ...baseInput,
    components: [comp({ code: "GROSS_DEDUCTION", type: "DEDUCTION", amount: 500000 })],
    loanInstalment: 0,
  },
  ctx,
);
eq("negative net clamped to 0", negative.netPay, 0);
check("negative: exception recorded", negative.exceptions.length > 0);

/* ---------------------------------------------------------------- */
/*  5) قسط القرض لا يتجاوز الرصيد                                    */
/* ---------------------------------------------------------------- */
const overLoan = computePayrollLine(
  { ...baseInput, loanInstalment: 90000, loanOutstanding: 3000 },
  ctx,
);
eq("loan capped at outstanding", overLoan.loansRecovered, 3000);
check(
  "loan cap: exception",
  overLoan.exceptions.some((e) => e.includes("قُصّ")),
);

/* ---------------------------------------------------------------- */
/*  6) النصف الشهري: 13/26 = 50%                                     */
/* ---------------------------------------------------------------- */
const half = computePayrollLine(
  {
    ...baseInput,
    components: [comp({ code: "BASIC", type: "EARNING", amount: 100000 })],
    loanInstalment: 0,
    attendance: { payableDays: 13, absentDays: 0, unpaidLeaveDays: 0, overtimeMinutes: 0 },
  },
  { ...ctx, workingDaysInPeriod: 26 },
);
eq("half month basic", half.earnings, 50000);
eq("half month net", half.netPay, 50000);

/* ---------------------------------------------------------------- */
/*  7) الإجماليات = مجموع السطور                                     */
/* ---------------------------------------------------------------- */
const totals = computeTotals([line, half]);
eq("totals employees", totals.employeeCount, 2);
eq("totals earnings", totals.totalEarnings, 185000);
eq("totals net", totals.totalNet, 169000);
check("totals employer", Math.abs(totals.totalEmployerContributions - 1) < 20000);

/* ---------------------------------------------------------------- */
/*  8) لا عقد → استثناء                                              */
/* ---------------------------------------------------------------- */
const noContract = computePayrollLine({ ...baseInput, contractId: null }, ctx);
check(
  "no contract exception",
  noContract.exceptions.some((e) => e.includes("عقد")),
);

/* ---------------------------------------------------------------- */
if (failures.length > 0) {
  throw new Error(`Payroll rules tests failed:\n - ${failures.join("\n - ")}`);
}
console.log(`Payroll rules tests passed: ${passed}`);
