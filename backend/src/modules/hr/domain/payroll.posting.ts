/**
 * بناء قيد استحقاق الرواتب (P-01) — منطق نقي قابل للاختبار بلا قاعدة بيانات.
 *
 * القاعدة الوحيدة: Σ مدين = Σ دائن، بحكم البناء لا بحكم الفحص.
 * المدين = استحقاقات الموظفين (موزّعة على مراكز التكلفة) + مساهمات المنشأة.
 * الدائن = صافي الأجر + كل استقطاع (تأمينات، ضريبة، قروض، جهات أخرى).
 *
 * لا يُنشئ هذا الملف قيداً ولا يكتب شيئاً — يُرجع سطوراً فقط، ثم يكتبها
 * AccountingService داخل معاملة واحدة (ADR-002/008).
 */

export interface DeductionComponentDetail {
  componentCode: string;
  amount: number;
  source?: string | null;
  accountCode?: string | null;
}

export interface AccrualLine {
  employeeId: string;
  employeeName: string;
  employeeCode: string | null;
  costCenterId: string | null;
  departmentName: string | null;
  earnings: number;
  deductions: number;
  netPay: number;
  loansRecovered: number;
  taxAmount: number;
  socialEmployee: number;
  socialEmployer: number;
  /** تفاصيل مكوّنات الاستقطاع الاختيارية لتمييز الجزاءات (4912) عن الجهات الأخرى (2226). */
  deductionComponents?: DeductionComponentDetail[];
}

export interface AccountMapping {
  salaryExpense: string;
  employerExpense: string;
  netPay: string;
  siEmployee: string;
  siEmployer: string;
  incomeTax: string;
  otherDeduction: string;
  employeeLoan: string;
  /** إيرادات الجزاءات والخصومات التأديبية (4912) — اختياري، يسقط إلى otherDeduction عند الغياب. */
  finesIncome?: string;
}

export interface JournalLineDraft {
  account_code: string;
  debit: number;
  credit: number;
  memo: string;
  partner_type: string | null;
  partner_id: string | null;
  cost_center_id: string | null;
  /** لقطة للموظف صاحب السطر — تُستخدم للتأمين/الضريبة/القرض */
  employee_id?: string | null;
}

const PENALTY_COMPONENT_CODES = new Set([
  "DEDUCTION",
  "PENALTY",
  "FINE",
  "FINES",
  "DISCIPLINARY",
  "ABSENCE",
]);

/** يوزع استقطاعات الموظف غير القانونية بين إيرادات الجزاءات (4912) والحسابات الصريحة والجهات الأخرى (2226). */
function allocateOtherDeductionAccounts(
  components: readonly DeductionComponentDetail[] | undefined,
  otherAmount: number,
  finesAccount: string | undefined,
  defaultOtherAccount: string,
): Map<string, number> {
  const byAccount = new Map<string, number>();
  if (otherAmount <= 0) return byAccount;
  if (!components || components.length === 0) {
    byAccount.set(defaultOtherAccount, otherAmount);
    return byAccount;
  }

  let remaining = otherAmount;
  for (const comp of components) {
    if (remaining <= 0) break;
    if (comp.source === "LEAVE") continue;
    const code = String(comp.componentCode ?? "")
      .trim()
      .toUpperCase();
    if (code === "SI_EMP" || code === "TAX") continue;
    const amt = round2(Math.min(remaining, Math.max(0, Number(comp.amount) || 0)));
    if (amt <= 0) continue;

    const explicit = comp.accountCode?.trim();
    const targetAccount = explicit
      ? explicit
      : finesAccount && PENALTY_COMPONENT_CODES.has(code)
        ? finesAccount
        : defaultOtherAccount;
    byAccount.set(targetAccount, round2((byAccount.get(targetAccount) ?? 0) + amt));
    remaining = round2(remaining - amt);
  }

  if (remaining > 0) {
    byAccount.set(
      defaultOtherAccount,
      round2((byAccount.get(defaultOtherAccount) ?? 0) + remaining),
    );
  }
  return byAccount;
}
/** تقريب نصف-أعلى لمنزلتين — مطابق لـ round2 في محرك الحساب. */
export function round2(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100);
}

