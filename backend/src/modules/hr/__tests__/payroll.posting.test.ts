/**
 * اختبارات بناء قيد استحقاق الرواتب (P-01).
 * التشغيل: npx tsx backend/src/modules/hr/__tests__/payroll.posting.test.ts
 */

import {
  buildAccrualJournalLines,
  convertAccrualLinesToBase,
  type AccrualLine,
  type AccountMapping,
} from "../domain/payroll.posting";

let passed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, actual?: unknown) {
  if (condition) passed += 1;
  else failures.push(actual === undefined ? label : `${label} (actual: ${JSON.stringify(actual)})`);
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

/* ---------------------------------------------------------------- */
/* 1) مثال الخطة §11.4 حرفياً                                        */
/*    إجمالي 135,000 · تأمينات موظف 7,500 · ضريبة 2,000 · قرض 8,000  */
/*    صافي 117,500 · مساهمة منشأة 9,000                              */
/*    ⇒ مدين 144,000 = دائن 144,000                                  */
/* ---------------------------------------------------------------- */
const example: AccrualLine[] = [
  {
    employeeId: "e1",
    employeeName: "موظف",
    employeeCode: "EMP-0001",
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
];

const result = buildAccrualJournalLines(example, mapping);

check("example: balanced", result.balanced, result);
check("example: debit === credit", result.totalDebit === result.totalCredit, {
  d: result.totalDebit,
  c: result.totalCredit,
});
check("example: debit 144,000", Math.abs(result.totalDebit - 144000) < 0.001, result.totalDebit);
check("example: credit 144,000", Math.abs(result.totalCredit - 144000) < 0.001, result.totalCredit);

const netLine = result.lines.find((l) => l.account_code === "2222");
check("example: net payable 117,500", Math.abs((netLine?.credit ?? 0) - 117500) < 0.001);
check("example: net line partner is employee", netLine?.partner_id === "e1");
check("example: net line carries cost centre", netLine?.cost_center_id === "cc-admin");

const siEmp = result.lines.find((l) => l.account_code === "2223");
check(
  "example: SI employee 7,500",
  Math.abs(calculateBy(result.lines, "2223", "credit") - 7500) < 0.001,
);
check("example: SI employee line partner is employee", siEmp?.partner_id === "e1");

const siEr = result.lines.find((l) => l.account_code === "2224");
check("example: SI employer 9,000", Math.abs((siEr?.credit ?? 0) - 9000) < 0.001);

const loan = result.lines.find((l) => l.account_code === "1232");
check("example: loan 8,000", Math.abs(calculateBy(result.lines, "1232", "credit") - 8000) < 0.001);
check("example: loan line partner is employee", loan?.partner_id === "e1");

function calculateBy(
  lines: Array<{ account_code: string; debit: number; credit: number }>,
  account: string,
  side: "debit" | "credit",
): number {
  return lines.filter((l) => l.account_code === account).reduce((s, l) => s + l[side], 0);
}

/* ---------------------------------------------------------------- */
/* 2) توزيع مركزين للتكلفة: سطر مدين لكل مركز                       */
/* ---------------------------------------------------------------- */
const twoCenters: AccrualLine[] = [
  {
    ...example[0],
    employeeId: "e1",
    costCenterId: "cc-admin",
    earnings: 80000,
    deductions: 0,
    netPay: 80000,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 0,
    socialEmployer: 0,
  },
  {
    ...example[0],
    employeeId: "e2",
    costCenterId: "cc-prod",
    earnings: 40000,
    deductions: 0,
    netPay: 40000,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 0,
    socialEmployer: 0,
  },
];

const split = buildAccrualJournalLines(twoCenters, mapping);
const debitLines = split.lines.filter((l) => l.account_code === "5221");
check("split: two debit lines", debitLines.length === 2, debitLines.length);
check(
  "split: admin 80,000",
  debitLines.some((l) => l.cost_center_id === "cc-admin" && Math.abs(l.debit - 80000) < 0.001),
);
check(
  "split: prod 40,000",
  debitLines.some((l) => l.cost_center_id === "cc-prod" && Math.abs(l.debit - 40000) < 0.001),
);
check("split: balanced", split.balanced, split);

/* ---------------------------------------------------------------- */
/* 3) استقطاع غير مصنّف → يُحمَّل على «جهات أخرى» ويبقى متوازناً     */
/* ---------------------------------------------------------------- */
const withOther: AccrualLine[] = [
  {
    ...example[0],
    earnings: 10000,
    deductions: 1500,
    netPay: 8500,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 0,
    socialEmployer: 0,
  },
];
const otherResult = buildAccrualJournalLines(withOther, mapping);
check("other deductions routed", Math.abs(otherResult.unclassifiedDeductions - 1500) < 0.001);
check("other deductions balanced", otherResult.balanced, otherResult);
check(
  "other deduction line exists",
  otherResult.lines.some((l) => l.account_code === "2226" && Math.abs(l.credit - 1500) < 0.001),
);
check(
  "other deduction line has no employee partner",
  otherResult.lines.find((l) => l.account_code === "2226")?.partner_id === null,
);

/* ---------------------------------------------------------------- */
/* 4) صافي صفر لا يُنشئ سطر دائن                                    */
/* ---------------------------------------------------------------- */
const zeroNet: AccrualLine[] = [
  {
    ...example[0],
    earnings: 0,
    deductions: 0,
    netPay: 0,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 0,
    socialEmployer: 0,
  },
];
const zeroResult = buildAccrualJournalLines(zeroNet, mapping);
check("zero: no net line", !zeroResult.lines.some((l) => l.account_code === "2222"));
check("zero: balanced trivially", zeroResult.balanced, zeroResult);

/* ---------------------------------------------------------------- */
/* 5) عشرات الموظفين — لا انزلاق تقريب                              */
/* ---------------------------------------------------------------- */
const many: AccrualLine[] = Array.from({ length: 137 }, (_, i) => ({
  employeeId: `e${i}`,
  employeeName: `موظف ${i}`,
  employeeCode: `EMP-${i}`,
  costCenterId: i % 3 === 0 ? "cc-a" : i % 3 === 1 ? "cc-b" : null,
  departmentName: null,
  earnings: 1234.56,
  deductions: 234.56,
  netPay: 1000,
  loansRecovered: 0,
  taxAmount: 0,
  socialEmployee: 234.56,
  socialEmployer: 0,
}));
const big = buildAccrualJournalLines(many, mapping);
check("many: balanced", big.balanced, big);
check("many: debit === credit exactly", big.totalDebit === big.totalCredit, {
  d: big.totalDebit,
  c: big.totalCredit,
});

/* ---------------------------------------------------------------- */
/* H-6: تحويل قيد الرواتب بعملة أجنبية إلى العملة الأساسية          */
/* ---------------------------------------------------------------- */
const foreignBuilt = buildAccrualJournalLines(example, mapping);
const conv = convertAccrualLinesToBase(foreignBuilt.lines, 2650);
check("H-6: converted entry stays balanced", conv.totalDebit === conv.totalCredit, {
  d: conv.totalDebit,
  c: conv.totalCredit,
});
check(
  "H-6: base amounts equal original × rate (within rounding)",
  Math.abs(conv.totalDebit - foreignBuilt.totalDebit * 2650) <= 0.01,
  { base: conv.totalDebit, expected: foreignBuilt.totalDebit * 2650 },
);
const same = convertAccrualLinesToBase(foreignBuilt.lines, 1);
check("H-6: rate 1 leaves lines unchanged", same.totalDebit === foreignBuilt.totalDebit, {
  d: same.totalDebit,
  expected: foreignBuilt.totalDebit,
});

/* ---------------------------------------------------------------- */
/* H5: فصل الجزاءات التأديبية إلى 4912 مقابل خصومات الجهات الأخرى 2226 */
/* ---------------------------------------------------------------- */
const finesMapping: AccountMapping = {
  ...mapping,
  finesIncome: "4912",
};
const withFinesAndThirdParty: AccrualLine[] = [
  {
    ...example[0],
    earnings: 10000,
    deductions: 1500,
    netPay: 8500,
    loansRecovered: 0,
    taxAmount: 0,
    socialEmployee: 0,
    socialEmployer: 0,
    deductionComponents: [
      { componentCode: "DEDUCTION", amount: 600, source: "ADJUSTMENT", accountCode: null },
      { componentCode: "UNION_FEE", amount: 900, source: "CONTRACT", accountCode: null },
    ],
  },
];
const finesResult = buildAccrualJournalLines(withFinesAndThirdParty, finesMapping);
check("H5: fines & third-party balanced", finesResult.balanced, finesResult);
check(
  "H5: disciplinary deduction routed to 4912 FINES_INCOME",
  Math.abs(calculateBy(finesResult.lines, "4912", "credit") - 600) < 0.001,
);
check(
  "H5: third-party deduction remains on 2226 OTHER_DEDUCTION",
  Math.abs(calculateBy(finesResult.lines, "2226", "credit") - 900) < 0.001,
);

/* ---------------------------------------------------------------- */
if (failures.length > 0) {
  throw new Error(`Payroll posting tests failed:\n - ${failures.join("\n - ")}`);
}
console.log(`Payroll posting tests passed: ${passed}`);
