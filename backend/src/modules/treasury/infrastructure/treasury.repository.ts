import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface ChequeLockRow {
  id: string;
  cheque_number: string;
  amount: string;
  status: string;
  drawer: string | null;
  bank_name: string | null;
  due_date: string;
  customer_id: string | null;
  journal_entry_id: string | null;
}

@Injectable()
export class TreasuryRepository {
  async nextCustomerReceiptNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('customer_receipt') AS n",
    );
    return rows[0].n;
  }

  async insertCustomerPayment(
    tx: PoolClient,
    p: {
      customerId: string;
      invoiceId: string | null;
      amount: number;
      paymentMethod: string;
      paymentDate: string;
      notes: string | null;
      receiptNumber: string;
      cashboxId: string | null;
      bankAccountId: string | null;
      paymentMethodId: string | null;
      paymentReference: string | null;
      status: string;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_payments
         (customer_id, invoice_id, amount, payment_method, payment_date, notes,
          receipt_number, cashbox_id, bank_account_id, payment_method_id, payment_reference,
          status, created_by)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4, $5::date, $6,
               $7, $8::uuid, $9::uuid, $10, $11,
               $12, $13::uuid)
       RETURNING id::text AS id`,
      [
        p.customerId,
        p.invoiceId,
        String(p.amount),
        p.paymentMethod,
        p.paymentDate,
        p.notes,
        p.receiptNumber,
        p.cashboxId,
        p.bankAccountId,
        p.paymentMethodId,
        p.paymentReference,
        p.status,
        p.createdBy,
      ],
    );
    return rows[0].id;
  }

  async insertCustomerLedgerPayment(
    tx: PoolClient,
    args: {
      customerId: string;
      amount: number;
      referenceId: string;
      notes: string | null;
      sourceVessel?: string | null;
      sourceVesselId?: string | null;
      paymentMethodId?: string | null;
      financialTxId?: string | null;
      createdAt?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_ledger
         (customer_id, entry_type, amount, reference_id, notes,
          source_vessel, source_vessel_id, payment_method_id, financial_tx_id, created_at)
       VALUES ($1::uuid, 'PAYMENT'::public.customer_ledger_entry_type, $2::numeric, $3::uuid, $4,
               $5, $6::uuid, $7, $8::uuid, coalesce($9::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.customerId,
        String(args.amount),
        args.referenceId,
        args.notes,
        args.sourceVessel ?? null,
        args.sourceVesselId ?? null,
        args.paymentMethodId ?? null,
        args.financialTxId ?? null,
        args.createdAt ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertChequeRegister(
    tx: PoolClient,
    c: {
      customerId: string;
      paymentId: string;
      chequeNumber: string;
      bankName: string | null;
      dueDate: string;
      drawer: string | null;
      amount: number;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.cheque_register
         (customer_id, payment_id, cheque_number, bank_name, due_date, drawer, amount, status, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6, $7::numeric, 'RECEIVED', $8::uuid)
       RETURNING id::text AS id`,
      [
        c.customerId,
        c.paymentId,
        c.chequeNumber,
        c.bankName,
        c.dueDate,
        c.drawer,
        String(c.amount),
        c.createdBy,
      ],
    );
    return rows[0].id;
  }

  async nextSupplierVoucherNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('supplier_voucher') AS n",
    );
    return rows[0].n;
  }

  async insertSupplierPayment(
    tx: PoolClient,
    p: {
      supplierId: string;
      amount: number;
      paymentDate: string;
      paymentMethod: string;
      notes: string | null;
      voucherNumber: string;
      dueDate: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_payments
         (supplier_id, amount, payment_date, payment_method, notes,
          voucher_number, due_date, cashbox_id, bank_account_id, created_by)
       VALUES ($1::uuid, $2::numeric, $3::date, $4, $5,
               $6, $7::date, $8::uuid, $9::uuid, $10::uuid)
       RETURNING id::text AS id`,
      [
        p.supplierId,
        String(p.amount),
        p.paymentDate,
        p.paymentMethod,
        p.notes,
        p.voucherNumber,
        p.dueDate,
        p.cashboxId,
        p.bankAccountId,
        p.createdBy,
      ],
    );
    return rows[0].id;
  }

  async insertSupplierLedgerPayment(
    tx: PoolClient,
    p: {
      supplierId: string;
      amount: number;
      referenceId: string;
      notes: string | null;
      createdAt: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, amount, reference_id, notes, created_at)
       VALUES ($1::uuid, 'PAYMENT', $2::numeric, $3::uuid, $4, coalesce($5::timestamptz, now()))`,
      [p.supplierId, String(p.amount), p.referenceId, p.notes, p.createdAt],
    );
  }

  async supplierCurrentBalance(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT current_balance::text AS balance FROM public.suppliers WHERE id = $1::uuid FOR UPDATE",
      [supplierId],
    );
    return rows[0]?.balance !== null && rows[0]?.balance !== undefined
      ? Number(rows[0].balance)
      : 0;
  }

  async debitSupplierBalance(
    tx: PoolClient,
    supplierId: string,
    amount: number,
  ): Promise<number> {
    const { rows } = await tx.query<{ current_balance: string }>(
      `UPDATE public.suppliers
          SET current_balance = current_balance - $2::numeric, updated_at = now()
        WHERE id = $1::uuid
       RETURNING current_balance::text`,
      [supplierId, String(amount)],
    );
    return Number(rows[0].current_balance);
  }

  async recalculateCustomerBalance(tx: PoolClient, customerId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT public.recalculate_customer_balance($1::uuid)::text AS balance",
      [customerId],
    );
    return rows[0]?.balance !== null ? Number(rows[0].balance) : 0;
  }

  async customerBalanceLock(tx: PoolClient, customerId: string): Promise<void> {
    await tx.query("SELECT public.customer_balance_lock($1::uuid)", [customerId]);
  }

  async lockChequeById(tx: PoolClient, chequeId: string): Promise<ChequeLockRow | null> {
    const { rows } = await tx.query<ChequeLockRow>(
      `SELECT id::text, cheque_number, amount::text, status::text, drawer,
              bank_name, due_date::text, customer_id::text, journal_entry_id::text
         FROM public.cheque_register WHERE id = $1::uuid FOR UPDATE`,
      [chequeId],
    );
    return rows[0] ?? null;
  }

  async updateChequeStatus(
    tx: PoolClient,
    chequeId: string,
    status: string,
    clearedDate?: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.cheque_register
          SET status = $2,
              cleared_date = CASE WHEN $2 = 'CLEARED' THEN coalesce($3::date, now()::date) ELSE cleared_date END,
              updated_at = now()
        WHERE id = $1::uuid`,
      [chequeId, status, clearedDate ?? null],
    );
  }
}
