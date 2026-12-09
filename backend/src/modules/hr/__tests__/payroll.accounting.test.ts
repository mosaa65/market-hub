/**
 * اختبارات المرحلة 6 — قيود الرواتب المساندة (P-02…P-06) وثوابت الترحيل.
 * التشغيل: npx tsx backend/src/modules/hr/__tests__/payroll.accounting.test.ts
 *
 * يغطي:
 *  - توازن كل قيد (مدين = دائن) بحكم البناء.
 *  - قيد الصرف P-02 لكل موظف (طرف = EMPLOYEE).
 *  - تسوية الجهات P-03/P-04.
 *  - صرف القرض P-05 (أصل مدين، لا مصروف).
 *  - مخصص P-06 وتسويته (من المخصص + العجز).
 *  - ثابت استحقاق الرواتب: إجماليات القيد = إجماليات التشغيلة (لا انحراف تقريب).
 *  - عكس القيد: مجموع القيد + العكس = صفر لكل حساب.
 */

import {
  buildAccrualJournalLines,
  buildEosProvisionLines,
  buildEosSettlementLines,
  buildLoanDisbursementJournalLines,
  buildPaymentJournalLines,
  buildRemittanceJournalLines,
  type AccrualLine,
  type AccountMapping,
  type JournalLineDraft,
} from "../domain/payroll.posting";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, actual?: unknown) {
  if (condition) passed += 1;
  else failures.push(actual === undefined ? label : `${label} (actual: ${JSON.stringify(actual)})`);
}

function sumBy(lines: JournalLineDraft[], account: string, side: "debit" | "credit"): number {
  return (
    Math.round(
      lines.filter((l) => l.account_code === account).reduce((s, l) => s + l[side], 0) * 100,
    ) / 100
  );
}

const mapping: AccountMapping = {
  salaryExpense: "5221",
  employerExpense: "5231",
  netPay: "2222",
  siEmployee: "2223",
  siEmployer: "2224",
  incomeTax: "2225",
  otherDeduction: "2226",
  employeeLoan: "1232",
};

/* ------------------------------------------------------------------ */
/* 1) قيد الصرف P-02                                                   */
/* ------------------------------------------------------------------ */
const payment = buildPaymentJournalLines({
  lines: [
    { employeeId: "e1", employeeName: "أحمد", netPay: 117500 },
    { employeeId: "e2", employeeName: "سارة", netPay: 40000.5 },
  ],
  netPayAccount: "2222",
  paymentAccount: "1111",
  reference: "TRF-1",
});

check("P-02: balanced", payment.balanced, payment);
check("P-02: debits net payable 157,500.50", payment.totalDebit === 157500.5, payment.totalDebit);
check("P-02: credit bank equals total", payment.totalCredit === 157500.5, payment.totalCredit);
check(
  "P-02: one debit line per employee with EMPLOYEE partner",
  payment.lines.filter((l) => l.account_code === "2222" && l.partner_type === "EMPLOYEE").length ===
    2,
);
check(
  "P-02: net payable debit is fully tagged",
  sumBy(payment.lines, "2222", "debit") === 157500.5,
);
check("P-02: no credit on 2222", sumBy(payment.lines, "2222", "credit") === 0);

/* ------------------------------------------------------------------ */
/* 2) التسوية القانونية P-03/P-04                                      */
/* ------------------------------------------------------------------ */
const remit = buildRemittanceJournalLines({
  siEmployee: 7500,
  siEmployer: 9000,
  incomeTax: 2000,
  siEmployeeAccount: "2223",
  siEmployerAccount: "2224",
  incomeTaxAccount: "2225",
  paymentAccount: "1101",
});
check("P-03: balanced", remit.balanced, remit);
check("P-03: debits 18,500", remit.totalDebit === 18500, remit.totalDebit);
check("P-03: SI employee debit 7,500", sumBy(remit.lines, "2223", "debit") === 7500);
check("P-03: SI employer debit 9,000", sumBy(remit.lines, "2224", "debit") === 9000);
check("P-03: income tax debit 2,000", sumBy(remit.lines, "2225", "debit") === 2000);
check("P-03: cash credit 18,500", sumBy(remit.lines, "1101", "credit") === 18500);

