import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export interface TerminationRow {
  id: string;
  termination_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  termination_type: string;
  last_working_day: string;
  notice_days: number;
  reason: string | null;
  unpaid_salary: number;
  leave_encashment: number;
  eos_benefit: number;
  loan_settlement: number;
  other_amount: number;
  total_settlement: number;
  final_run_id: string | null;
  settlement_entry_id: string | null;
  status: string;
  approved_at: string | null;
  settled_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface LeaveBalanceForTermination {
  leave_type_id: string;
  leave_type_name: string;
  is_paid: boolean;
  balance_days: number;
}

@Injectable()
export class TerminationsRepository {
  async list(
    tx: PoolClient,
    filters: { status?: string; employeeId?: string; limit: number },
  ): Promise<TerminationRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.status) {
      values.push(filters.status);
      where.push(`t.status = $${values.length}::public.hr_termination_status`);
    }
    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`t.employee_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT t.id, t.termination_number, t.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              t.termination_type::text AS termination_type, t.last_working_day::text, t.notice_days,
              t.reason, t.unpaid_salary::text, t.leave_encashment::text, t.eos_benefit::text,
              t.loan_settlement::text, t.other_amount::text, t.total_settlement::text,
              t.final_run_id, t.settlement_entry_id, t.status::text AS status,
              t.approved_at::text, t.settled_at::text, t.notes, t.created_at::text
         FROM public.hr_terminations t
         JOIN public.hr_employees e ON e.id = t.employee_id
        WHERE ${where.join(" AND ")}
        ORDER BY t.created_at DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => this.mapRow(r));
  }

  async get(tx: PoolClient, id: string): Promise<TerminationRow> {
    const { rows } = await tx.query(
      `SELECT t.id, t.termination_number, t.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              t.termination_type::text AS termination_type, t.last_working_day::text, t.notice_days,
              t.reason, t.unpaid_salary::text, t.leave_encashment::text, t.eos_benefit::text,
              t.loan_settlement::text, t.other_amount::text, t.total_settlement::text,
              t.final_run_id, t.settlement_entry_id, t.status::text AS status,
              t.approved_at::text, t.settled_at::text, t.notes, t.created_at::text
         FROM public.hr_terminations t
         JOIN public.hr_employees e ON e.id = t.employee_id
        WHERE t.id = $1::uuid
        FOR UPDATE OF t`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("hr_termination", id);
    return this.mapRow(rows[0]);
  }

  private mapRow(r: Record<string, unknown>): TerminationRow {
    return {
      ...(r as unknown as TerminationRow),
      notice_days: num(r.notice_days),
      unpaid_salary: num(r.unpaid_salary),
      leave_encashment: num(r.leave_encashment),
      eos_benefit: num(r.eos_benefit),
      loan_settlement: num(r.loan_settlement),
      other_amount: num(r.other_amount),
      total_settlement: num(r.total_settlement),
    };
  }

  async nextNumber(tx: PoolClient): Promise<string> {
    const year = new Date().getFullYear();
    const { rows } = await tx.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.hr_terminations WHERE termination_number LIKE $1`,
      [`TRM-${year}-%`],
    );
    return `TRM-${year}-${String(Number(rows[0]?.count ?? 0) + 1).padStart(4, "0")}`;
  }

  async employeeForTermination(tx: PoolClient, employeeId: string) {
    const { rows } = await tx.query<{
      id: string;
      employee_code: string | null;
      full_name_ar: string;
      hire_date: string;
      status: string;
      is_staff: boolean;
    }>(
      `SELECT id, employee_code, full_name_ar, hire_date::text, status::text AS status
         FROM public.hr_employees WHERE id = $1::uuid FOR UPDATE`,
      [employeeId],
    );
    if (!rows[0]) throw new NotFoundError("hr_employee", employeeId);
    return rows[0];
  }

  async activeContractBasic(tx: PoolClient, employeeId: string): Promise<number> {
    const { rows } = await tx.query<{ basic_salary: string }>(
      `SELECT basic_salary::text
         FROM public.hr_employee_contracts
        WHERE employee_id = $1::uuid AND status = 'ACTIVE'
        ORDER BY start_date DESC LIMIT 1`,
      [employeeId],
    );
    return num(rows[0]?.basic_salary);
  }

  async leaveBalanceDays(tx: PoolClient, employeeId: string, year: number): Promise<number> {
    const { rows } = await tx.query<{ balance: string }>(
      `SELECT COALESCE(SUM(
                COALESCE(b.entitled_days, 0) + COALESCE(b.carried_forward, 0)
                + COALESCE((SELECT SUM(l.days) FROM public.hr_leave_ledger l
                             WHERE l.employee_id = $1::uuid AND l.leave_type_id = b.leave_type_id AND l.year = $2), 0)
              ), 0)::text AS balance
         FROM public.hr_leave_balances b
         JOIN public.hr_leave_types t ON t.id = b.leave_type_id
        WHERE b.employee_id = $1::uuid AND b.year = $2 AND t.is_paid = true`,
      [employeeId, year],
    );
    return num(rows[0]?.balance);
  }

  async loanOutstanding(tx: PoolClient, employeeId: string): Promise<number> {
    const { rows } = await tx.query<{ outstanding: string }>(
      `SELECT COALESCE(SUM(outstanding), 0)::text AS outstanding
         FROM public.hr_loans WHERE employee_id = $1::uuid AND status = 'ACTIVE'`,
      [employeeId],
    );
    return num(rows[0]?.outstanding);
  }

  async insert(
    tx: PoolClient,
    userId: string,
    input: {
      termination_number: string;
      employee_id: string;
      termination_type: string;
      last_working_day: string;
      reason: string | null;
      unpaid_salary: number;
      leave_encashment: number;
      eos_benefit: number;
      loan_settlement: number;
      other_amount: number;
      total_settlement: number;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_terminations
         (termination_number, employee_id, termination_type, last_working_day, reason,
          unpaid_salary, leave_encashment, eos_benefit, loan_settlement, other_amount,
          total_settlement, notes, created_by)
       VALUES ($1, $2::uuid, $3::public.hr_termination_type, $4::date, $5,
               $6, $7, $8, $9, $10, $11, $12, $13::uuid)
       RETURNING id`,
      [
        input.termination_number,
        input.employee_id,
        input.termination_type,
        input.last_working_day,
        input.reason,
        input.unpaid_salary,
        input.leave_encashment,
        input.eos_benefit,
        input.loan_settlement,
        input.other_amount,
        input.total_settlement,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async setStatus(
    tx: PoolClient,
    id: string,
    status: "APPROVED" | "SETTLED" | "CANCELLED",
    userId: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.hr_terminations
          SET status = $2::public.hr_termination_status,
              approved_by = CASE WHEN $2 = 'APPROVED' THEN $3::uuid ELSE approved_by END,
              approved_at = CASE WHEN $2 = 'APPROVED' THEN now() ELSE approved_at END,
              settled_at = CASE WHEN $2 = 'SETTLED' THEN now() ELSE settled_at END,
              updated_at = now()
        WHERE id = $1::uuid`,
      [id, status, userId],
    );
  }

  /** وسم الموظف مُنهى وتعيين تاريخ الإنهاء. */
  async terminateEmployee(
    tx: PoolClient,
    employeeId: string,
    lastWorkingDay: string,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.hr_employees
          SET status = 'TERMINATED', termination_date = $2::date, updated_at = now()
        WHERE id = $1::uuid`,
      [employeeId, lastWorkingDay],
    );
  }

  async setSettlementEntry(tx: PoolClient, id: string, entryId: string): Promise<void> {
    await tx.query(
      `UPDATE public.hr_terminations SET settlement_entry_id = $2::uuid WHERE id = $1::uuid`,
      [id, entryId],
    );
  }
}
