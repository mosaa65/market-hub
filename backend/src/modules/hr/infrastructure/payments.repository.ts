import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { BusinessRuleError, NotFoundError } from "../../../core/errors/domain-error";
import { allocateHrDocumentNumber } from "./hr-numbering";

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export interface UnpaidLineRow {
  line_id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string;
  net_pay: number;
  paid: number;
}

export interface PaymentRow {
  id: string;
  payment_number: string | null;
  run_id: string;
  employee_id: string | null;
  employee_name: string | null;
  amount: number;
  payment_method: string;
  payment_date: string;
  reference: string | null;
  journal_entry_id: string | null;
  status: string;
  created_at: string;
}

@Injectable()
export class PaymentsRepository {
  /** سطور التشغيلة غير المدفوعة (الصافي − المسدّد). */
  async unpaidLines(tx: PoolClient, runId: string): Promise<UnpaidLineRow[]> {
    const { rows } = await tx.query(
      `SELECT l.id AS line_id, l.employee_id, l.employee_code, l.employee_name,
              l.net_pay::text,
              COALESCE(p.paid, 0)::text AS paid
         FROM public.hr_payroll_lines l
         LEFT JOIN (
           SELECT employee_id, SUM(amount) AS paid
             FROM public.hr_payroll_payments
            WHERE run_id = $1::uuid AND status = 'POSTED'
            GROUP BY employee_id
         ) p ON p.employee_id = l.employee_id
        WHERE l.run_id = $1::uuid
        ORDER BY l.employee_name`,
      [runId],
    );
    return rows.map((r) => ({
      line_id: r.line_id as string,
      employee_id: r.employee_id as string,
      employee_code: (r.employee_code as string | null) ?? null,
      employee_name: r.employee_name as string,
      net_pay: num(r.net_pay),
      paid: num(r.paid),
    }));
  }