/* ------------------------------------------------------------------ */
/* 3) صرف القرض P-05 — أصل مدين لا مصروف                              */
/* ------------------------------------------------------------------ */
const loan = buildLoanDisbursementJournalLines({
  employeeId: "e1",
  employeeName: "أحمد",
  amount: 25000,
  loanAccount: "1232",
  paymentAccount: "1111",
});
check("P-05: balanced", loan.balanced, loan);
check("P-05: loan receivable debit 25,000", sumBy(loan.lines, "1232", "debit") === 25000);
check("P-05: bank credit 25,000", sumBy(loan.lines, "1111", "credit") === 25000);
check("P-05: no expense line", !loan.lines.some((l) => l.account_code.startsWith("52")));
check(
  "P-05: partner is employee",
  loan.lines.find((l) => l.account_code === "1232")?.partner_id === "e1",
);

/* ------------------------------------------------------------------ */
/* 4) مخصص مكافأة نهاية الخدمة P-06                                   */
/* ------------------------------------------------------------------ */
const provision = buildEosProvisionLines({
  amount: 15000,
  provisionAccount: "2227",
  expenseAccount: "5241",
});
check("P-06 provision: balanced", provision.balanced, provision);
check(
  "P-06 provision: expense 5241 debit 15,000",
  sumBy(provision.lines, "5241", "debit") === 15000,
);
check(
  "P-06 provision: liability 2227 credit 15,000",
  sumBy(provision.lines, "2227", "credit") === 15000,
);

/* ------------------------------------------------------------------ */
/* 5) تسوية نهاية الخدمة: من المخصص + العجز                           */
/* ------------------------------------------------------------------ */
const settlement = buildEosSettlementLines({
  employeeId: "e1",
  employeeName: "أحمد",
  amount: 100000,
  provisionUsed: 60000,
  provisionAccount: "2227",
  expenseAccount: "5241",
  payableAccount: "2229",
});
check("P-06 settlement: balanced", settlement.balanced, settlement);
check("P-06 settlement: debit 100,000", settlement.totalDebit === 100000, settlement.totalDebit);
check("P-06 settlement: provision used 60,000", sumBy(settlement.lines, "2227", "debit") === 60000);
check("P-06 settlement: shortfall 40,000", sumBy(settlement.lines, "5241", "debit") === 40000);
check("P-06 settlement: payable 100,000", sumBy(settlement.lines, "2229", "credit") === 100000);
check(
  "P-06 settlement: payable partner is employee",
  settlement.lines.find((l) => l.account_code === "2229")?.partner_id === "e1",
);

/* المخصص أكبر من المستحق → لا عجز سالب ولا مخصص أكبر من الالتزام. */
const capped = buildEosSettlementLines({
  employeeId: "e1",
  employeeName: "أحمد",
  amount: 40000,
  provisionUsed: 90000,
  provisionAccount: "2227",
  expenseAccount: "5241",
  payableAccount: "2229",
});
check("P-06 capped: balanced", capped.balanced, capped);
check(
  "P-06 capped: provision used capped at amount",
  sumBy(capped.lines, "2227", "debit") === 40000,
);
check("P-06 capped: no expense line", sumBy(capped.lines, "5241", "debit") === 0);

/* ------------------------------------------------------------------ */
/* 6) ثابت استحقاق الرواتب: إجماليات القيد = إجماليات التشغيلة        */
/* ------------------------------------------------------------------ */
const rows: AccrualLine[] = [
  {
    employeeId: "e1",
    employeeName: "أحمد",
    employeeCode: "EMP-1",
    costCenterId: "cc-admin",
    departmentName: "الإدارة",
    earnings: 135000,
    deductions: 17500,
    netPay: 117500,
    loansRecovered: 8000,
    taxAmount: 2000,
    socialEmployee: 7500,
    socialEmployer: 9000,
  },
  {
    employeeId: "e2",
    employeeName: "سارة",
    employeeCode: "EMP-2",
    costCenterId: "cc-prod",
    departmentName: "الإنتاج",
    earnings: 90000,
    deductions: 5400,
    netPay: 84600,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 5400,
    socialEmployer: 8100,
  },
];
const accrual = buildAccrualJournalLines(rows, mapping, "استحقاق رواتب TEST");

