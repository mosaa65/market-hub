import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";
import type {
  PayrollComponent,
  PayrollAdjustment,
  ComponentCalc,
  ComponentType,
} from "../domain/payroll.rules";
import { allocateHrDocumentNumber } from "./hr-numbering";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface PeriodRow {
  id: string;
  code: string;
  year: number;
  month: number;
  start_date: string;
  end_date: string;
  pay_date: string | null;
  status: "OPEN" | "CLOSED";
  notes: string | null;
}

export interface RunRow {
  id: string;
  run_number: string | null;
  period_id: string;
  period_code: string | null;
  status: string;
  currency: string;
  /** عملة التشغيلة المجمّدة (M-8/H-6) — فارغة أو تساوي العملة الأساسية = عملة أساسية. */
  currency_code?: string | null;
  /** سعر الصرف المجمّد لعملة التشغيلة إلى العملة الأساسية (1 للأساسية). */
  exchange_rate?: number | null;
  base_currency_code?: string | null;
  employee_count: number;
  total_earnings: number;
  total_deductions: number;
  total_employer_contributions: number;
  total_net: number;
  proration_basis: string;
  working_days: number;
  journal_entry_id: string | null;
  calculated_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
}

export interface PayrollLineRow {
  id: string;
  run_id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  branch_id: string | null;
  cost_center_id: string | null;
  basic_salary: number;
  payable_days: number;
  absent_days: number;
  unpaid_leave_days: number;
  overtime_minutes: number;
  earnings: number;
  deductions: number;
  employer_contributions: number;
  net_pay: number;
  loans_recovered: number;
  tax_amount: number;
  social_employee: number;
  social_employer: number;
  notes: string | null;
}

export interface LineComponentRow {
  id: string;
  component_code: string;
  component_name: string;
  component_type: string;
  calc: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number;
  source: string;
  account_code: string | null;
}

/** معطيات موظف جاهزة للحساب (لقطة من الجداول). */
export interface EmployeePayrollSource {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_id: string | null;
  department_name: string | null;
  branch_id: string | null;
  cost_center_id: string | null;
  contract_id: string | null;
  basic_salary: number;
  weekly_hours: number | null;
  pay_frequency: string;
  components: PayrollComponent[];
  payable_days: number;
  absent_days: number;
  unpaid_leave_days: number;
  overtime_minutes: number;
  loan_instalment: number;
  loan_outstanding: number;
  adjustments: PayrollAdjustment[];
}

@Injectable()
export class PayrollRepository {
  /* ---------------------------- الفترات ---------------------------- */

  async listPeriods(tx: PoolClient): Promise<PeriodRow[]> {
    const { rows } = await tx.query(
      `SELECT id, code, year, month, start_date, end_date, pay_date,
              status::text AS status, notes
         FROM public.hr_payroll_periods
        ORDER BY year DESC, month DESC`,
    );
    return rows.map((r) => ({
      ...r,
      year: num(r.year) ?? 0,
      month: num(r.month) ?? 0,
    }));
  }

  async insertPeriod(
    tx: PoolClient,
    userId: string,
    input: {
      code: string;
      year: number;
      month: number;
      start_date: string;
      end_date: string;
      pay_date: string | null;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_payroll_periods
         (code, year, month, start_date, end_date, pay_date, notes, created_by)
       VALUES ($1, $2, $3, $4::date, $5::date, $6::date, $7, $8::uuid)
       RETURNING id`,
      [
        input.code,
        input.year,
        input.month,
        input.start_date,
        input.end_date,
        input.pay_date,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async updatePeriod(
    tx: PoolClient,
    id: string,
    input: {
      start_date: string;
      end_date: string;
      pay_date: string | null;
      notes: string | null;
    },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_payroll_periods
          SET start_date = $2::date, end_date = $3::date, pay_date = $4::date,
              notes = $5, updated_at = now()
        WHERE id = $1::uuid`,
      [id, input.start_date, input.end_date, input.pay_date, input.notes],
    );
    if (rowCount === 0) throw new NotFoundError("payroll_period", id);
  }

