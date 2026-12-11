import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export interface PayrollRegisterRow {
  run_id: string;
  run_number: string | null;
  period_code: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  cost_center_id: string | null;
  basic_salary: number;
  earnings: number;
  deductions: number;
  net_pay: number;
  loans_recovered: number;
  tax_amount: number;
  social_employee: number;
  social_employer: number;
}

export interface PayrollSummaryRow {
  department_name: string | null;
  cost_center_id: string | null;
  cost_center_name: string | null;
  employees: number;
  earnings: number;
  employer_contributions: number;
  net: number;
}

export interface BankTransferRow {
  employee_code: string | null;
  employee_name: string;
  bank_name: string | null;
  bank_account: string | null;
  iban: string | null;
  net_pay: number;
}

export interface AttendanceSummaryRow {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  department_name: string | null;
  present_days: number;
  absent_days: number;
  late_minutes: number;
  overtime_minutes: number;
  leave_days: number;
}

export interface LeaveReportRow {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  leave_type_name: string;
  entitled_days: number;
  used_days: number;
  balance_days: number;
}

export interface LoanAgingRow {
  loan_id: string;
  loan_number: string | null;
  employee_name: string;
  kind: string;
  principal: number;
  outstanding: number;
  recovered: number;
  status: string;
  open_installments: number;
}

export interface HeadcountRow {
  department_name: string | null;
  active_count: number;
  terminated_count: number;
}

export interface StatutoryRow {
  si_employee: number;
  si_employer: number;
  income_tax: number;
  other_deduction: number;
}

export interface EosLiabilityRow {
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  hire_date: string;
  basic_salary: number;
  service_years: number;
  eos_estimate: number;
}

export interface ReconciliationRow {
  run_number: string | null;
  period_code: string | null;
  run_total_net: number;
  ledger_debit: number;
  ledger_credit: number;
  difference: number;
  entry_number: string | null;
  entry_status: string | null;
}