check("accrual: balanced", accrual.balanced, accrual);
check("accrual: total earnings match", accrual.totalEarnings === 225000, accrual.totalEarnings);
check("accrual: total net match", accrual.totalNet === 202100, accrual.totalNet);
check(
  "accrual: employer contributions match",
  accrual.totalEmployerContributions === 17100,
  accrual.totalEmployerContributions,
);
check(
  "accrual: debit = earnings + employer",
  accrual.totalDebit === 225000 + 17100,
  accrual.totalDebit,
);
check(
  "accrual: one debit line per cost centre",
  accrual.lines.filter((l) => l.account_code === "5221").length === 2,
);
check(
  "accrual: employer expense split by cost centre",
  accrual.lines.filter((l) => l.account_code === "5231").length === 2,
);

/* كل سطور الالتزام للموظف تحمل طرفه — دفتر أستاذ الموظف موثّق. */
const employeeTagged = accrual.lines.filter(
  (l) =>
    ["2222", "2223", "2225", "1232"].includes(l.account_code) &&
    l.partner_type === "EMPLOYEE" &&
    l.partner_id,
);
check(
  "accrual: all employee liability lines are tagged",
  employeeTagged.length === 6,
  employeeTagged.length,
);
check(
  "accrual: employee liability total = their deductions",
  // صافي الأجر + كل استقطاعات الموظف = إجمالي استحقاقاته (فتُغطّى كلفة الموظف كلها في طرفه).
  employeeTagged.reduce((s, l) => s + l.credit - l.debit, 0) === 225000,
);
// العدد المتوقع: 2222 (2) + 2223 (2) + 2225 (1) + 1232 (1) = 6

/* ------------------------------------------------------------------ */
/* 7) القيد + قيد العكس = صفر                                          */
/* ------------------------------------------------------------------ */
const reversalLines: JournalLineDraft[] = accrual.lines.map((l) => ({
  ...l,
  debit: l.credit,
  credit: l.debit,
}));
const net = new Map<string, number>();
for (const l of [...accrual.lines, ...reversalLines]) {
  net.set(
    l.account_code,
    Math.round(((net.get(l.account_code) ?? 0) + l.debit - l.credit) * 100) / 100,
  );
}
check(
  "reversal: every account nets to zero",
  [...net.values()].every((v) => Math.abs(v) < 0.005),
  [...net.entries()],
);

/* ------------------------------------------------------------------ */
/* 8) لا انحراف تقريب عبر 1,000 موظف                                  */
/* ------------------------------------------------------------------ */
const thousand: AccrualLine[] = Array.from({ length: 1000 }, (_, i) => ({
  employeeId: `e${i}`,
  employeeName: `موظف ${i}`,
  employeeCode: `EMP-${i}`,
  costCenterId: `cc-${i % 7}`,
  departmentName: null,
  earnings: round2Test(1000 + (i % 13) * 17.33),
  deductions: round2Test(100 + (i % 5) * 3.71),
  netPay: round2Test(round2Test(1000 + (i % 13) * 17.33) - round2Test(100 + (i % 5) * 3.71)),
  loansRecovered: i % 5 === 0 ? 50 : 0,
  taxAmount: i % 3 === 0 ? 12.5 : 0,
  socialEmployee: round2Test(
    100 + (i % 5) * 3.71 - (i % 3 === 0 ? 12.5 : 0) - (i % 5 === 0 ? 50 : 0),
  ),
  socialEmployer: 25,
}));
const bigAccrual = buildAccrualJournalLines(thousand, mapping);
check("1000 rows: balanced", bigAccrual.balanced, bigAccrual);
check("1000 rows: debit === credit", bigAccrual.totalDebit === bigAccrual.totalCredit);
check(
  "1000 rows: one debit line per cost centre",
  bigAccrual.lines.filter((l) => l.account_code === "5221").length === 7,
);

function round2Test(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/* ---------------------------------------------------------------- */
if (failures.length > 0) {
  throw new Error(`Payroll accounting tests failed:\n - ${failures.join("\n - ")}`);
}
console.log(`Payroll accounting tests passed: ${passed}`);