  async totalPaid(tx: PoolClient, runId: string): Promise<number> {
    const { rows } = await tx.query<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM public.hr_payroll_payments
        WHERE run_id = $1::uuid AND status = 'POSTED'`,
      [runId],
    );
    return num(rows[0]?.total);
  }

  async nextPaymentNumber(tx: PoolClient, paymentDate?: string | null): Promise<string> {
    const allocated = await allocateHrDocumentNumber(tx, "hr_payroll_payment", paymentDate);
    if (allocated) return allocated;
    const year = new Date().getFullYear();
    const { rows } = await tx.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.hr_payroll_payments
        WHERE payment_number LIKE $1`,
      [`PAYV-${year}-%`],
    );
    return `PAYV-${year}-${String(Number(rows[0]?.count ?? 0) + 1).padStart(4, "0")}`;
  }

  async insertPayment(
    tx: PoolClient,
    userId: string,
    input: {
      payment_number: string;
      run_id: string;
      employee_id: string;
      amount: number;
      payment_method: string;
      payment_date: string;
      cashbox_id: string | null;
      bank_account_id: string | null;
      payment_method_id: string | null;
      reference: string | null;
      journal_entry_id: string;
      idempotency_key: string | null;
      notes: string | null;
      /** H-6: عملة الدفعة وسعرها المجمّد والمبلغ الأصلي (amount بعملة التشغيلة). */
      currency_code?: string | null;
      exchange_rate?: number | null;
      original_amount?: number | null;
      base_currency_code?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.hr_payroll_payments
         (payment_number, run_id, employee_id, amount, payment_method, payment_date,
          cashbox_id, bank_account_id, payment_method_id, reference, journal_entry_id,
          idempotency_key, notes, created_by, currency_code, exchange_rate, original_amount, base_currency_code)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6::date, $7::uuid, $8::uuid, $9, $10, $11::uuid, $12, $13, $14::uuid,
               $15::char(3), $16::numeric, $17::numeric, $18::char(3))
       RETURNING id`,
      [
        input.payment_number,
        input.run_id,
        input.employee_id,
        input.amount,
        input.payment_method,
        input.payment_date,
        input.cashbox_id,
        input.bank_account_id,
        input.payment_method_id,
        input.reference,
        input.journal_entry_id,
        input.idempotency_key,
        input.notes,
        userId,
        input.currency_code ?? null,
        input.exchange_rate ?? 1,
        input.original_amount ?? input.amount,
        input.base_currency_code ?? null,
      ],
    );
    return rows[0].id;
  }

  async listPayments(tx: PoolClient, runId: string): Promise<PaymentRow[]> {
    const { rows } = await tx.query(
      `SELECT p.id, p.payment_number, p.run_id, p.employee_id, e.full_name_ar AS employee_name,
              p.amount::text, p.payment_method, p.payment_date::text, p.reference,
              p.journal_entry_id, p.status::text AS status, p.created_at::text
         FROM public.hr_payroll_payments p
         LEFT JOIN public.hr_employees e ON e.id = p.employee_id
        WHERE p.run_id = $1::uuid
        ORDER BY p.created_at DESC`,
      [runId],
    );
    return rows.map((r) => ({
      ...(r as unknown as PaymentRow),
      amount: num(r.amount),
    }));
  }

  /** حل حساب الوعاء (صندوق/بنك/طريقة دفع) — نفس منطق الخزينة. */
  async resolveVesselAccount(
    tx: PoolClient,
    opts: {
      cashbox_id?: string | null;
      bank_account_id?: string | null;
      payment_method_id?: string | null;
      method?: string | null;
    },
  ): Promise<string | null> {
    if (opts.method === "cheque") return "1221";

    if (opts.bank_account_id) {
      const code = await this.bankAccountCode(tx, opts.bank_account_id);
      if (!code) {
        throw new BusinessRuleError(
          "الحساب البنكي / المحفظة المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return code;
    }
    if (opts.cashbox_id) {
      const code = await this.cashboxAccountCode(tx, opts.cashbox_id);
      if (!code) {
        throw new BusinessRuleError(
          "الصندوق المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return code;
    }
    if (opts.payment_method_id) {
      const code = await this.paymentMethodAccount(tx, opts.payment_method_id);
      if (code) return code;
    }
    if (opts.method && opts.method !== "cash") {
      const code = await this.paymentMethodAccount(tx, opts.method);
      if (code) return code;
    }
    return null;
  }

  private async cashboxAccountCode(tx: PoolClient, id: string): Promise<string | null> {
    const { rows } = await tx.query(
      `SELECT a.code
         FROM public.cashboxes c
         JOIN public.accounts a ON a.id = c.account_id
        WHERE c.id = $1::uuid AND c.is_active AND a.is_active AND a.is_postable`,
      [id],
    );
    return rows[0]?.code ?? null;
  }

  private async bankAccountCode(tx: PoolClient, id: string): Promise<string | null> {
    const { rows } = await tx.query(
      `SELECT a.code
         FROM public.company_bank_accounts b
         JOIN public.accounts a ON a.id = b.account_id
        WHERE b.id = $1::uuid AND b.is_active AND a.is_active AND a.is_postable`,
      [id],
    );
    return rows[0]?.code ?? null;
  }

  private async paymentMethodAccount(tx: PoolClient, id: string): Promise<string | null> {
    const { rows } = await tx.query<{ default_account_code: string | null }>(
      `SELECT default_account_code FROM public.payment_methods WHERE id = $1`,
      [id],
    );
    return rows[0]?.default_account_code ?? null;
  }

  async verifyVessel(
    tx: PoolClient,
    opts: { cashbox_id?: string | null; bank_account_id?: string | null },
  ) {
    if (opts.cashbox_id) {
      const { rows } = await tx.query(
        `SELECT 1 FROM public.cashboxes WHERE id = $1::uuid AND is_active`,
        [opts.cashbox_id],
      );
      if (!rows[0]) throw new NotFoundError("cashbox", opts.cashbox_id);
    }
    if (opts.bank_account_id) {
      const { rows } = await tx.query(
        `SELECT 1 FROM public.company_bank_accounts WHERE id = $1::uuid AND is_active`,
        [opts.bank_account_id],
      );
      if (!rows[0]) throw new NotFoundError("bank_account", opts.bank_account_id);
    }
  }
}