  async getPeriod(tx: PoolClient, id: string): Promise<PeriodRow> {
    const { rows } = await tx.query(
      `SELECT id, code, year, month, start_date, end_date, pay_date,
              status::text AS status, notes
         FROM public.hr_payroll_periods WHERE id = $1::uuid`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("payroll_period", id);
    return { ...rows[0], year: num(rows[0].year) ?? 0, month: num(rows[0].month) ?? 0 };
  }

  async setPeriodStatus(tx: PoolClient, id: string, status: "OPEN" | "CLOSED"): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_payroll_periods
          SET status = $2::public.hr_payroll_period_status, updated_at = now()
        WHERE id = $1::uuid`,
      [id, status],
    );
    if (rowCount === 0) throw new NotFoundError("payroll_period", id);
  }

  async periodExists(tx: PoolClient, year: number, month: number): Promise<boolean> {
    const { rows } = await tx.query<{ exists: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM public.hr_payroll_periods WHERE year = $1 AND month = $2) AS exists",
      [year, month],
    );
    return rows[0]?.exists === true;
  }

  /* ---------------------------- التشغيلات ---------------------------- */

  async listRuns(
    tx: PoolClient,
    filters: { status?: string; periodId?: string; limit: number },
  ): Promise<RunRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.status) {
      values.push(filters.status);
      where.push(`r.status = $${values.length}::public.hr_payroll_run_status`);
    }
    if (filters.periodId) {
      values.push(filters.periodId);
      where.push(`r.period_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT r.id, r.run_number, r.period_id, p.code AS period_code, r.status::text AS status,
              r.currency, r.employee_count, r.total_earnings, r.total_deductions,
              r.total_employer_contributions, r.total_net, r.proration_basis, r.working_days,
              r.journal_entry_id, r.calculated_at, r.approved_by, r.approved_at, r.created_at
         FROM public.hr_payroll_runs r
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE ${where.join(" AND ")}
        ORDER BY r.created_at DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => this.mapRun(r));
  }

  async getRun(tx: PoolClient, id: string): Promise<RunRow> {
    const { rows } = await tx.query(
      `SELECT r.id, r.run_number, r.period_id, p.code AS period_code, r.status::text AS status,
              r.currency, r.employee_count, r.total_earnings, r.total_deductions,
              r.total_employer_contributions, r.total_net, r.proration_basis, r.working_days,
              r.journal_entry_id, r.calculated_at, r.approved_by, r.approved_at, r.created_at
         FROM public.hr_payroll_runs r
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE r.id = $1::uuid`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("payroll_run", id);
    return this.mapRun(rows[0]);
  }

  private mapRun(r: Record<string, unknown>): RunRow {
    return {
      ...(r as unknown as RunRow),
      employee_count: num(r.employee_count) ?? 0,
      total_earnings: num(r.total_earnings) ?? 0,
      total_deductions: num(r.total_deductions) ?? 0,
      total_employer_contributions: num(r.total_employer_contributions) ?? 0,
      total_net: num(r.total_net) ?? 0,
      working_days: num(r.working_days) ?? 0,
    };
  }

  async nextRunNumber(tx: PoolClient, periodCode: string): Promise<string> {
    const { rows } = await tx.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.hr_payroll_runs WHERE run_number LIKE $1`,
      [`PAY-${periodCode}-%`],
    );
    const next = Number(rows[0]?.count ?? 0) + 1;
    return `PAY-${periodCode}-${String(next).padStart(4, "0")}`;
  }

  async insertRun(
    tx: PoolClient,
    userId: string,
    input: {
      run_number: string;
      period_id: string;
      currency: string;
      currency_symbol: string;
      proration_basis: string;
      working_days: number;
      notes: string | null;
      /** H-6: عملة التشغيلة وسعرها المجمّد إن كانت مختلفة عن الأساسية. */
      currency_code?: string | null;
      exchange_rate?: number | null;
      base_currency_code?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_payroll_runs
         (run_number, period_id, currency, currency_symbol, proration_basis,
          working_days, notes, created_by, currency_code, exchange_rate, base_currency_code)
       VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8::uuid, $9::char(3), $10::numeric, $11::char(3))
       RETURNING id`,
      [
        input.run_number,
        input.period_id,
        input.currency,
        input.currency_symbol,
        input.proration_basis,
        input.working_days,
        input.notes,
        userId,
        input.currency_code ?? null,
        input.exchange_rate ?? 1,
        input.base_currency_code ?? null,
      ],
    );
    return rows[0].id;
  }

  async setRunStatus(
    tx: PoolClient,
    id: string,
    status: string,
    extra?: { calculatedAt?: boolean; approvedBy?: string; reviewedBy?: string },
  ): Promise<void> {
    const { rowCount } = await tx.query(
      `UPDATE public.hr_payroll_runs
          SET status = $2::public.hr_payroll_run_status,
              calculated_at = CASE WHEN $3 THEN now() ELSE calculated_at END,
              approved_by = CASE WHEN $4::uuid IS NULL THEN approved_by ELSE $4::uuid END,
              approved_at = CASE WHEN $4::uuid IS NULL THEN approved_at ELSE now() END,
              reviewed_by = CASE WHEN $5::uuid IS NULL THEN reviewed_by ELSE $5::uuid END,
              reviewed_at = CASE WHEN $5::uuid IS NULL THEN reviewed_at ELSE now() END,
              version = version + 1,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        id,
        status,
        extra?.calculatedAt ?? false,
        extra?.approvedBy ?? null,
        extra?.reviewedBy ?? null,
      ],
    );
    if (rowCount === 0) throw new NotFoundError("payroll_run", id);
  }

  async deleteRunLines(tx: PoolClient, runId: string): Promise<void> {
    await tx.query("DELETE FROM public.hr_payroll_lines WHERE run_id = $1::uuid", [runId]);
  }

  async updateRunTotals(
    tx: PoolClient,
    runId: string,
    totals: {
      employeeCount: number;
      totalEarnings: number;
      totalDeductions: number;
      totalEmployerContributions: number;
      totalNet: number;
    },
  ): Promise<void> {
    await tx.query(
      `UPDATE public.hr_payroll_runs
          SET employee_count = $2, total_earnings = $3, total_deductions = $4,
              total_employer_contributions = $5, total_net = $6, updated_at = now()
        WHERE id = $1::uuid`,
      [
        runId,
        totals.employeeCount,
        totals.totalEarnings,
        totals.totalDeductions,
        totals.totalEmployerContributions,
        totals.totalNet,
      ],
    );
  }

  /* ---------------------------- السطور ---------------------------- */

  async insertLine(
    tx: PoolClient,
    runId: string,
    line: {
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
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_payroll_lines
         (run_id, employee_id, contract_id, employee_code, employee_name,
          department_id, department_name, branch_id, cost_center_id, basic_salary,
          payable_days, absent_days, unpaid_leave_days, overtime_minutes,
          earnings, deductions, employer_contributions, net_pay,
          loans_recovered, tax_amount, social_employee, social_employer)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, $7, $8::uuid, $9::uuid,
               $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
       RETURNING id`,
      [
        runId,
        line.employeeId,
        line.contractId,
        line.employeeCode,
        line.employeeName,
        line.departmentId,
        line.departmentName,
        line.branchId,
        line.costCenterId,
        line.basicSalary,
        line.payableDays,
        line.absentDays,
        line.unpaidLeaveDays,
        line.overtimeMinutes,
        line.earnings,
        line.deductions,
        line.employerContributions,
        line.netPay,
        line.loansRecovered,
        line.taxAmount,
        line.socialEmployee,
        line.socialEmployer,
      ],
    );
    return rows[0].id;
  }

  async insertLineComponent(
    tx: PoolClient,
    lineId: string,
    component: {
      componentId: string | null;
      componentCode: string;
      componentName: string;
      componentType: string;
      calc: string | null;
      quantity: number | null;
      rate: number | null;
      amount: number;
      source: string;
      accountCode: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.hr_payroll_line_components
         (line_id, component_id, component_code, component_name, component_type,
          calc, quantity, rate, amount, source, account_code)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::public.hr_component_type,
               $6::public.hr_component_calc, $7, $8, $9, $10, $11)`,
      [
        lineId,
        component.componentId,
        component.componentCode,
        component.componentName,
        component.componentType,
        component.calc,
        component.quantity,
        component.rate,
        component.amount,
        component.source,
        component.accountCode,
      ],
    );
  }

  async listLines(tx: PoolClient, runId: string): Promise<PayrollLineRow[]> {
    const { rows } = await tx.query(
      `SELECT id, run_id, employee_id, employee_code, employee_name, department_name,
              branch_id, cost_center_id, basic_salary, payable_days, absent_days,
              unpaid_leave_days, overtime_minutes, earnings, deductions,
              employer_contributions, net_pay, loans_recovered, tax_amount,
              social_employee, social_employer, notes
         FROM public.hr_payroll_lines
        WHERE run_id = $1::uuid
        ORDER BY employee_name`,
      [runId],
    );
    return rows.map((r) => ({
      ...r,
      basic_salary: num(r.basic_salary) ?? 0,
      payable_days: num(r.payable_days) ?? 0,
      absent_days: num(r.absent_days) ?? 0,
      unpaid_leave_days: num(r.unpaid_leave_days) ?? 0,
      overtime_minutes: num(r.overtime_minutes) ?? 0,
      earnings: num(r.earnings) ?? 0,
      deductions: num(r.deductions) ?? 0,
      employer_contributions: num(r.employer_contributions) ?? 0,
      net_pay: num(r.net_pay) ?? 0,
      loans_recovered: num(r.loans_recovered) ?? 0,
      tax_amount: num(r.tax_amount) ?? 0,
      social_employee: num(r.social_employee) ?? 0,
      social_employer: num(r.social_employer) ?? 0,
    }));
  }

  async listLineComponents(tx: PoolClient, lineId: string): Promise<LineComponentRow[]> {
    const { rows } = await tx.query(
      `SELECT id, component_code, component_name, component_type::text AS component_type,
              calc::text AS calc, quantity, rate, amount, source, account_code
         FROM public.hr_payroll_line_components
        WHERE line_id = $1::uuid
        ORDER BY component_type, component_code`,
      [lineId],
    );
    return rows.map((r) => ({
      ...r,
      quantity: num(r.quantity),
      rate: num(r.rate),
      amount: num(r.amount) ?? 0,
    }));
  }

  /** كل مكوّنات كل أسطر التشغيلة في استعلام واحد (لكشوف الرواتب). */
  async listLineComponentsForRun(
    tx: PoolClient,
    runId: string,
  ): Promise<Array<LineComponentRow & { line_id: string }>> {
    const { rows } = await tx.query(
      `SELECT c.id, c.line_id, c.component_code, c.component_name,
              c.component_type::text AS component_type, c.calc::text AS calc,
              c.quantity, c.rate, c.amount, c.source, c.account_code
         FROM public.hr_payroll_line_components c
         JOIN public.hr_payroll_lines l ON l.id = c.line_id
        WHERE l.run_id = $1::uuid
        ORDER BY c.component_type, c.component_code`,
      [runId],
    );
    return rows.map((r) => ({
      ...r,
      quantity: num(r.quantity),
      rate: num(r.rate),
      amount: num(r.amount) ?? 0,
    }));
  }

  /**
   * بيانات الطباعة لكشف راتب: الموظف + الفرع + بيانات البنك.
   * لا تُعاد رواتب/مكوّنات هنا — تُقرأ من hr_payroll_lines الملتقطة وقت الحساب.
   */
  async payslipEmployeeInfo(
    tx: PoolClient,
    runId: string,
  ): Promise<
    Array<{
      line_id: string;
      employee_id: string;
      employee_code: string;
      full_name_ar: string;
      full_name_en: string | null;
      national_id: string | null;
      department_name: string | null;
      position_name: string | null;
      branch_name: string | null;
      bank_name: string | null;
      iban: string | null;
      bank_account: string | null;
      hire_date: string | null;
    }>
  > {
    const { rows } = await tx.query(
      `SELECT l.id AS line_id, e.id AS employee_id, e.employee_code, e.full_name_ar,
              e.full_name_en, e.national_id, e.bank_name, e.iban, e.bank_account,
              e.hire_date::text AS hire_date,
              d.name_ar AS department_name, p.name_ar AS position_name,
              w.name AS branch_name
         FROM public.hr_payroll_lines l
         JOIN public.hr_employees e ON e.id = l.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
         LEFT JOIN public.hr_positions p ON p.id = e.position_id
         LEFT JOIN public.warehouses w ON w.id = e.branch_id
        WHERE l.run_id = $1::uuid`,
      [runId],
    );
    return rows;
  }

  /* ------------------- معطيات الحساب لكل موظف ------------------- */

  /**
   * يجمع كل ما يحتاجه المحرك في استعلام واحد:
   *  - العقد النشط (راتب أساسي، ساعات أسبوعية)
   *  - مكوّنات الراتب الفعّالة في تاريخ نهاية الفترة
   *  - الحضور المجمّع للفترة
   *  - الوقت الإضافي المعتمد
   *  - الإجازة غير المدفوعة المعتمدة
   *  - قسط القرض المستحق
   *  - التعديلات المعلّقة
   */
  async employeePayrollSources(
    tx: PoolClient,
    period: { id?: string | null; start_date: string; end_date: string },
    employeeIds: string[] | null,
  ): Promise<EmployeePayrollSource[]> {
    const { rows } = await tx.query(
      `WITH scope AS (
         SELECT e.id AS employee_id
           FROM public.hr_employees e
          WHERE e.status = 'ACTIVE'
            AND ($3::uuid[] IS NULL OR e.id = ANY($3::uuid[]))
       ),
       contract AS (
         SELECT DISTINCT ON (c.employee_id)
                c.employee_id, c.id AS contract_id, c.basic_salary, c.weekly_hours, c.pay_frequency
           FROM public.hr_employee_contracts c
          WHERE c.status = 'ACTIVE'
            AND c.start_date <= $2::date
            AND (c.end_date IS NULL OR c.end_date >= $1::date)
          ORDER BY c.employee_id, c.start_date DESC
       ),
       attendance AS (
         SELECT a.employee_id,
                COUNT(*) FILTER (WHERE a.status IN ('PRESENT','LATE','REMOTE','HOLIDAY')) AS present_days,
                COUNT(*) FILTER (WHERE a.status = 'ABSENT') AS absent_days,
                COALESCE(SUM(a.overtime_minutes), 0) AS overtime_minutes
           FROM public.hr_attendance_days a
          WHERE a.work_date BETWEEN $1::date AND $2::date
          GROUP BY a.employee_id
       ),
       approved_ot AS (
         SELECT o.employee_id, COALESCE(SUM(o.minutes), 0) AS minutes
           FROM public.hr_overtime_requests o
          WHERE o.status = 'APPROVED'
            AND o.work_date BETWEEN $1::date AND $2::date
          GROUP BY o.employee_id
       ),
       unpaid_leave AS (
         SELECT r.employee_id, COALESCE(SUM(r.days), 0) AS days
           FROM public.hr_leave_requests r
           JOIN public.hr_leave_types t ON t.id = r.leave_type_id
          WHERE r.status = 'APPROVED'
            AND t.is_paid = false
            AND r.start_date <= $2::date AND r.end_date >= $1::date
          GROUP BY r.employee_id
       ),
       loans AS (
         /*
          * القسط المستحق: مجموع أقساط القروض النشطة غير المستردة التي دورتها
          * الحالية (أو بلا دورة) — والقرض المفتوح إجمالاً. الاسترداد الفعلي
          * يُحدَّد لاحقاً في الخدمة بحد الرصيد والصافي المتاح (E5/E6).
          */
         SELECT l.employee_id,
                COALESCE(SUM(i.amount) FILTER (
                  WHERE i.recovered_at IS NULL
                    AND ($4::uuid IS NULL OR i.due_period_id IS NULL OR i.due_period_id = $4::uuid)
                ), 0) AS instalment,
                COALESCE(SUM(l.outstanding), 0) AS outstanding
           FROM public.hr_loans l
           LEFT JOIN public.hr_loan_installments i ON i.loan_id = l.id
          WHERE l.status = 'ACTIVE'
          GROUP BY l.employee_id
       )
       SELECT e.id AS employee_id, e.employee_code, e.full_name_ar AS employee_name,
              e.department_id, d.name_ar AS department_name, e.branch_id,
              d.cost_center_id,
              ct.contract_id, COALESCE(ct.basic_salary, 0) AS basic_salary,
              ct.weekly_hours, COALESCE(ct.pay_frequency, 'MONTHLY') AS pay_frequency,
              COALESCE(att.present_days, 0) AS present_days,
              COALESCE(att.absent_days, 0) AS absent_days,
              COALESCE(att.overtime_minutes, 0) + COALESCE(ot.minutes, 0) AS overtime_minutes,
              COALESCE(ul.days, 0) AS unpaid_leave_days,
              COALESCE(ln.instalment, 0) AS loan_instalment,
              COALESCE(ln.outstanding, 0) AS loan_outstanding
         FROM scope s
         JOIN public.hr_employees e ON e.id = s.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
         LEFT JOIN contract ct ON ct.employee_id = e.id
         LEFT JOIN attendance att ON att.employee_id = e.id
         LEFT JOIN approved_ot ot ON ot.employee_id = e.id
         LEFT JOIN unpaid_leave ul ON ul.employee_id = e.id
         LEFT JOIN loans ln ON ln.employee_id = e.id
        ORDER BY e.full_name_ar`,
      [period.start_date, period.end_date, employeeIds, period.id ?? null],
    );

    const sources: EmployeePayrollSource[] = [];
    for (const r of rows) {
      const components = await this.effectiveComponents(tx, r.employee_id, period.end_date);
      const adjustments = await this.pendingAdjustments(tx, r.employee_id);
      sources.push({
        employee_id: r.employee_id,
        employee_code: r.employee_code,
        employee_name: r.employee_name,
        department_id: r.department_id,
        department_name: r.department_name,
        branch_id: r.branch_id,
        cost_center_id: r.cost_center_id,
        contract_id: r.contract_id,
        basic_salary: num(r.basic_salary) ?? 0,
        weekly_hours: num(r.weekly_hours),
        pay_frequency: r.pay_frequency,
        components,
        payable_days: num(r.present_days) ?? 0,
        absent_days: num(r.absent_days) ?? 0,
        unpaid_leave_days: num(r.unpaid_leave_days) ?? 0,
        overtime_minutes: num(r.overtime_minutes) ?? 0,
        loan_instalment: num(r.loan_instalment) ?? 0,
        loan_outstanding: num(r.loan_outstanding) ?? 0,
        adjustments,
      });
    }
    return sources;
  }

  /** المكوّنات السارية في تاريخ معيّن (إسناد الموظف يتجاوز الدليل). */
  async effectiveComponents(
    tx: PoolClient,
    employeeId: string,
    asOf: string,
  ): Promise<PayrollComponent[]> {
    const { rows } = await tx.query(
      `SELECT c.id, c.code, c.name_ar AS name, c.type::text AS type, c.calc::text AS calc,
              c.rate, c.amount, c.account_code, c.is_taxable, c.is_statutory,
              ec.amount AS employee_amount, ec.rate AS employee_rate
         FROM public.hr_salary_components c
         LEFT JOIN LATERAL (
           SELECT amount, rate
             FROM public.hr_employee_components ec
            WHERE ec.employee_id = $1::uuid AND ec.component_id = c.id
              AND ec.effective_from <= $2::date
              AND (ec.effective_to IS NULL OR ec.effective_to >= $2::date)
            ORDER BY ec.effective_from DESC
            LIMIT 1
         ) ec ON true
        WHERE c.is_active
        ORDER BY c.sort_order, c.code`,
      [employeeId, asOf],
    );
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      type: r.type as ComponentType,
      calc: r.calc as ComponentCalc,
      rate: num(r.rate) ?? 0,
      amount: num(r.amount) ?? 0,
      accountCode: r.account_code,
      isTaxable: r.is_taxable,
      isStatutory: r.is_statutory,
      employeeAmount: num(r.employee_amount),
      employeeRate: num(r.employee_rate),
    }));
  }

  async pendingAdjustments(tx: PoolClient, employeeId: string): Promise<PayrollAdjustment[]> {
    const { rows } = await tx.query(
      `SELECT a.id, a.component_id, c.code, c.name_ar AS name, c.type::text AS type, a.amount
         FROM public.hr_payroll_adjustments a
         JOIN public.hr_salary_components c ON c.id = a.component_id
        WHERE a.employee_id = $1::uuid AND a.status = 'PENDING'
        ORDER BY a.created_at`,
      [employeeId],
    );
    return rows.map((r) => ({
      id: r.id,
      componentId: r.component_id,
      componentCode: r.code,
      componentName: r.name,
      componentType: r.type as ComponentType,
      amount: num(r.amount) ?? 0,
      reason: "",
    }));
  }

  async markAdjustmentsApplied(
    tx: PoolClient,
    runId: string,
    lineIdByEmployee: Map<string, string>,
  ): Promise<void> {
    for (const [employeeId, lineId] of lineIdByEmployee.entries()) {
      await tx.query(
        `UPDATE public.hr_payroll_adjustments
            SET status = 'APPLIED', run_id = $2::uuid, applied_line_id = $3::uuid
          WHERE employee_id = $1::uuid AND status = 'PENDING'`,
        [employeeId, runId, lineId],
      );
    }
  }

  async getAdjustment(
    tx: PoolClient,
    id: string,
  ): Promise<{
    employee_id: string;
    status: string;
    adjustment_number: string | null;
    component_type: string | null;
  } | null> {
    // to_jsonb يقرأ رقم السند حتى قبل تطبيق ترحيل الترقيم (يُعاد null).
    const { rows } = await tx.query<{
      employee_id: string;
      status: string;
      adjustment_number: string | null;
      component_type: string | null;
    }>(
      `SELECT a.employee_id, a.status, to_jsonb(a) ->> 'adjustment_number' AS adjustment_number,
              c.type::text AS component_type
         FROM public.hr_payroll_adjustments a
         LEFT JOIN public.hr_salary_components c ON c.id = a.component_id
        WHERE a.id = $1::uuid`,
      [id],
    );
    return rows[0] ?? null;
  }

  async resolveAdjustmentComponentId(tx: PoolClient, kind: "BONUS" | "DEDUCTION"): Promise<string> {
    if (kind === "DEDUCTION") {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id
           FROM public.hr_salary_components
          WHERE type = 'DEDUCTION' AND is_statutory = false AND is_active = true
          ORDER BY (code = 'DEDUCTION') DESC, sort_order
          LIMIT 1`,
      );
      if (rows[0]?.id) return rows[0].id;

      const inserted = await tx.query<{ id: string }>(
        `INSERT INTO public.hr_salary_components
           (code, name_ar, name_en, type, calc, rate, amount, account_code, is_taxable, is_statutory, is_active, sort_order)
         VALUES ('DEDUCTION', 'خصم / جزاء', 'Deduction', 'DEDUCTION', 'FIXED', 0, 0, NULL, false, false, true, 55)
         ON CONFLICT (code) DO UPDATE SET is_active = true
         RETURNING id`,
      );
      return inserted.rows[0].id;
    }

    const { rows } = await tx.query<{ id: string }>(
      `SELECT id
         FROM public.hr_salary_components
        WHERE type = 'EARNING' AND is_statutory = false AND is_active = true
        ORDER BY (code = 'BONUS') DESC, sort_order
        LIMIT 1`,
    );
    if (rows[0]?.id) return rows[0].id;

    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_salary_components
         (code, name_ar, name_en, type, calc, rate, amount, account_code, is_taxable, is_statutory, is_active, sort_order)
       VALUES ('BONUS', 'مكافأة', 'Bonus', 'EARNING', 'FIXED', 0, 0, '5231', true, false, true, 50)
       ON CONFLICT (code) DO UPDATE SET is_active = true
       RETURNING id`,
    );
    return inserted.rows[0].id;
  }

  /** يحدد نوع السند (مكافأة/خصم) من نوع المكوّن لاختيار تسلسل الترقيم الصحيح. */
  async adjustmentComponentType(tx: PoolClient, componentId: string): Promise<string | null> {
    const { rows } = await tx.query<{ type: string }>(
      "SELECT type::text AS type FROM public.hr_salary_components WHERE id = $1::uuid",
      [componentId],
    );
    return rows[0]?.type ?? null;
  }

  async insertAdjustment(
    tx: PoolClient,
    userId: string,
    input: {
      employee_id: string;
      component_id: string;
      run_id: string | null;
      amount: number;
      reason: string;
      entry_date?: string | null;
      /** رقم سند محفوظ مسبقاً (عند التعديل) — وإلا يُخصّص رقم جديد. */
      adjustment_number?: string | null;
    },
  ): Promise<{ id: string; adjustmentNumber: string | null }> {
    const createdAtSql = `CASE
           WHEN $7::date IS NULL THEN now()
           ELSE ($7::date + (now() AT TIME ZONE 'UTC')::time) AT TIME ZONE 'UTC'
         END`;
    const params = [
      input.employee_id,
      input.component_id,
      input.run_id,
      input.amount,
      input.reason,
      userId,
      input.entry_date ?? null,
    ];

    let adjustmentNumber = input.adjustment_number?.trim() || null;
    if (!adjustmentNumber) {
      const componentType = await this.adjustmentComponentType(tx, input.component_id);
      adjustmentNumber = await allocateHrDocumentNumber(
        tx,
        componentType === "DEDUCTION" ? "hr_deduction" : "hr_bonus",
        input.entry_date ?? null,
      );
    }

    if (adjustmentNumber) {
      await tx.query("SAVEPOINT hr_adjustment_insert");
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO public.hr_payroll_adjustments
             (employee_id, component_id, run_id, amount, reason, created_by, created_at, adjustment_number)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, ${createdAtSql}, $8)
           RETURNING id`,
          [...params, adjustmentNumber],
        );
        await tx.query("RELEASE SAVEPOINT hr_adjustment_insert");
        return { id: rows[0].id, adjustmentNumber };
      } catch (error) {
        await tx.query("ROLLBACK TO SAVEPOINT hr_adjustment_insert");
        // العمود غير موجود بعد (الترحيل لم يُطبّق) → حفظ بلا رقم؛ أي خطأ آخر يُرفع.
        if ((error as { code?: string })?.code !== "42703") throw error;
      }
    }

    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_payroll_adjustments
         (employee_id, component_id, run_id, amount, reason, created_by, created_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::uuid, ${createdAtSql})
       RETURNING id`,
      params,
    );
    return { id: rows[0].id, adjustmentNumber: null };
  }

  async deleteAdjustment(tx: PoolClient, id: string): Promise<void> {
    await tx.query(
      "DELETE FROM public.hr_payroll_adjustments WHERE id = $1::uuid AND status = 'PENDING'",
      [id],
    );
  }

  async listAdjustments(tx: PoolClient): Promise<
    Array<{
      id: string;
      employee_id: string;
      employee_name: string;
      component_id: string;
      component_name: string;
      component_type: string;
      amount: number;
      reason: string;
      status: string;
      created_at: string;
      adjustment_number: string | null;
    }>
  > {
    const { rows } = await tx.query(
      `SELECT a.id, to_jsonb(a) ->> 'adjustment_number' AS adjustment_number, a.employee_id, e.full_name_ar AS employee_name, a.component_id,
              c.name_ar AS component_name, c.type::text AS component_type,
              a.amount, a.reason, a.status, a.created_at
         FROM public.hr_payroll_adjustments a
         JOIN public.hr_employees e ON e.id = a.employee_id
         JOIN public.hr_salary_components c ON c.id = a.component_id
        ORDER BY a.status, a.created_at DESC`,
    );
    return rows.map((r) => ({ ...r, amount: num(r.amount) ?? 0 }));
  }

  /** عدد أيام الفترة وأيام العمل (بعد استبعاد عطلات الأسبوع). */
  async workingDays(
    tx: PoolClient,
    start: string,
    end: string,
    weekend: string[],
  ): Promise<number> {
    const { rows } = await tx.query<{ working: string }>(
      `SELECT count(*)::text AS working
         FROM generate_series($1::date, $2::date, interval '1 day') AS d(day)
        WHERE lower(to_char(d.day, 'FMDay')) <> ALL($3::text[])`,
      [start, end, weekend.length > 0 ? weekend : ["friday"]],
    );
    return Number(rows[0]?.working ?? 0);
  }

  async totalDays(tx: PoolClient, start: string, end: string): Promise<number> {
    const { rows } = await tx.query<{ total: string }>(
      `SELECT (($2::date - $1::date) + 1)::text AS total`,
      [start, end],
    );
    return Number(rows[0]?.total ?? 0);
  }
}