export interface AccrualBuildResult {
  lines: JournalLineDraft[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
  /** الفرق المتبقي بعد البناء — يجب أن يكون صفراً. */
  difference: number;
  /** استقطاعات لم تُصنّف (بلا مكوّن قانوني معروف) — تُحمَّل على «جهات أخرى». */
  unclassifiedDeductions: number;
  /** إجمالي استحقاقات الموظفين — يُقارن بـ total_earnings في التشغيلة. */
  totalEarnings: number;
  /** إجمالي مساهمات المنشأة — يُقارن بـ total_employer_contributions. */
  totalEmployerContributions: number;
  /** إجمالي صافي الأجر — يُقارن بـ total_net. */
  totalNet: number;
}

/**
 * يبني سطور القيد.
 *
 * @param rows سطور التشغيلة (لقطة من قاعدة البيانات)
 * @param mapping أكواد الحسابات من hr_ledger_account_mappings
 * @param memoPrefix نص المذكرة
 */
export function buildAccrualJournalLines(
  rows: AccrualLine[],
  mapping: AccountMapping,
  memoPrefix = "استحقاق رواتب",
): AccrualBuildResult {
  const lines: JournalLineDraft[] = [];

  // 1) تجميع الاستحقاقات حسب مركز التكلفة — سطر مدين واحد لكل مركز.
  const earningsByCostCenter = new Map<string | null, number>();
  let employerTotal = 0;
  let totalNet = 0;

  for (const row of rows) {
    const key = row.costCenterId;
    earningsByCostCenter.set(key, round2((earningsByCostCenter.get(key) ?? 0) + row.earnings));
    employerTotal = round2(employerTotal + row.socialEmployer);
  }

  for (const [costCenterId, amount] of earningsByCostCenter.entries()) {
    if (amount <= 0) continue;
    lines.push({
      account_code: mapping.salaryExpense,
      debit: amount,
      credit: 0,
      memo: `${memoPrefix} — استحقاقات الموظفين`,
      partner_type: null,
      partner_id: null,
      cost_center_id: costCenterId,
    });
  }

  // 2) مساهمة المنشأة — مصروف مستقل، موزّع أيضاً.
  if (employerTotal > 0) {
    const byCenter = new Map<string | null, number>();
    for (const row of rows) {
      if (row.socialEmployer <= 0) continue;
      byCenter.set(
        row.costCenterId,
        round2((byCenter.get(row.costCenterId) ?? 0) + row.socialEmployer),
      );
    }
    for (const [costCenterId, amount] of byCenter.entries()) {
      if (amount <= 0) continue;
      lines.push({
        account_code: mapping.employerExpense,
        debit: amount,
        credit: 0,
        memo: `${memoPrefix} — مساهمات المنشأة`,
        partner_type: null,
        partner_id: null,
        cost_center_id: costCenterId,
      });
    }
  }

  // 3) الدائنون: صافي الأجر لكل موظف (الطرف = الموظف).
  for (const row of rows) {
    if (row.netPay <= 0) continue;
    totalNet = round2(totalNet + row.netPay);
    lines.push({
      account_code: mapping.netPay,
      debit: 0,
      credit: round2(row.netPay),
      memo: `${memoPrefix} — صافي أجر ${row.employeeName}`,
      partner_type: "EMPLOYEE",
      partner_id: row.employeeId,
      cost_center_id: row.costCenterId,
    });
  }

  // 4) استقطاعات قانونية لكل موظف — طرفها = الموظف، فيبقى دفتر أستاذه
  //    حاملاً صافي أجره وتأميناته وضريبته وقسطه في قيد واحد (الخطة §11.1).
  let otherTotal = 0;
  const creditedByAccount = new Map<string, number>();
  for (const row of rows) {
    const siEmployee = round2(row.socialEmployee);
    const tax = round2(row.taxAmount);
    const loan = round2(row.loansRecovered);
    const other = round2(Math.max(0, round2(row.deductions - siEmployee - tax - loan)));
    const splitMap = allocateOtherDeductionAccounts(
      row.deductionComponents,
      other,
      mapping.finesIncome,
      mapping.otherDeduction,
    );
    for (const [accountCode, amt] of splitMap.entries()) {
      if (accountCode === mapping.otherDeduction) {
        otherTotal = round2(otherTotal + amt);
      } else {
        creditedByAccount.set(accountCode, round2((creditedByAccount.get(accountCode) ?? 0) + amt));
      }
    }

    if (siEmployee > 0) {
      lines.push({
        account_code: mapping.siEmployee,
        debit: 0,
        credit: siEmployee,
        memo: `${memoPrefix} — تأمينات حصة الموظف ${row.employeeName}`,
        partner_type: "EMPLOYEE",
        partner_id: row.employeeId,
        cost_center_id: row.costCenterId,
      });
    }
    if (tax > 0) {
      lines.push({
        account_code: mapping.incomeTax,
        debit: 0,
        credit: tax,
        memo: `${memoPrefix} — ضريبة كسب/دخل ${row.employeeName}`,
        partner_type: "EMPLOYEE",
        partner_id: row.employeeId,
        cost_center_id: row.costCenterId,
      });
    }
    if (loan > 0) {
      lines.push({
        account_code: mapping.employeeLoan,
        debit: 0,
        credit: loan,
        memo: `${memoPrefix} — استرداد سلف وقروض ${row.employeeName}`,
        partner_type: "EMPLOYEE",
        partner_id: row.employeeId,
        cost_center_id: row.costCenterId,
      });
    }
    if (other > 0) {
      // التزام لجهة ثالثة (نقابة/محكمة…) — لا يُنسب للموظف، ويُجمَّع لاحقاً.
    }
  }

  const totals = {
    siEmployee: round2(rows.reduce((s, r) => s + r.socialEmployee, 0)),
    siEmployer: round2(rows.reduce((s, r) => s + r.socialEmployer, 0)),
    other: otherTotal,
  };

  // 5) مساهمة المنشأة كالتزام مستقل (دائن 2224) — ليست استقطاعاً من الموظف.
  if (totals.siEmployer > 0) {
    lines.push({
      account_code: mapping.siEmployer,
      debit: 0,
      credit: totals.siEmployer,
      memo: `${memoPrefix} — تأمينات حصة المنشأة`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }

  // 6) إيرادات الجزاءات والخصومات التأديبية (4912) وأي حساب صريح مخصص.
  for (const [accountCode, amount] of creditedByAccount.entries()) {
    if (amount <= 0) continue;
    lines.push({
      account_code: accountCode,
      debit: 0,
      credit: amount,
      memo:
        accountCode === mapping.finesIncome
          ? `${memoPrefix} — جزاءات وخصومات تأديبية`
          : `${memoPrefix} — استقطاعات مخصصة`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }

  // 7) استقطاعات الجهات الثالثة مجمّعة (لا طرف موظف — الطرف هو الجهة).
  if (totals.other > 0) {
    lines.push({
      account_code: mapping.otherDeduction,
      debit: 0,
      credit: totals.other,
      memo: `${memoPrefix} — استقطاعات أخرى`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }

  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);

  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: totals.other,
    totalEarnings: round2(rows.reduce((s, r) => s + r.earnings, 0)),
    totalEmployerContributions: totals.siEmployer,
    // الصافي = Σ الدائن − (تأمينات منشأة + استقطاعات أخرى التي هي دائنات أيضاً)
    // يُحسب مباشرة من السطور حتى يبقى متطابقاً مع قيد اليومية.
    totalNet,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * قيد الصرف (P-02): دفع صافي الأجر من حساب البنك/الصندوق.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface PaymentEntryInput {
  /** صافي الأجر لكل موظف كما استقر في التشغيلة. */
  lines: Array<{ employeeId: string; employeeName: string; netPay: number }>;
  netPayAccount: string;
  paymentAccount: string;
  memoPrefix?: string;
  reference?: string | null;
}

/**
 * يبني قيد الصرف:
 *   مدين  صافي الأجور المستحقة (تسوية الالتزام لكل موظف)
 *   دائن  البنك/الصندوق
 */
export function buildPaymentJournalLines(input: PaymentEntryInput): AccrualBuildResult {
  const memoPrefix = input.memoPrefix ?? "صرف رواتب";
  const lines: JournalLineDraft[] = [];

  const payable = input.lines
    .filter((l) => l.netPay > 0)
    .map((l) => ({ ...l, netPay: round2(l.netPay) }));

  for (const line of payable) {
    lines.push({
      account_code: input.netPayAccount,
      debit: line.netPay,
      credit: 0,
      memo: `${memoPrefix} — صافي أجر ${line.employeeName}`,
      partner_type: "EMPLOYEE",
      partner_id: line.employeeId,
      cost_center_id: null,
    });
  }

  const total = round2(payable.reduce((s, l) => s + l.netPay, 0));
  if (total > 0) {
    lines.push({
      account_code: input.paymentAccount,
      debit: 0,
      credit: total,
      memo: `${memoPrefix}${input.reference ? ` — ${input.reference}` : ""}`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }

  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);

  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: 0,
    totalEarnings: 0,
    totalEmployerContributions: 0,
    totalNet: total,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * قيد سداد الجهات (P-03/P-04): دفع التأمينات والضريبة للجهات الحكومية.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface RemittanceEntryInput {
  siEmployee: number;
  siEmployer: number;
  incomeTax: number;
  siEmployeeAccount: string;
  siEmployerAccount: string;
  incomeTaxAccount: string;
  paymentAccount: string;
  memoPrefix?: string;
  reference?: string | null;
}

export function buildRemittanceJournalLines(input: RemittanceEntryInput): AccrualBuildResult {
  const memoPrefix = input.memoPrefix ?? "تسوية مستحقات رواتب لدى الجهات";
  const lines: JournalLineDraft[] = [];

  const push = (account: string, amount: number, memo: string) => {
    const v = round2(amount);
    if (v <= 0) return;
    lines.push({
      account_code: account,
      debit: v,
      credit: 0,
      memo,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  };

  push(input.siEmployeeAccount, input.siEmployee, `${memoPrefix} — تأمينات حصة الموظف`);
  push(input.siEmployerAccount, input.siEmployer, `${memoPrefix} — تأمينات حصة المنشأة`);
  push(input.incomeTaxAccount, input.incomeTax, `${memoPrefix} — ضريبة كسب/دخل`);

  const total = round2(input.siEmployee + input.siEmployer + input.incomeTax);
  if (total > 0) {
    lines.push({
      account_code: input.paymentAccount,
      debit: 0,
      credit: total,
      memo: `${memoPrefix}${input.reference ? ` — ${input.reference}` : ""}`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }

  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);

  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: 0,
    totalEarnings: 0,
    totalEmployerContributions: 0,
    totalNet: 0,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * صرف قرض/سلفة للموظف (P-05): أصل مدين مقابل نقدية.
 * ──────────────────────────────────────────────────────────────────────────── */

export interface LoanDisbursementInput {
  employeeId: string;
  employeeName: string;
  amount: number;
  loanAccount: string;
  paymentAccount: string;
  reference?: string | null;
}

export function buildLoanDisbursementJournalLines(
  input: LoanDisbursementInput,
): AccrualBuildResult {
  const amount = round2(input.amount);
  const lines: JournalLineDraft[] = [];
  if (amount > 0) {
    lines.push({
      account_code: input.loanAccount,
      debit: amount,
      credit: 0,
      memo: `صرف قرض/سلفة — ${input.employeeName}`,
      partner_type: "EMPLOYEE",
      partner_id: input.employeeId,
      cost_center_id: null,
    });
    lines.push({
      account_code: input.paymentAccount,
      debit: 0,
      credit: amount,
      memo: `صرف قرض/سلفة${input.reference ? ` — ${input.reference}` : ""}`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }
  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);
  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: 0,
    totalEarnings: 0,
    totalEmployerContributions: 0,
    totalNet: amount,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * مكافأة نهاية الخدمة (P-06)
 * ──────────────────────────────────────────────────────────────────────────── */

export interface EosProvisionInput {
  /** المخصص الشهري (مصروف مقابل التزام). */
  amount: number;
  provisionAccount: string;
  expenseAccount: string;
  memoPrefix?: string;
  costCenterId?: string | null;
}

/** مدين 5241 مصروف / دائن 2227 مخصص. */
export function buildEosProvisionLines(input: EosProvisionInput): AccrualBuildResult {
  const amount = round2(input.amount);
  const memoPrefix = input.memoPrefix ?? "مخصص مكافأة نهاية الخدمة";
  const lines: JournalLineDraft[] = [];
  if (amount > 0) {
    lines.push({
      account_code: input.expenseAccount,
      debit: amount,
      credit: 0,
      memo: memoPrefix,
      partner_type: null,
      partner_id: null,
      cost_center_id: input.costCenterId ?? null,
    });
    lines.push({
      account_code: input.provisionAccount,
      debit: 0,
      credit: amount,
      memo: memoPrefix,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }
  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);
  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: 0,
    totalEarnings: 0,
    totalEmployerContributions: 0,
    totalNet: 0,
  };
}

export interface EosSettlementInput {
  employeeId: string;
  employeeName: string;
  /** المستحق النهائي (أجر + تسييل إجازات + مكافأة). */
  amount: number;
  /** المسحوب من المخصص (≤ المبلغ). */
  provisionUsed: number;
  provisionAccount: string;
  expenseAccount: string;
  payableAccount: string;
  memoPrefix?: string;
}

/**
 * مدين 2227 (بحد المخصص المتراكم)
 * مدين 5241 (أي عجز فوق المخصص)
 *    دائن 2229 (المستحق للموظف — الطرف = الموظف)
 */
export function buildEosSettlementLines(input: EosSettlementInput): AccrualBuildResult {
  const amount = round2(input.amount);
  const used = round2(Math.min(Math.max(0, input.provisionUsed), amount));
  const shortfall = round2(amount - used);
  const memoPrefix = input.memoPrefix ?? "تسوية مكافأة نهاية الخدمة";
  const lines: JournalLineDraft[] = [];
  if (used > 0) {
    lines.push({
      account_code: input.provisionAccount,
      debit: used,
      credit: 0,
      memo: `${memoPrefix} — من المخصص`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }
  if (shortfall > 0) {
    lines.push({
      account_code: input.expenseAccount,
      debit: shortfall,
      credit: 0,
      memo: `${memoPrefix} — عجز فوق المخصص`,
      partner_type: null,
      partner_id: null,
      cost_center_id: null,
    });
  }
  if (amount > 0) {
    lines.push({
      account_code: input.payableAccount,
      debit: 0,
      credit: amount,
      memo: `${memoPrefix} — ${input.employeeName}`,
      partner_type: "EMPLOYEE",
      partner_id: input.employeeId,
      cost_center_id: null,
    });
  }
  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const difference = round2(totalDebit - totalCredit);
  return {
    lines,
    totalDebit,
    totalCredit,
    balanced: Math.abs(difference) < 0.005,
    difference,
    unclassifiedDeductions: 0,
    totalEarnings: 0,
    totalEmployerContributions: 0,
    totalNet: 0,
  };
}

/**
 * H-6: يحوّل سطور قيد الاستحقاق من عملة التشغيلة (الأصلي) إلى العملة الأساسية
 * بسعر صرف مجمّد، ويضبط فرق تقريب صغير على أكبر سطر لتبقى القيد متوازناً.
 * - عند العملة الأساسية (rate = 1) يعيد السطور كما هي.
 */
export function convertAccrualLinesToBase(
  lines: JournalLineDraft[],
  exchangeRate: number,
): { lines: JournalLineDraft[]; totalDebit: number; totalCredit: number } {
  const rate = Number(exchangeRate) > 0 ? Number(exchangeRate) : 1;
  const toBase = (v: number) => Math.round(v * rate * 1000) / 1000;
  const out = lines.map((l) => ({
    ...l,
    debit: rate === 1 ? l.debit : toBase(l.debit),
    credit: rate === 1 ? l.credit : toBase(l.credit),
  }));
  if (rate !== 1) {
    const dr = Math.round(out.reduce((s, l) => s + l.debit, 0) * 1000) / 1000;
    const cr = Math.round(out.reduce((s, l) => s + l.credit, 0) * 1000) / 1000;
    const diff = Math.round((dr - cr) * 1000) / 1000;
    if (diff !== 0) {
      const side: "debit" | "credit" = diff > 0 ? "debit" : "credit";
      let idx = -1;
      for (let i = 0; i < out.length; i++) {
        if (out[i][side] > 0 && (idx < 0 || out[i][side] > out[idx][side])) idx = i;
      }
      if (idx >= 0) {
        out[idx][side] = Math.max(0, Math.round((out[idx][side] - Math.abs(diff)) * 1000) / 1000);
      }
    }
  }
  return {
    lines: out,
    totalDebit: Math.round(out.reduce((s, l) => s + l.debit, 0) * 1000) / 1000,
    totalCredit: Math.round(out.reduce((s, l) => s + l.credit, 0) * 1000) / 1000,
  };
}
