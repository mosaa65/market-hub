import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";
import { buildLoanSchedule, round2 } from "../domain/loan.rules";
import { allocateHrDocumentNumber, type HrDocumentType } from "./hr-numbering";

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export interface LoanRow {
  id: string;
  loan_number: string | null;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  kind: string;
  principal: number;
  outstanding: number;
  installment_amount: number;
  installments_count: number;
  start_period_id: string | null;
  start_period_code: string | null;
  status: string;
  disbursement_entry_id: string | null;
  disbursed_at: string | null;
  recovered_to_date: number;
  reason: string | null;
  notes: string | null;
  created_at: string;
}

export interface LoanInstallmentRow {
  id: string;
  loan_id: string;
  installment_no: number;
  due_period_id: string | null;
  due_period_code: string | null;
  amount: number;
  recovered_amount: number;
  payroll_line_id: string | null;
  recovered_at: string | null;
}

@Injectable()
export class LoansRepository {
  async listLoans(
    tx: PoolClient,
    filters: { status?: string; employeeId?: string; limit: number },
  ): Promise<LoanRow[]> {
    const where: string[] = ["1=1"];
    const values: unknown[] = [];
    if (filters.status) {
      values.push(filters.status);
      where.push(`l.status = $${values.length}::public.hr_loan_status`);
    }
    if (filters.employeeId) {
      values.push(filters.employeeId);
      where.push(`l.employee_id = $${values.length}::uuid`);
    }
    values.push(filters.limit);

    const { rows } = await tx.query(
      `SELECT l.id, l.loan_number, l.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              l.kind::text AS kind, l.principal::text, l.outstanding::text,
              l.installment_amount::text, l.installments_count,
              l.start_period_id, p.code AS start_period_code, l.status::text AS status,
              l.disbursement_entry_id, l.disbursed_at::text,
              COALESCE(SUM(i.recovered_amount), 0)::text AS recovered_to_date,
              l.reason, l.notes, l.created_at::text
         FROM public.hr_loans l
         JOIN public.hr_employees e ON e.id = l.employee_id
         LEFT JOIN public.hr_payroll_periods p ON p.id = l.start_period_id
         LEFT JOIN public.hr_loan_installments i ON i.loan_id = l.id
        WHERE ${where.join(" AND ")}
        GROUP BY l.id, e.employee_code, e.full_name_ar, p.code
        ORDER BY l.created_at DESC
        LIMIT $${values.length}`,
      values,
    );
    return rows.map((r) => ({
      ...(r as unknown as LoanRow),
      principal: num(r.principal),
      outstanding: num(r.outstanding),
      installment_amount: num(r.installment_amount),
      installments_count: num(r.installments_count),
      recovered_to_date: num(r.recovered_to_date),
    }));
  }