@Injectable()
export class HrReportsRepository {
  async payrollRegister(
    tx: PoolClient,
    filters: { runId?: string; departmentId?: string; costCenterId?: string; limit: number },
  ): Promise<PayrollRegisterRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.runId) {
      values.push(filters.runId);
      where.push(`l.run_id = $${values.length}::uuid`);
    }
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`l.department_id = $${values.length}::uuid`);
    }
    if (filters.costCenterId) {
      values.push(filters.costCenterId);
      where.push(`l.cost_center_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT l.run_id, r.run_number, p.code AS period_code, l.employee_id, l.employee_code,
              l.employee_name, l.department_name, l.cost_center_id,
              l.basic_salary::text, l.earnings::text, l.deductions::text, l.net_pay::text,
              l.loans_recovered::text, l.tax_amount::text, l.social_employee::text, l.social_employer::text
         FROM public.hr_payroll_lines l
         JOIN public.hr_payroll_runs r ON r.id = l.run_id
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE ${where.join(" AND ")}
        ORDER BY p.code DESC, l.employee_name
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...(r as unknown as PayrollRegisterRow),
      basic_salary: num(r.basic_salary),
      earnings: num(r.earnings),
      deductions: num(r.deductions),
      net_pay: num(r.net_pay),
      loans_recovered: num(r.loans_recovered),
      tax_amount: num(r.tax_amount),
      social_employee: num(r.social_employee),
      social_employer: num(r.social_employer),
    }));
  }

  async payrollSummary(tx: PoolClient, filters: { runId: string }): Promise<PayrollSummaryRow[]> {
    const { rows } = await tx.query(
      `SELECT l.department_name, l.cost_center_id, c.name_ar AS cost_center_name,
              COUNT(*)::int AS employees,
              COALESCE(SUM(l.earnings), 0)::text AS earnings,
              COALESCE(SUM(l.employer_contributions), 0)::text AS employer_contributions,
              COALESCE(SUM(l.net_pay), 0)::text AS net
         FROM public.hr_payroll_lines l
         LEFT JOIN public.expense_cost_centers c ON c.id = l.cost_center_id
        WHERE l.run_id = $1::uuid
        GROUP BY l.department_name, l.cost_center_id, c.name_ar
        ORDER BY earnings DESC`,
      [filters.runId],
    );
    return rows.map((r) => ({
      ...(r as unknown as PayrollSummaryRow),
      employees: num(r.employees),
      earnings: num(r.earnings),
      employer_contributions: num(r.employer_contributions),
      net: num(r.net),
    }));
  }

  async bankTransfer(tx: PoolClient, runId: string): Promise<BankTransferRow[]> {
    const { rows } = await tx.query(
      `SELECT l.employee_code, l.employee_name, e.bank_name, e.bank_account, e.iban,
              l.net_pay::text
         FROM public.hr_payroll_lines l
         JOIN public.hr_employees e ON e.id = l.employee_id
        WHERE l.run_id = $1::uuid AND l.net_pay > 0
        ORDER BY l.employee_name`,
      [runId],
    );
    return rows.map((r) => ({ ...(r as unknown as BankTransferRow), net_pay: num(r.net_pay) }));
  }

  async attendanceSummary(
    tx: PoolClient,
    filters: { from: string; to: string; departmentId?: string; limit: number },
  ): Promise<AttendanceSummaryRow[]> {
    const values: unknown[] = [filters.from, filters.to];
    const where: string[] = ["a.work_date BETWEEN $1::date AND $2::date"];
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT e.id AS employee_id, e.employee_code, e.full_name_ar AS employee_name,
              d.name_ar AS department_name,
              COUNT(*) FILTER (WHERE a.status IN ('PRESENT','LATE','REMOTE','HOLIDAY')) AS present_days,
              COUNT(*) FILTER (WHERE a.status = 'ABSENT') AS absent_days,
              COALESCE(SUM(a.late_minutes), 0) AS late_minutes,
              COALESCE(SUM(a.overtime_minutes), 0) AS overtime_minutes,
              COUNT(*) FILTER (WHERE a.status = 'LEAVE') AS leave_days
         FROM public.hr_attendance_days a
         JOIN public.hr_employees e ON e.id = a.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
        WHERE ${where.join(" AND ")}
        GROUP BY e.id, e.employee_code, e.full_name_ar, d.name_ar
        ORDER BY e.full_name_ar
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...(r as unknown as AttendanceSummaryRow),
      present_days: num(r.present_days),
      absent_days: num(r.absent_days),
      late_minutes: num(r.late_minutes),
      overtime_minutes: num(r.overtime_minutes),
      leave_days: num(r.leave_days),
    }));
  }

  async leaveReport(
    tx: PoolClient,
    filters: { year: number; departmentId?: string; limit: number },
  ): Promise<LeaveReportRow[]> {
    const values: unknown[] = [filters.year];
    const where: string[] = ["b.year = $1::int"];
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT e.id AS employee_id, e.employee_code, e.full_name_ar AS employee_name,
              t.name_ar AS leave_type_name, b.entitled_days::text,
              COALESCE((SELECT -SUM(l.days) FROM public.hr_leave_ledger l
                         WHERE l.employee_id = e.id AND l.leave_type_id = b.leave_type_id AND l.year = b.year), 0)::text AS used_days,
              (b.entitled_days + b.carried_forward
                + COALESCE((SELECT SUM(l.days) FROM public.hr_leave_ledger l
                             WHERE l.employee_id = e.id AND l.leave_type_id = b.leave_type_id AND l.year = b.year), 0))::text AS balance_days
         FROM public.hr_leave_balances b
         JOIN public.hr_employees e ON e.id = b.employee_id
         JOIN public.hr_leave_types t ON t.id = b.leave_type_id
        WHERE ${where.join(" AND ")}
        ORDER BY e.full_name_ar, t.sort_order
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...(r as unknown as LeaveReportRow),
      entitled_days: num(r.entitled_days),
      used_days: num(r.used_days),
      balance_days: num(r.balance_days),
    }));
  }

  async loanAging(tx: PoolClient, limit: number): Promise<LoanAgingRow[]> {
    const { rows } = await tx.query(
      `SELECT l.id AS loan_id, l.loan_number, e.full_name_ar AS employee_name,
              l.kind::text AS kind, l.principal::text, l.outstanding::text,
              COALESCE((SELECT SUM(i.recovered_amount) FROM public.hr_loan_installments i WHERE i.loan_id = l.id), 0)::text AS recovered,
              l.status::text AS status,
              (SELECT count(*) FROM public.hr_loan_installments i WHERE i.loan_id = l.id AND i.recovered_at IS NULL)::int AS open_installments
         FROM public.hr_loans l
         JOIN public.hr_employees e ON e.id = l.employee_id
        WHERE l.status IN ('ACTIVE', 'SETTLED')
        ORDER BY l.outstanding DESC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({
      ...(r as unknown as LoanAgingRow),
      principal: num(r.principal),
      outstanding: num(r.outstanding),
      recovered: num(r.recovered),
      open_installments: num(r.open_installments),
    }));
  }

  async headcount(tx: PoolClient): Promise<HeadcountRow[]> {
    const { rows } = await tx.query(
      `SELECT d.name_ar AS department_name,
              COUNT(*) FILTER (WHERE e.status = 'ACTIVE')::int AS active_count,
              COUNT(*) FILTER (WHERE e.status = 'TERMINATED')::int AS terminated_count
         FROM public.hr_employees e
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
        GROUP BY d.name_ar
        ORDER BY active_count DESC`,
    );
    return rows as HeadcountRow[];
  }

  async statutory(tx: PoolClient, runId: string): Promise<StatutoryRow> {
    const { rows } = await tx.query(
      `SELECT COALESCE(SUM(social_employee), 0)::text AS si_employee,
              COALESCE(SUM(social_employer), 0)::text AS si_employer,
              COALESCE(SUM(tax_amount), 0)::text AS income_tax,
              COALESCE(SUM(deductions - social_employee - tax_amount - loans_recovered), 0)::text AS other_deduction
         FROM public.hr_payroll_lines
        WHERE run_id = $1::uuid`,
      [runId],
    );
    const r = rows[0] ?? {};
    return {
      si_employee: num(r.si_employee),
      si_employer: num(r.si_employer),
      income_tax: num(r.income_tax),
      other_deduction: num(r.other_deduction),
    };
  }

  async eosLiability(tx: PoolClient): Promise<EosLiabilityRow[]> {
    const { rows } = await tx.query(
      `SELECT e.id AS employee_id, e.employee_code, e.full_name_ar AS employee_name,
              e.hire_date::text,
              COALESCE((SELECT c.basic_salary FROM public.hr_employee_contracts c
                         WHERE c.employee_id = e.id AND c.status = 'ACTIVE'
                         ORDER BY c.start_date DESC LIMIT 1), 0)::text AS basic_salary,
              (EXTRACT(EPOCH FROM (now() - e.hire_date)) / (365.25 * 24 * 3600))::text AS service_years
         FROM public.hr_employees e
        WHERE e.status = 'ACTIVE'
        ORDER BY e.hire_date`,
    );
    return rows.map((r) => {
      const basic = num(r.basic_salary);
      const years = num(r.service_years);
      return {
        ...(r as unknown as EosLiabilityRow),
        basic_salary: basic,
        service_years: years,
        eos_estimate: Math.round(((basic / 12) * 0.5 * years + Number.EPSILON) * 100) / 100,
      };
    });
  }

  /** R-08/R-23: مطابقة قيد الرواتب مع دفتر الأستاذ. */
  async reconciliation(tx: PoolClient, limit: number): Promise<ReconciliationRow[]> {
    const { rows } = await tx.query(
      `SELECT r.run_number, p.code AS period_code, r.total_net::text AS run_total_net,
              COALESCE(jl.debit, 0)::text AS ledger_debit,
              COALESCE(jl.credit, 0)::text AS ledger_credit,
              (r.total_net - COALESCE(jl.net_credit, 0))::text AS difference,
              je.entry_number, je.status::text AS entry_status
         FROM public.hr_payroll_runs r
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
         LEFT JOIN public.journal_entries je ON je.id = r.journal_entry_id
         LEFT JOIN (
           SELECT e.source_id, SUM(l.debit) AS debit, SUM(l.credit) AS credit,
                  SUM(l.credit) FILTER (WHERE a.code = '2222') AS net_credit
             FROM public.journal_entries e
             JOIN public.journal_lines l ON l.entry_id = e.id
             JOIN public.accounts a ON a.id = l.account_id
            WHERE e.source_type = 'hr_payroll_run'
            GROUP BY e.source_id
         ) jl ON jl.source_id = r.id
        WHERE r.status IN ('POSTED','PAID','CLOSED','REVERSED')
        ORDER BY p.code DESC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({
      ...(r as unknown as ReconciliationRow),
      run_total_net: num(r.run_total_net),
      ledger_debit: num(r.ledger_debit),
      ledger_credit: num(r.ledger_credit),
      difference: num(r.difference),
    }));
  }

  /* ============ R-05 / R-10 / R-11 / R-15 / R-17 / R-19 / R-20 / R-21 / R-22 ============ */

  /** R-05: اتجاه كلفة الرواتب (12 تشغيلة/فترة) + المعدل الشهري. */
  async payrollCostTrend(
    tx: PoolClient,
    months: number,
  ): Promise<
    Array<{
      period_code: string;
      run_number: string | null;
      status: string;
      employee_count: number;
      total_earnings: number;
      total_employer_contributions: number;
      total_net: number;
      change_pct: number | null;
    }>
  > {
    const { rows } = await tx.query(
      `SELECT period_code, run_number, status, employee_count, total_earnings,
              total_employer_contributions, total_net, change_pct
         FROM (
           SELECT p.code AS period_code, r.run_number, r.status::text AS status,
                  r.employee_count::int AS employee_count,
                  r.total_earnings::text AS total_earnings,
                  r.total_employer_contributions::text AS total_employer_contributions,
                  r.total_net::text AS total_net,
                  round(
                    (r.total_net - prev.total_net) / NULLIF(prev.total_net, 0) * 100, 2
                  )::text AS change_pct
             FROM public.hr_payroll_runs r
             JOIN public.hr_payroll_periods p ON p.id = r.period_id
             LEFT JOIN LATERAL (
               SELECT r2.total_net
                 FROM public.hr_payroll_runs r2
                 JOIN public.hr_payroll_periods p2 ON p2.id = r2.period_id
                WHERE p2.start_date < p.start_date
                  AND r2.status IN ('CALCULATED','REVIEWED','APPROVED','POSTED','PAID','CLOSED')
                ORDER BY p2.start_date DESC
                LIMIT 1
             ) prev ON true
            WHERE r.status IN ('CALCULATED','REVIEWED','APPROVED','POSTED','PAID','CLOSED')
            ORDER BY p.start_date DESC
            LIMIT $1
         ) t`,
      [months],
    );
    return rows.map((r) => ({
      period_code: String(r.period_code),
      run_number: (r.run_number as string | null) ?? null,
      status: String(r.status),
      employee_count: num(r.employee_count),
      total_earnings: num(r.total_earnings),
      total_employer_contributions: num(r.total_employer_contributions),
      total_net: num(r.total_net),
      change_pct: r.change_pct == null ? null : num(r.change_pct),
    }));
  }

  /** R-10: تفصيل التأخير والغياب لكل يوم. */
  async latenessDetail(
    tx: PoolClient,
    filters: { from: string; to: string; departmentId?: string; limit: number },
  ) {
    const values: unknown[] = [filters.from, filters.to];
    const where: string[] = [
      "a.work_date BETWEEN $1::date AND $2::date",
      "a.status IN ('LATE','ABSENT','HALF_DAY')",
    ];
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);
    const { rows } = await tx.query(
      `SELECT a.work_date::text, e.employee_code, e.full_name_ar AS employee_name,
              d.name_ar AS department_name, a.status::text AS status,
              a.late_minutes, a.early_minutes, a.worked_minutes, a.notes
         FROM public.hr_attendance_days a
         JOIN public.hr_employees e ON e.id = a.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
        WHERE ${where.join(" AND ")}
        ORDER BY a.work_date DESC, e.full_name_ar
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...r,
      late_minutes: num(r.late_minutes),
      early_minutes: num(r.early_minutes),
      worked_minutes: num(r.worked_minutes),
    }));
  }

  /** R-11: تقرير الوقت الإضافي المعتمد بكلفته التقديرية. */
  async overtimeReport(
    tx: PoolClient,
    filters: { from: string; to: string; departmentId?: string; limit: number },
  ) {
    const values: unknown[] = [filters.from, filters.to];
    const where: string[] = ["o.work_date BETWEEN $1::date AND $2::date", "o.status = 'APPROVED'"];
    if (filters.departmentId) {
      values.push(filters.departmentId);
      where.push(`e.department_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);
    const { rows } = await tx.query(
      `SELECT o.work_date::text, o.employee_id, e.employee_code,
              e.full_name_ar AS employee_name, d.name_ar AS department_name,
              o.minutes, o.multiplier::text,
              COALESCE(c.basic_salary, 0)::text AS basic_salary,
              (CASE WHEN COALESCE(c.basic_salary, 0) > 0
                    THEN round((c.basic_salary / 30 / 8) * (o.minutes / 60.0) * o.multiplier, 2)
                    ELSE 0 END)::text AS estimated_cost,
              o.reason
         FROM public.hr_overtime_requests o
         JOIN public.hr_employees e ON e.id = o.employee_id
         LEFT JOIN public.hr_departments d ON d.id = e.department_id
         LEFT JOIN LATERAL (
           SELECT cc.basic_salary FROM public.hr_employee_contracts cc
            WHERE cc.employee_id = e.id AND cc.status = 'ACTIVE'
            ORDER BY cc.start_date DESC LIMIT 1
         ) c ON true
        WHERE ${where.join(" AND ")}
        ORDER BY o.work_date DESC, e.full_name_ar
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...r,
      minutes: num(r.minutes),
      multiplier: num(r.multiplier),
      basic_salary: num(r.basic_salary),
      estimated_cost: num(r.estimated_cost),
    }));
  }

  /** R-15: سجل السلف (منفصلة عن القروض). */
  async advanceRegister(tx: PoolClient, limit: number) {
    const { rows } = await tx.query(
      `SELECT l.loan_number, l.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              l.principal::text, l.outstanding::text, l.installment_amount::text,
              l.status::text, l.created_at::text
         FROM public.hr_loans l
         JOIN public.hr_employees e ON e.id = l.employee_id
        WHERE l.kind = 'ADVANCE'
        ORDER BY l.created_at DESC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({
      ...r,
      principal: num(r.principal),
      outstanding: num(r.outstanding),
      installment_amount: num(r.installment_amount),
    }));
  }

  /** R-17: الدوران — التعيينات والمغادرات لكل شهر خلال السنة. */
  async turnoverReport(tx: PoolClient, year: number) {
    const { rows } = await tx.query(
      `WITH months AS (
         SELECT generate_series(make_date($1::int, 1, 1), make_date($1::int, 12, 1), '1 month')::date AS m
       )
       SELECT to_char(m, 'YYYY-MM') AS month_key,
              (SELECT count(*) FROM public.hr_employees e
                WHERE e.hire_date >= m AND e.hire_date < (m + interval '1 month'))::int AS hires,
              (SELECT count(*) FROM public.hr_employees e
                WHERE e.termination_date >= m AND e.termination_date < (m + interval '1 month'))::int AS exits,
              (SELECT count(*) FROM public.hr_employees e
                WHERE e.hire_date < (m + interval '1 month')
                  AND (e.termination_date IS NULL OR e.termination_date >= (m + interval '1 month')))::int AS headcount_end
         FROM months
        ORDER BY m`,
      [year],
    );
    return rows.map((r) => ({
      month_key: String(r.month_key),
      hires: num(r.hires),
      exits: num(r.exits),
      headcount_end: num(r.headcount_end),
      turnover_pct:
        num(r.headcount_end) > 0
          ? Math.round((num(r.exits) / num(r.headcount_end)) * 10000) / 100
          : 0,
    }));
  }

  /** R-19: بيان تكلفة الموظف السنوي (رواتب + مساهمات + استقطاعات). */
  async employeeCostStatement(tx: PoolClient, filters: { employeeId: string; year: number }) {
    const { rows } = await tx.query(
      `SELECT p.code AS period_code, l.earnings::text, l.deductions::text,
              l.employer_contributions::text, l.net_pay::text,
              l.social_employee::text, l.social_employer::text, l.tax_amount::text,
              l.loans_recovered::text
         FROM public.hr_payroll_lines l
         JOIN public.hr_payroll_runs r ON r.id = l.run_id
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
        WHERE l.employee_id = $1::uuid
          AND r.status IN ('POSTED','PAID','CLOSED')
          AND EXTRACT(YEAR FROM p.start_date) = $2::int
        ORDER BY p.start_date`,
      [filters.employeeId, filters.year],
    );
    const totals = {
      earnings: 0,
      deductions: 0,
      employer_contributions: 0,
      net_pay: 0,
      social_employee: 0,
      social_employer: 0,
      tax_amount: 0,
      loans_recovered: 0,
    };
    const data = rows.map((r) => {
      const row = {
        period_code: String(r.period_code),
        earnings: num(r.earnings),
        deductions: num(r.deductions),
        employer_contributions: num(r.employer_contributions),
        net_pay: num(r.net_pay),
        social_employee: num(r.social_employee),
        social_employer: num(r.social_employer),
        tax_amount: num(r.tax_amount),
        loans_recovered: num(r.loans_recovered),
      };
      for (const key of Object.keys(totals) as Array<keyof typeof totals>) {
        totals[key] += row[key];
      }
      return row;
    });
    return { rows: data, totals };
  }

  /** R-20: عقود تنتهي خلال نافذة أيام. */
  async expiringContracts(tx: PoolClient, windowDays: number) {
    const { rows } = await tx.query(
      `SELECT c.id, e.employee_code, e.full_name_ar AS employee_name,
              c.contract_number, c.contract_type::text, c.end_date::text,
              (c.end_date - CURRENT_DATE)::int AS days_to_expiry, c.basic_salary::text
         FROM public.hr_employee_contracts c
         JOIN public.hr_employees e ON e.id = c.employee_id
        WHERE c.status = 'ACTIVE'
          AND c.end_date IS NOT NULL
          AND c.end_date BETWEEN CURRENT_DATE AND (CURRENT_DATE + $1::int)
        ORDER BY c.end_date, e.full_name_ar`,
      [windowDays],
    );
    return rows.map((r) => ({
      ...r,
      basic_salary: num(r.basic_salary),
      days_to_expiry: num(r.days_to_expiry),
    }));
  }

  /** R-21: مستندات منتهية أو تنتهي خلال نافذة أيام. */
  async expiringDocuments(tx: PoolClient, windowDays: number) {
    const { rows } = await tx.query(
      `SELECT d.id, e.employee_code, e.full_name_ar AS employee_name,
              t.name_ar AS document_type_name, d.document_number,
              d.issued_date::text, d.expiry_date::text,
              (d.expiry_date - CURRENT_DATE)::int AS days_to_expiry
         FROM public.hr_employee_documents d
         JOIN public.hr_employees e ON e.id = d.employee_id
         JOIN public.hr_document_types t ON t.id = d.document_type_id
        WHERE d.expiry_date IS NOT NULL
          AND d.expiry_date <= (CURRENT_DATE + $1::int)
        ORDER BY d.expiry_date, e.full_name_ar`,
      [windowDays],
    );
    return rows.map((r) => ({ ...r, days_to_expiry: num(r.days_to_expiry) }));
  }

  /** R-22: سجل العهد حسب الموظف/الحالة. */
  async assetCustodyReport(tx: PoolClient, filters: { status?: string; limit: number }) {
    const values: unknown[] = [];
    const where: string[] = ["1=1"];
    if (filters.status) {
      values.push(filters.status);
      where.push(`a.status::text = $${values.length}`);
    }
    values.push(filters.limit);
    const { rows } = await tx.query(
      `SELECT a.id, e.employee_code, e.full_name_ar AS employee_name,
              a.asset_name, a.asset_code, a.assigned_date::text, a.returned_date::text,
              a.status::text, a.value::text, a.notes
         FROM public.hr_employee_assets a
         JOIN public.hr_employees e ON e.id = a.employee_id
        WHERE ${where.join(" AND ")}
        ORDER BY (a.returned_date IS NULL) DESC, a.assigned_date DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({ ...r, value: r.value == null ? null : num(r.value) }));
  }

  /* ============ R-23: تداخل المصروفات مع تشغيلات الرواتب المُرحّلة ============ */

  /**
   * يكشف مصروفات (رواتب/أجور) مرتبطة بموظف سُجّلت لنفس الفترة التي رُحّلت فيها
   * تشغيلة رواتب — احتمال ازدواج كلفة. الفلترة على payee_type = EMPLOYEE
   * وعلى مصروفات غير ملغاة. الإجماليات تحسب للتداخل فقط.
   */
  async expensePayrollOverlap(tx: PoolClient, limit: number) {
    const { rows } = await tx.query(
      `SELECT e.id, e.expense_date::text, e.total_amount::text, e.status::text,
              e.employee_id, ee.full_name_ar AS employee_name, ee.employee_code,
              e.description,
              r.id AS run_id, r.run_number, p.code AS period_code
         FROM public.expense_entries e
         JOIN public.hr_payroll_runs r
           ON r.status IN ('POSTED','PAID','CLOSED')
          AND e.expense_date BETWEEN (SELECT start_date FROM public.hr_payroll_periods WHERE id = r.period_id)
                                 AND (SELECT end_date   FROM public.hr_payroll_periods WHERE id = r.period_id)
         JOIN public.hr_payroll_periods p ON p.id = r.period_id
         LEFT JOIN public.hr_employees ee ON ee.id = e.employee_id
        WHERE e.payee_type = 'EMPLOYEE'
          AND e.status NOT IN ('DRAFT','REJECTED','CANCELLED','REVERSED')
        ORDER BY e.expense_date DESC, r.run_number
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ ...r, total_amount: num(r.total_amount) }));
  }

  /* --------------------------------- لوحة ---------------------------------- */

  async dashboard(tx: PoolClient, today: string) {
    const { rows } = await tx.query(
      `SELECT
         (SELECT count(*) FROM public.hr_employees WHERE status = 'ACTIVE')::int AS active_employees,
         (SELECT count(*) FROM public.hr_employees WHERE status = 'TERMINATED')::int AS terminated_employees,
         (SELECT count(*) FROM public.hr_employees
            WHERE status = 'ACTIVE' AND hire_date > (date_trunc('month', $1::date)))::int AS new_this_month,
         (SELECT COALESCE(SUM(total_net), 0) FROM public.hr_payroll_runs
            WHERE status IN ('POSTED','PAID','CLOSED')
              AND posted_at >= date_trunc('month', $1::date))::text AS payroll_cost_month,
         (SELECT count(*) FROM public.hr_attendance_days
            WHERE work_date = $1::date AND status IN ('PRESENT','LATE','REMOTE','HOLIDAY'))::int AS present_today,
         (SELECT count(*) FROM public.hr_attendance_days
            WHERE work_date = $1::date AND status = 'ABSENT')::int AS absent_today,
         (SELECT count(*) FROM public.hr_attendance_days
            WHERE work_date = $1::date AND status = 'LEAVE')::int AS leave_today,
         (SELECT count(*) FROM public.hr_leave_requests WHERE status = 'SUBMITTED')::int AS pending_leaves,
         (SELECT count(*) FROM public.hr_overtime_requests WHERE status = 'SUBMITTED')::int AS pending_overtime,
         (SELECT count(*) FROM public.hr_payroll_runs WHERE status IN ('CALCULATED','REVIEWED','APPROVED'))::int AS pending_runs,
         (SELECT COALESCE(SUM(outstanding), 0) FROM public.hr_loans WHERE status = 'ACTIVE')::text AS loans_outstanding,
         (SELECT count(*) FROM public.hr_employee_documents
            WHERE expiry_date IS NOT NULL AND expiry_date BETWEEN $1::date AND ($1::date + 30))::int AS docs_expiring_30d,
         (SELECT count(*) FROM public.hr_employee_assets WHERE status = 'ASSIGNED')::int AS assets_assigned`,
      [today],
    );
    const r = rows[0] ?? {};
    return {
      activeEmployees: num(r.active_employees),
      terminatedEmployees: num(r.terminated_employees),
      newThisMonth: num(r.new_this_month),
      payrollCostMonth: num(r.payroll_cost_month),
      presentToday: num(r.present_today),
      absentToday: num(r.absent_today),
      leaveToday: num(r.leave_today),
      pendingLeaves: num(r.pending_leaves),
      pendingOvertime: num(r.pending_overtime),
      pendingRuns: num(r.pending_runs),
      loansOutstanding: num(r.loans_outstanding),
      docsExpiring30d: num(r.docs_expiring_30d),
      assetsAssigned: num(r.assets_assigned),
    };
  }
}
