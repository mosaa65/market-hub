import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";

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
      /** يحدد اتجاه السند؛ الافتراضي يُستنتج من وجود فاتورة (قبض/مقدم). */
      transactionType?: "receipt" | "advance" | "refund";
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل customer_payments يرفض عدم التطابق
    // (سياقه customer_collection، والائتمان ليس وسيلة صرف فعلية هنا).
    const method = await resolveWritablePaymentMethod(
      tx,
      p.paymentMethodId ?? p.paymentMethod,
      "customer_collection",
    );
    assertNotCreditTender(method, "سند القبض");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_payments
        (customer_id, invoice_id, amount, payment_method, payment_date, note,
         cashbox_id, bank_account_id, payment_method_id, payment_reference,
         transaction_type, allocation_tracking, created_by)
      VALUES ($1::uuid, $2::uuid, $3::numeric, $4, $5::date, $6,
              $7::uuid, $8::uuid, $9, $10,
              coalesce($12::text, CASE WHEN $2::uuid IS NULL THEN 'advance' ELSE 'receipt' END),
              $2::uuid IS NOT NULL, $11::uuid)
      RETURNING id::text AS id`,
      [
        p.customerId,
        p.invoiceId,
        String(p.amount),
        method,
        p.paymentDate,
        p.notes,
        p.cashboxId,
        p.bankAccountId,
        p.paymentMethodId,
        p.paymentReference,
        p.createdBy,
        p.transactionType ?? null,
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
         (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
          debit, credit)
       VALUES ($1::uuid,
               CASE WHEN $5::numeric >= 0 THEN 'payment' ELSE 'adjustment' END,
               'customer_payment', $2::uuid, $3,
               coalesce($4::timestamptz, now()),
               CASE WHEN $5::numeric < 0 THEN -$5::numeric ELSE 0 END,
               CASE WHEN $5::numeric >= 0 THEN $5::numeric ELSE 0 END)
       RETURNING id::text AS id`,
      [
        args.customerId,
        args.referenceId,
        args.notes,
        resolveBusinessTimestamp(args.createdAt),
        String(args.amount),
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
      `INSERT INTO public.cheques_register
         (customer_id, payment_id, cheque_number, bank_name, due_date, drawer_name, amount, status, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6, $7::numeric, 'UNDER_COLLECTION', $8::uuid)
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

  async nextTreasuryPaymentVoucherNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('treasury_payment_voucher') AS n",
    );
    return rows[0].n;
  }

  /** رصيد العميل من دفتره مباشرة (موجب = مدين، سالب = دائن لصالحه). */
  async customerLedgerBalance(tx: PoolClient, customerId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string }>(
      `SELECT coalesce(round(sum(debit - credit), 2), 0)::text AS balance
         FROM public.customer_ledger WHERE customer_id = $1::uuid`,
      [customerId],
    );
    return Number(rows[0]?.balance ?? 0);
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
    // B6/P1-10: الحارس الموحّد — مُشغّل supplier_payments سياقه 'purchases'
    // (الائتمان ليس وسيلة صرف فعلية في سند الصرف).
    const method = await resolveWritablePaymentMethod(tx, p.paymentMethod, "purchases");
    assertNotCreditTender(method, "سند الصرف");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_payments
         (supplier_id, amount, payment_date, payment_method, notes,
          voucher_number, cashbox_id, bank_account_id, created_by)
       VALUES ($1::uuid, $2::numeric, $3::date, $4, $5,
               $6, $7::uuid, $8::uuid, $9::uuid)
       RETURNING id::text AS id`,
      [
        p.supplierId,
        String(p.amount),
        p.paymentDate,
        method,
        p.notes,
        p.voucherNumber,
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
      createdBy: string | null;
      createdAt: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, reference_type, reference_id, note, created_by, created_at, debit)
       VALUES ($1::uuid, 'payment', 'supplier_payment', $2::uuid, $3, $4::uuid,
               coalesce($5::timestamptz, now()), $6::numeric)`,
      [
        p.supplierId,
        p.referenceId,
        p.notes,
        p.createdBy,
        resolveBusinessTimestamp(p.createdAt),
        String(p.amount),
      ],
    );
  }

  async getPurchaseInvoiceForUpdate(
    tx: PoolClient,
    invoiceId: string,
  ): Promise<{
    id: string;
    supplier_id: string;
    total: string;
    paid: string;
    status: string;
    invoice_number: string;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      supplier_id: string;
      total: string;
      paid: string;
      status: string;
      invoice_number: string;
    }>(
      `SELECT id::text, supplier_id::text, total::text, paid::text, status::text, invoice_number
         FROM public.purchase_invoices
        WHERE id = $1::uuid
          FOR UPDATE`,
      [invoiceId],
    );
    return rows[0] ?? null;
  }

  async fetchOpenPurchaseInvoices(
    tx: PoolClient,
    supplierId: string,
    excludeInvoiceId?: string | null,
  ): Promise<Array<{ id: string; invoice_number: string; total: string; paid: string }>> {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
    }>(
      `SELECT id::text, invoice_number, total::text, paid::text
         FROM public.purchase_invoices
        WHERE supplier_id = $1::uuid
          AND total > paid
          AND status NOT IN ('cancelled', 'returned')
          AND ($2::uuid IS NULL OR id <> $2::uuid)
        ORDER BY created_at ASC, id ASC
        FOR UPDATE`,
      [supplierId, excludeInvoiceId ?? null],
    );
    return rows;
  }

  async updatePurchaseInvoicePaid(
    tx: PoolClient,
    invoiceId: string,
    additionalPaid: number,
  ): Promise<{ id: string; total: number; paid: number; payment_status: string }> {
    const { rows } = await tx.query<{
      id: string;
      total: string;
      paid: string;
      payment_status: string;
    }>(
      `UPDATE public.purchase_invoices
          SET paid = round(paid + $2::numeric, 2),
              payment_status = public.derive_payment_status(round(paid + $2::numeric, 2), total),
              updated_at = now()
        WHERE id = $1::uuid
        RETURNING id::text, total::text, paid::text, payment_status::text`,
      [invoiceId, String(additionalPaid)],
    );
    return {
      id: rows[0].id,
      total: Number(rows[0].total),
      paid: Number(rows[0].paid),
      payment_status: rows[0].payment_status,
    };
  }

  async getSupplierForPayment(
    tx: PoolClient,
    supplierId: string,
  ): Promise<{
    id: string;
    name: string;
    is_system: boolean;
    system_key: string | null;
    balance: number;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      name: string;
      is_system: boolean | null;
      system_key: string | null;
      balance: string | null;
    }>(
      "SELECT id, name, coalesce(is_system, false) as is_system, system_key, balance::text AS balance FROM public.suppliers WHERE id = $1::uuid FOR UPDATE",
      [supplierId],
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      name: rows[0].name,
      is_system: Boolean(rows[0].is_system),
      system_key: rows[0].system_key,
      balance: Number(rows[0].balance ?? 0),
    };
  }

  async supplierCurrentBalance(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT balance::text AS balance FROM public.suppliers WHERE id = $1::uuid FOR UPDATE",
      [supplierId],
    );
    return rows[0]?.balance !== null && rows[0]?.balance !== undefined
      ? Number(rows[0].balance)
      : 0;
  }

  async debitSupplierBalance(tx: PoolClient, supplierId: string, amount: number): Promise<number> {
    return this.recalculateSupplierBalance(tx, supplierId);
  }

  async recalculateSupplierBalance(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ b: string }>(
      "SELECT public.recalculate_supplier_balance($1::uuid, 'recalculation')::text AS b",
      [supplierId],
    );
    return Number(rows[0]?.b ?? 0);
  }

  async recalculateCustomerBalance(tx: PoolClient, customerId: string): Promise<number> {
    const { rows } = await tx.query<{ recalc: string }>(
      "SELECT public.recalculate_customer_balance($1::uuid, NULL, 'recalculation')::text AS recalc",
      [customerId],
    );
    const parsed = JSON.parse(rows[0]?.recalc ?? "{}") as { corrected_balance?: number };
    return Number(parsed.corrected_balance ?? 0);
  }

  async getInvoiceForUpdate(
    tx: PoolClient,
    invoiceId: string,
  ): Promise<{
    id: string;
    customer_id: string;
    total: string;
    paid: string;
    status: string;
    invoice_number: string;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      customer_id: string;
      total: string;
      paid: string;
      status: string;
      invoice_number: string;
    }>(
      `SELECT id::text, customer_id::text, total::text, paid::text, status::text, invoice_number
         FROM public.sales_invoices
        WHERE id = $1::uuid
          FOR UPDATE`,
      [invoiceId],
    );
    return rows[0] ?? null;
  }

  async fetchOpenCustomerInvoices(
    tx: PoolClient,
    customerId: string,
    excludeInvoiceId?: string | null,
  ): Promise<Array<{ id: string; invoice_number: string; total: string; paid: string }>> {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
    }>(
      `SELECT id::text, invoice_number, total::text, paid::text
         FROM public.sales_invoices
        WHERE customer_id = $1::uuid
          AND total > paid
          AND status NOT IN ('cancelled', 'returned')
          AND ($2::uuid IS NULL OR id <> $2::uuid)
        ORDER BY created_at ASC, id ASC
        FOR UPDATE`,
      [customerId, excludeInvoiceId ?? null],
    );
    return rows;
  }

  async updateSalesInvoicePaid(
    tx: PoolClient,
    invoiceId: string,
    additionalPaid: number,
  ): Promise<{ id: string; total: number; paid: number; payment_status: string }> {
    const { rows } = await tx.query<{
      id: string;
      total: string;
      paid: string;
      payment_status: string;
    }>(
      `UPDATE public.sales_invoices
          SET paid = round(paid + $2::numeric, 2),
              payment_status = public.derive_payment_status(round(paid + $2::numeric, 2), total),
              updated_at = now()
        WHERE id = $1::uuid
        RETURNING id::text, total::text, paid::text, payment_status::text`,
      [invoiceId, String(additionalPaid)],
    );
    return {
      id: rows[0].id,
      total: Number(rows[0].total),
      paid: Number(rows[0].paid),
      payment_status: rows[0].payment_status,
    };
  }

  async insertCustomerPaymentAllocation(
    tx: PoolClient,
    a: {
      customerId: string;
      paymentId: string;
      invoiceId: string;
      amount: number;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_payment_allocations
         (customer_id, payment_id, invoice_id, amount, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, round($4::numeric, 2), $5::uuid)
       ON CONFLICT (payment_id, invoice_id) DO UPDATE
         SET amount = round(customer_payment_allocations.amount + EXCLUDED.amount, 2)
       RETURNING id::text AS id`,
      [a.customerId, a.paymentId, a.invoiceId, String(a.amount), a.createdBy],
    );
    return rows[0].id;
  }

  async customerBalanceLock(tx: PoolClient, customerId: string): Promise<void> {
    await tx.query("SELECT public.customer_balance_lock($1::uuid)", [customerId]);
  }

  async lockChequeById(tx: PoolClient, chequeId: string): Promise<ChequeLockRow | null> {
    const { rows } = await tx.query<ChequeLockRow>(
      `SELECT id::text, cheque_number, amount::text, status::text, drawer_name AS drawer,
              bank_name, due_date::text, customer_id::text, clearing_journal_entry_id::text AS journal_entry_id
         FROM public.cheques_register WHERE id = $1::uuid FOR UPDATE`,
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
      `UPDATE public.cheques_register
          SET status = $2,
              cleared_at = CASE WHEN $2 = 'CLEARED' THEN coalesce($3::timestamptz, now()) ELSE cleared_at END,
              updated_at = now()
        WHERE id = $1::uuid`,
      [chequeId, status, clearedDate ? resolveBusinessTimestamp(clearedDate) : null],
    );
  }
}