  async getLoan(tx: PoolClient, id: string): Promise<LoanRow> {
    const { rows } = await tx.query(
      `SELECT l.id, l.loan_number, l.employee_id, e.employee_code, e.full_name_ar AS employee_name,
              l.kind::text AS kind, l.principal::text, l.outstanding::text,
              l.installment_amount::text, l.installments_count,
              l.start_period_id, p.code AS start_period_code, l.status::text AS status,
              l.disbursement_entry_id, l.disbursed_at::text,
              COALESCE((SELECT SUM(i.recovered_amount) FROM public.hr_loan_installments i WHERE i.loan_id = l.id), 0)::text AS recovered_to_date,
              l.reason, l.notes, l.created_at::text
         FROM public.hr_loans l
         JOIN public.hr_employees e ON e.id = l.employee_id
         LEFT JOIN public.hr_payroll_periods p ON p.id = l.start_period_id
        WHERE l.id = $1::uuid
        FOR UPDATE OF l`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError("hr_loan", id);
    const r = rows[0];
    return {
      ...(r as unknown as LoanRow),
      principal: num(r.principal),
      outstanding: num(r.outstanding),
      installment_amount: num(r.installment_amount),
      installments_count: num(r.installments_count),
      recovered_to_date: num(r.recovered_to_date),
    };
  }

  async listInstallments(tx: PoolClient, loanId: string): Promise<LoanInstallmentRow[]> {
    const { rows } = await tx.query(
      `SELECT i.id, i.loan_id, i.installment_no, i.due_period_id, p.code AS due_period_code,
              i.amount::text, i.recovered_amount::text, i.payroll_line_id, i.recovered_at::text
         FROM public.hr_loan_installments i
         LEFT JOIN public.hr_payroll_periods p ON p.id = i.due_period_id
        WHERE i.loan_id = $1::uuid
        ORDER BY i.installment_no`,
      [loanId],
    );
    return rows.map((r) => ({
      ...(r as unknown as LoanInstallmentRow),
      amount: num(r.amount),
      recovered_amount: num(r.recovered_amount),
    }));
  }

  /**
   * رقم سند السلفة/القرض من محرك الترقيم المركزي (ADV / SAL / LOAN + سنة-شهر + تسلسل).
   * الترقيم القديم بعدّ الصفوف يبقى احتياطاً فقط إن لم يُطبّق ترحيل الترقيم.
   */
  async nextLoanNumber(
    tx: PoolClient,
    kind: string,
    options: {
      voucherKind?: "advance" | "salary_payment" | null;
      documentDate?: string | null;
    } = {},
  ): Promise<string> {
    const documentType: HrDocumentType =
      kind === "ADVANCE"
        ? options.voucherKind === "salary_payment"
          ? "hr_salary_payment"
          : "hr_advance"
        : "hr_loan";
    const allocated = await allocateHrDocumentNumber(tx, documentType, options.documentDate);
    if (allocated) return allocated;

    const prefix = kind === "ADVANCE" ? "ADV" : "LOAN";
    const year = new Date().getFullYear();
    const { rows } = await tx.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.hr_loans
        WHERE loan_number LIKE $1`,
      [`${prefix}-${year}-%`],
    );
    const next = Number(rows[0]?.count ?? 0) + 1;
    return `${prefix}-${year}-${String(next).padStart(4, "0")}`;
  }

  async insertLoan(
    tx: PoolClient,
    userId: string,
    input: {
      loan_number: string;
      employee_id: string;
      kind: string;
      principal: number;
      outstanding: number;
      installment_amount: number;
      installments_count: number;
      start_period_id: string | null;
      reason: string | null;
      notes: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_loans
         (loan_number, employee_id, kind, principal, outstanding, installment_amount,
          installments_count, start_period_id, reason, notes, created_by)
       VALUES ($1, $2::uuid, $3::public.hr_loan_kind, $4, $5, $6, $7, $8::uuid, $9, $10, $11::uuid)
       RETURNING id`,
      [
        input.loan_number,
        input.employee_id,
        input.kind,
        input.principal,
        input.outstanding,
        input.installment_amount,
        input.installments_count,
        input.start_period_id,
        input.reason,
        input.notes,
        userId,
      ],
    );
    return rows[0].id;
  }

  async insertInstallments(
    tx: PoolClient,
    loanId: string,
    rows: Array<{ installmentNo: number; amount: number }>,
    duePeriodId: string | null,
  ): Promise<void> {
    for (const row of rows) {
      await tx.query(
        `INSERT INTO public.hr_loan_installments (loan_id, installment_no, due_period_id, amount)
         VALUES ($1::uuid, $2, $3::uuid, $4)`,
        [loanId, row.installmentNo, duePeriodId, row.amount],
      );
    }
  }

  async activateLoan(tx: PoolClient, id: string, entryId: string): Promise<void> {
    await tx.query(
      `UPDATE public.hr_loans
          SET status = 'ACTIVE', disbursement_entry_id = $2::uuid,
              disbursed_at = now(), updated_at = now()
        WHERE id = $1::uuid AND status = 'DRAFT'`,
      [id, entryId],
    );
  }

  async cancelLoan(tx: PoolClient, id: string): Promise<void> {
    await tx.query(
      `UPDATE public.hr_loans SET status = 'CANCELLED', updated_at = now()
        WHERE id = $1::uuid AND status = 'DRAFT'`,
      [id],
    );
  }

  /**
   * استرداد القسط في تشغيل: يخفض الرصيد المتبقي ويسجّل الاسترداد على أقدم
   * قسط مفتوح. يُحدّث القرض إلى SETTLED عند صفر الرصيد.
   */
  async applyRecovery(
    tx: PoolClient,
    input: {
      loanId: string;
      payrollLineId: string;
      amount: number;
    },
  ): Promise<number> {
    const remaining = round2(input.amount);
    let left = remaining;

    const { rows: open } = await tx.query<{ id: string; amount: string; recovered_amount: string }>(
      `SELECT id, amount::text, recovered_amount::text
         FROM public.hr_loan_installments
        WHERE loan_id = $1::uuid AND recovered_at IS NULL
        ORDER BY installment_no
        FOR UPDATE`,
      [input.loanId],
    );

    for (const inst of open) {
      if (left <= 0) break;
      const due = round2(num(inst.amount) - num(inst.recovered_amount));
      if (due <= 0) continue;
      const take = round2(Math.min(left, due));
      const newRecovered = round2(num(inst.recovered_amount) + take);
      const fully = newRecovered >= round2(num(inst.amount)) - 0.005;
      await tx.query(
        `UPDATE public.hr_loan_installments
            SET recovered_amount = $2,
                payroll_line_id = $3::uuid,
                recovered_at = CASE WHEN $4 THEN now() ELSE recovered_at END
          WHERE id = $1::uuid`,
        [inst.id, newRecovered, input.payrollLineId, fully],
      );
      left = round2(left - take);
    }

    const { rows } = await tx.query<{ outstanding: string }>(
      `UPDATE public.hr_loans
          SET outstanding = GREATEST(0, outstanding - $2::numeric),
              status = CASE WHEN outstanding - $2::numeric <= 0 THEN 'SETTLED'::public.hr_loan_status ELSE status END,
              updated_at = now()
        WHERE id = $1::uuid
        RETURNING outstanding::text`,
      [input.loanId, remaining],
    );
    return num(rows[0]?.outstanding);
  }

  /** الأقساط المستحقة لموظف ضمن فترة: مجموعها + رصيد القرض المفتوح. */
  async dueForEmployee(
    tx: PoolClient,
    employeeId: string,
    periodId: string | null,
  ): Promise<{ instalment: number; outstanding: number }> {
    const { rows } = await tx.query<{ instalment: string; outstanding: string }>(
      `SELECT COALESCE((
                SELECT SUM(i.amount)
                  FROM public.hr_loan_installments i
                  JOIN public.hr_loans l ON l.id = i.loan_id
                 WHERE l.employee_id = $1::uuid
                   AND l.status = 'ACTIVE'
                   AND i.recovered_at IS NULL
                   AND ($2::uuid IS NULL OR i.due_period_id IS NULL OR i.due_period_id = $2::uuid)
              ), 0)::text AS instalment,
              COALESCE((
                SELECT SUM(l.outstanding)
                  FROM public.hr_loans l
                 WHERE l.employee_id = $1::uuid AND l.status = 'ACTIVE'
              ), 0)::text AS outstanding`,
      [employeeId, periodId],
    );
    return { instalment: num(rows[0]?.instalment), outstanding: num(rows[0]?.outstanding) };
  }

  async listActiveLoansForEmployee(tx: PoolClient, employeeId: string) {
    const { rows } = await tx.query(
      `SELECT id, loan_number, kind::text AS kind, principal::text, outstanding::text,
              installment_amount::text, status::text AS status
         FROM public.hr_loans
        WHERE employee_id = $1::uuid AND status = 'ACTIVE'
        ORDER BY created_at`,
      [employeeId],
    );
    return rows.map((r) => ({
      id: r.id as string,
      loan_number: r.loan_number as string | null,
      kind: r.kind as string,
      principal: num(r.principal),
      outstanding: num(r.outstanding),
      installment_amount: num(r.installment_amount),
      status: r.status as string,
    }));
  }
}
