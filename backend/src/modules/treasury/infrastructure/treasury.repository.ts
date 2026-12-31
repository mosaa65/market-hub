import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";
import { BusinessRuleError } from "../../../core/errors/domain-error";

export interface ChequeLockRow {
  id: string;
  cheque_number: string;
  amount: string;
  status: string;
  drawer: string | null;
  bank_name: string | null;
  due_date: string;
  customer_id: string | null;
  invoice_id: string | null;
  payment_id: string | null;
  clearing_bank_account_id: string | null;
  journal_entry_id: string | null;
  /** Y4: عملة الشيك وسعره المجمّد ومبلغه الأصلي. */
  currency_code?: string | null;
  exchange_rate?: string | null;
  original_amount?: string | null;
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
      /** receipt | advance | refund — الافتراضي يُستنتج من وجود الفاتورة. */
      transactionType?: "receipt" | "advance" | "refund";
      /** عملة السند وسعره المجمّد والمبلغ الأصلي بالعملة الأجنبية (اختيارية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
      paymentGroupId?: string | null;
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
         transaction_type, allocation_tracking, created_by, receipt_number,
         currency_code, exchange_rate, original_amount, payment_group_id)
      VALUES ($1::uuid, $2::uuid, $3::numeric, $4, $5::date, $6,
              $7::uuid, $8::uuid, $9, $10,
              coalesce($13::text, CASE WHEN $2::uuid IS NULL THEN 'advance' ELSE 'receipt' END),
              -- كل سند قبض جديد تُحفظ تخصيصاته ذرياً؛ الاسترداد لا يُخصَّص
              coalesce($13::text, '') <> 'refund', $11::uuid, $12,
               coalesce($14::char(3), (SELECT cs.currency FROM public.company_settings cs WHERE cs.id = 1)::char(3)), coalesce($15::numeric, 1), $16::numeric, $17::uuid)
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
        p.receiptNumber,
        p.transactionType ?? null,
        p.currencyCode ?? null,
        p.exchangeRate ?? 1,
        p.originalAmount != null ? String(p.originalAmount) : null,
        p.paymentGroupId ?? null,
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
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_ledger
         (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
           debit, credit, currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid,
               CASE WHEN $5::numeric >= 0 THEN 'payment' ELSE 'adjustment' END,
               'customer_payment', $2::uuid, $3,
               coalesce($4::timestamptz, now()),
               CASE WHEN $5::numeric < 0 THEN -$5::numeric ELSE 0 END,
                CASE WHEN $5::numeric >= 0 THEN $5::numeric ELSE 0 END,
                coalesce($6::char(3), (SELECT cs.currency FROM public.company_settings cs WHERE cs.id = 1)::char(3)), coalesce($7::numeric, 1), $8::numeric)
       RETURNING id::text AS id`,
      [
        args.customerId,
        args.referenceId,
        args.notes,
        resolveBusinessTimestamp(args.createdAt),
        String(args.amount),
        args.currencyCode ?? null,
        args.exchangeRate ?? 1,
        args.originalAmount != null ? String(args.originalAmount) : null,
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
      /** المبلغ بالعملة الأساسية (قياس الذمة والقيد). */
      amount: number;
      createdBy: string;
      /** Y4: عملة الشيك وسعره المجمّد ومبلغه الأصلي — الشيك بالدولار يبقى دولاراً. */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.cheques_register
         (customer_id, payment_id, cheque_number, bank_name, due_date, drawer_name, amount, status, created_by,
          currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::date, $6, $7::numeric, 'UNDER_COLLECTION', $8::uuid,
               coalesce($9::char(3), (SELECT cs.currency FROM public.company_settings cs WHERE cs.id = 1)::char(3)), coalesce($10::numeric, 1),
               coalesce($11::numeric, $7::numeric))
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
        c.currencyCode ?? null,
        c.exchangeRate ?? 1,
        c.originalAmount != null ? String(c.originalAmount) : null,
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

  async nextTreasuryReceiptVoucherNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('treasury_receipt_voucher') AS n",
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

  /** رصيد المورد من دفتره مباشرة (موجب = مستحق للمورد، سالب = دفعة مقدمة لدينا عنده). */
  async supplierLedgerBalance(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string }>(
      `SELECT coalesce(round(sum(credit - debit), 2), 0)::text AS balance
         FROM public.supplier_ledger WHERE supplier_id = $1::uuid`,
      [supplierId],
    );
    return Number(rows[0]?.balance ?? 0);
  }

  async insertSupplierRefund(
    tx: PoolClient,
    r: {
      supplierId: string;
      voucherNumber: string;
      amount: number;
      refundDate: string;
      paymentMethod: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      reference: string | null;
      notes: string | null;
      balanceBefore: number;
      balanceAfter: number;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_refunds
         (supplier_id, voucher_number, amount, refund_date, payment_method, payment_method_id,
          cashbox_id, bank_account_id, payment_reference, notes, balance_before, balance_after,
          created_by)
       VALUES ($1::uuid, $2, $3::numeric, $4::date, $5, $6, $7::uuid, $8::uuid, $9, $10,
               $11::numeric, $12::numeric, $13::uuid)
       RETURNING id::text AS id`,
      [
        r.supplierId,
        r.voucherNumber,
        String(r.amount),
        r.refundDate,
        r.paymentMethod,
        r.paymentMethodId,
        r.cashboxId,
        r.bankAccountId,
        r.reference,
        r.notes,
        String(r.balanceBefore),
        String(r.balanceAfter),
        r.createdBy,
      ],
    );
    return rows[0].id;
  }

  /** حركة دائنة في دفتر المورد تُرجع رصيده المدين (الدفعة المقدمة) نحو الصفر. */
  async insertSupplierLedgerRefund(
    tx: PoolClient,
    r: {
      supplierId: string;
      refundId: string;
      amount: number;
      notes: string | null;
      createdBy: string;
      refundDate: string;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, reference_type, reference_id, note, created_by,
          created_at, occurred_at, debit, credit, source_key)
       VALUES ($1::uuid, 'refund', 'supplier_refund', $2::uuid, $3, $4::uuid,
               coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()),
               0, $6::numeric, $7)`,
      [
        r.supplierId,
        r.refundId,
        r.notes,
        r.createdBy,
        resolveBusinessTimestamp(r.refundDate),
        String(r.amount),
        `supplier_refund:${r.refundId}`,
      ],
    );
  }

  async setSupplierRefundJournal(tx: PoolClient, refundId: string, entryId: string): Promise<void> {
    await tx.query(
      "UPDATE public.supplier_refunds SET journal_entry_id = $2::uuid WHERE id = $1::uuid",
      [refundId, entryId],
    );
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
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل supplier_payments سياقه 'purchases'
    // (الائتمان ليس وسيلة صرف فعلية في سند الصرف).
    const method = await resolveWritablePaymentMethod(tx, p.paymentMethod, "purchases");
    assertNotCreditTender(method, "سند الصرف");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_payments
         (supplier_id, amount, payment_date, payment_method, notes,
          voucher_number, cashbox_id, bank_account_id, created_by, allocation_tracking,
          currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid, $2::numeric, $3::date, $4, $5,
               $6, $7::uuid, $8::uuid, $9::uuid, true,
               coalesce($10::char(3), (SELECT cs.currency FROM public.company_settings cs WHERE cs.id = 1)::char(3)), coalesce($11::numeric, 1), $12::numeric)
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
        p.currencyCode ?? null,
        p.exchangeRate ?? 1,
        p.originalAmount != null ? String(p.originalAmount) : null,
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
      /** Y4: عملة السند وسعره ومبلغه الأصلي (debit يبقى بالأساسي). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, reference_type, reference_id, note, created_by, created_at, occurred_at, debit,
          currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid, 'payment', 'supplier_payment', $2::uuid, $3, $4::uuid,
               coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()), $6::numeric,
               coalesce($7::char(3), (SELECT cs.currency FROM public.company_settings cs WHERE cs.id = 1)::char(3)), coalesce($8::numeric, 1),
               coalesce($9::numeric, $6::numeric))`,
      [
        p.supplierId,
        p.referenceId,
        p.notes,
        p.createdBy,
        resolveBusinessTimestamp(p.createdAt),
        String(p.amount),
        p.currencyCode ?? null,
        p.exchangeRate ?? 1,
        p.originalAmount != null ? String(p.originalAmount) : null,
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
    currency_code?: string | null;
    exchange_rate?: string | null;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      supplier_id: string;
      total: string;
      paid: string;
      status: string;
      invoice_number: string;
      currency_code: string | null;
      exchange_rate: string | null;
    }>(
      `SELECT id::text, supplier_id::text, total::text, paid::text, status::text, invoice_number,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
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
  ): Promise<
    Array<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
      currency_code?: string | null;
      exchange_rate?: string | null;
    }>
  > {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
      currency_code: string | null;
      exchange_rate: string | null;
    }>(
      `SELECT id::text, invoice_number, total::text, paid::text,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
         FROM public.purchase_invoices
        WHERE supplier_id = $1::uuid
          AND total > paid
          AND status = 'confirmed'::public.invoice_status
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

  async recalculateCustomerBalance(
    tx: PoolClient,
    customerId: string,
    reason?: string | null,
  ): Promise<number> {
    const normalizedReason = reason?.trim() || null;
    const { rows } = await tx.query<{ recalc: string }>(
      "SELECT public.recalculate_customer_balance($1::uuid, $2::text, 'recalculation')::text AS recalc",
      [customerId, normalizedReason],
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
    currency_code?: string | null;
    exchange_rate?: string | null;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      customer_id: string;
      total: string;
      paid: string;
      status: string;
      invoice_number: string;
      currency_code: string | null;
      exchange_rate: string | null;
    }>(
      `SELECT id::text, customer_id::text, total::text, paid::text, status::text, invoice_number,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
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
  ): Promise<
    Array<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
      currency_code?: string | null;
      exchange_rate?: string | null;
    }>
  > {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      total: string;
      paid: string;
      currency_code: string | null;
      exchange_rate: string | null;
    }>(
      `SELECT id::text, invoice_number, total::text, paid::text,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate
         FROM public.sales_invoices
        WHERE customer_id = $1::uuid
          AND total > paid
          AND status = 'confirmed'::public.invoice_status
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
              bank_name, due_date::text, customer_id::text, invoice_id::text, payment_id::text,
              clearing_bank_account_id::text,
              clearing_journal_entry_id::text AS journal_entry_id,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate,
              original_amount::text AS original_amount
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
    clearingBankAccountId?: string | null,
    clearingJournalEntryId?: string | null,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.cheques_register
          SET status = $2,
              cleared_at = CASE WHEN $2 = 'CLEARED' THEN coalesce($3::timestamptz, now()) ELSE cleared_at END,
              clearing_bank_account_id = CASE
                WHEN $4::uuid IS NOT NULL THEN $4::uuid
                ELSE clearing_bank_account_id
              END,
              clearing_journal_entry_id = CASE
                WHEN $5::uuid IS NOT NULL THEN $5::uuid
                ELSE clearing_journal_entry_id
              END,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        chequeId,
        status,
        clearedDate ? resolveBusinessTimestamp(clearedDate) : null,
        clearingBankAccountId ?? null,
        clearingJournalEntryId ?? null,
      ],
    );
  }
  /* ================= تخصيصات سندات الصرف ================= */

  async insertSupplierPaymentAllocation(
    tx: PoolClient,
    a: {
      supplierId: string;
      paymentId: string;
      invoiceId: string;
      amount: number;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_payment_allocations
         (supplier_id, payment_id, invoice_id, amount, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, round($4::numeric, 2), $5::uuid)
       ON CONFLICT (payment_id, invoice_id) DO UPDATE
         SET amount = round(supplier_payment_allocations.amount + EXCLUDED.amount, 2)
       RETURNING id::text AS id`,
      [a.supplierId, a.paymentId, a.invoiceId, String(a.amount), a.createdBy],
    );
    return rows[0].id;
  }

  /* ================= تعديل السندات (Reverse & Re-post) ================= */

  async lockCustomerPayment(tx: PoolClient, paymentId: string): Promise<CustomerPaymentRow | null> {
    const { rows } = await tx.query<CustomerPaymentRow>(
      `SELECT id::text, customer_id::text, invoice_id::text, amount::text, payment_method,
              payment_date::text, note, cashbox_id::text, bank_account_id::text,
              payment_method_id, payment_reference, transaction_type,
              coalesce(allocation_tracking, false) AS allocation_tracking,
              receipt_number, coalesce(revision_count, 1) AS revision_count,
              created_at::text
         FROM public.customer_payments
        WHERE id = $1::uuid
        FOR UPDATE`,
      [paymentId],
    );
    return rows[0] ?? null;
  }

  async lockSupplierPayment(tx: PoolClient, paymentId: string): Promise<SupplierPaymentRow | null> {
    const { rows } = await tx.query<SupplierPaymentRow>(
      `SELECT id::text, supplier_id::text, amount::text, payment_method, payment_date::text,
              notes, voucher_number, cashbox_id::text, bank_account_id::text,
              coalesce(allocation_tracking, false) AS allocation_tracking,
              coalesce(revision_count, 1) AS revision_count, created_at::text
         FROM public.supplier_payments
        WHERE id = $1::uuid
        FOR UPDATE`,
      [paymentId],
    );
    return rows[0] ?? null;
  }

  async listCustomerPaymentAllocations(
    tx: PoolClient,
    paymentId: string,
  ): Promise<Array<{ invoice_id: string; invoice_number: string | null; amount: string }>> {
    const { rows } = await tx.query<{
      invoice_id: string;
      invoice_number: string | null;
      amount: string;
    }>(
      `SELECT a.invoice_id::text, si.invoice_number, a.amount::text
         FROM public.customer_payment_allocations a
         LEFT JOIN public.sales_invoices si ON si.id = a.invoice_id
        WHERE a.payment_id = $1::uuid
        ORDER BY a.created_at, a.id`,
      [paymentId],
    );
    return rows;
  }

  async listSupplierPaymentAllocations(
    tx: PoolClient,
    paymentId: string,
  ): Promise<Array<{ invoice_id: string; invoice_number: string | null; amount: string }>> {
    const { rows } = await tx.query<{
      invoice_id: string;
      invoice_number: string | null;
      amount: string;
    }>(
      `SELECT a.invoice_id::text, pi.invoice_number, a.amount::text
         FROM public.supplier_payment_allocations a
         LEFT JOIN public.purchase_invoices pi ON pi.id = a.invoice_id
        WHERE a.payment_id = $1::uuid
        ORDER BY a.created_at, a.id`,
      [paymentId],
    );
    return rows;
  }

  /**
   * عكس تخصيصات سند قبض: إنقاص المسدد من كل فاتورة بنفس المبلغ المخصص ثم حذف صفوف التخصيص.
   * يرفض العملية إن أصبح المسدد سالباً (دلالة على بيانات غير متسقة).
   */
  async reverseCustomerPaymentAllocations(tx: PoolClient, paymentId: string): Promise<void> {
    const allocations = await this.listCustomerPaymentAllocations(tx, paymentId);
    for (const a of allocations) {
      const { rows } = await tx.query<{ paid: string; invoice_number: string }>(
        `UPDATE public.sales_invoices
            SET paid = round(paid - $2::numeric, 2),
                payment_status = public.derive_payment_status(round(paid - $2::numeric, 2), total),
                updated_at = now()
          WHERE id = $1::uuid
          RETURNING paid::text, invoice_number`,
        [a.invoice_id, a.amount],
      );
      if (!rows[0] || Number(rows[0].paid) < -0.005) {
        throw new BusinessRuleError(
          `تعذر عكس تخصيص السند على الفاتورة ${a.invoice_number ?? a.invoice_id}: المسدد أقل من مبلغ التخصيص`,
        );
      }
    }
    await tx.query("DELETE FROM public.customer_payment_allocations WHERE payment_id = $1::uuid", [
      paymentId,
    ]);
  }

  async reverseSupplierPaymentAllocations(tx: PoolClient, paymentId: string): Promise<void> {
    const allocations = await this.listSupplierPaymentAllocations(tx, paymentId);
    for (const a of allocations) {
      const { rows } = await tx.query<{ paid: string; invoice_number: string }>(
        `UPDATE public.purchase_invoices
            SET paid = round(paid - $2::numeric, 2),
                payment_status = public.derive_payment_status(round(paid - $2::numeric, 2), total),
                updated_at = now()
          WHERE id = $1::uuid
          RETURNING paid::text, invoice_number`,
        [a.invoice_id, a.amount],
      );
      if (!rows[0] || Number(rows[0].paid) < -0.005) {
        throw new BusinessRuleError(
          `تعذر عكس تخصيص السند على فاتورة المشتريات ${a.invoice_number ?? a.invoice_id}: المسدد أقل من مبلغ التخصيص`,
        );
      }
    }
    await tx.query("DELETE FROM public.supplier_payment_allocations WHERE payment_id = $1::uuid", [
      paymentId,
    ]);
  }

  /** قفل الفواتير المخصصة للسند قبل عكسها (ترتيب ثابت لتجنب الجمود) */
  async lockAllocatedInvoices(
    tx: PoolClient,
    kind: "customer" | "supplier",
    paymentId: string,
  ): Promise<void> {
    if (kind === "customer") {
      await tx.query(
        `SELECT si.id FROM public.sales_invoices si
          WHERE si.id IN (SELECT invoice_id FROM public.customer_payment_allocations WHERE payment_id = $1::uuid)
          ORDER BY si.id FOR UPDATE`,
        [paymentId],
      );
    } else {
      await tx.query(
        `SELECT pi.id FROM public.purchase_invoices pi
          WHERE pi.id IN (SELECT invoice_id FROM public.supplier_payment_allocations WHERE payment_id = $1::uuid)
          ORDER BY pi.id FOR UPDATE`,
        [paymentId],
      );
    }
  }

  /**
   * عكس أثر سند القبض على دفتر العميل: صافي كل حركات السند (الأصلية + أي عكس/إعادة سابقة)
   * يُلغى بحركة تسوية معاكسة بمفتاح مصدر فريد. لا تُحذف أي حركة.
   */
  async reverseCustomerPaymentLedger(
    tx: PoolClient,
    args: {
      customerId: string;
      paymentId: string;
      revision: number;
      note: string;
      occurredAt: string;
    },
  ): Promise<number> {
    const { rows } = await tx.query<{ net: string }>(
      `SELECT coalesce(sum(credit - debit), 0)::text AS net
         FROM public.customer_ledger
        WHERE customer_id = $1::uuid
          AND reference_type = 'customer_payment'
          AND reference_id = $2::uuid`,
      [args.customerId, args.paymentId],
    );
    const net = Math.round(Number(rows[0]?.net ?? 0) * 100) / 100;
    if (Math.abs(net) < 0.005) return 0;
    await tx.query(
      `INSERT INTO public.customer_ledger
         (customer_id, entry_type, reference_type, reference_id, note, occurred_at, debit, credit, source_key)
       VALUES ($1::uuid, 'adjustment', 'customer_payment', $2::uuid, $3,
               coalesce($4::timestamptz, now()),
               CASE WHEN $5::numeric > 0 THEN $5::numeric ELSE 0 END,
               CASE WHEN $5::numeric < 0 THEN -$5::numeric ELSE 0 END,
               $6)`,
      [
        args.customerId,
        args.paymentId,
        args.note,
        resolveBusinessTimestamp(args.occurredAt),
        String(net),
        `CPAY-EDIT-REV-${args.paymentId}-r${args.revision}`,
      ],
    );
    return net;
  }

  async reverseSupplierPaymentLedger(
    tx: PoolClient,
    args: {
      supplierId: string;
      paymentId: string;
      revision: number;
      note: string;
      occurredAt: string;
      createdBy: string;
    },
  ): Promise<number> {
    const { rows } = await tx.query<{ net: string }>(
      `SELECT coalesce(sum(debit - credit), 0)::text AS net
         FROM public.supplier_ledger
        WHERE supplier_id = $1::uuid
          AND reference_type = 'supplier_payment'
          AND reference_id = $2::uuid`,
      [args.supplierId, args.paymentId],
    );
    const net = Math.round(Number(rows[0]?.net ?? 0) * 100) / 100;
    if (Math.abs(net) < 0.005) return 0;
    await tx.query(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, reference_type, reference_id, note, created_by, created_at,
          occurred_at, debit, credit, source_key)
       VALUES ($1::uuid, 'adjustment', 'supplier_payment', $2::uuid, $3, $4::uuid,
               coalesce($5::timestamptz, now()), coalesce($5::timestamptz, now()),
               CASE WHEN $6::numeric < 0 THEN -$6::numeric ELSE 0 END,
               CASE WHEN $6::numeric > 0 THEN $6::numeric ELSE 0 END,
               $7)`,
      [
        args.supplierId,
        args.paymentId,
        args.note,
        args.createdBy,
        resolveBusinessTimestamp(args.occurredAt),
        String(net),
        `SPAY-EDIT-REV-${args.paymentId}-r${args.revision}`,
      ],
    );
    return net;
  }

  async findChequeByPayment(
    tx: PoolClient,
    paymentId: string,
  ): Promise<{
    id: string;
    status: string;
    cheque_number: string;
    bank_name: string | null;
    due_date: string;
    drawer_name: string | null;
  } | null> {
    const { rows } = await tx.query<{
      id: string;
      status: string;
      cheque_number: string;
      bank_name: string | null;
      due_date: string;
      drawer_name: string | null;
    }>(
      `SELECT id::text, status::text, cheque_number, bank_name, due_date::text, drawer_name
         FROM public.cheques_register
        WHERE payment_id = $1::uuid
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [paymentId],
    );
    return rows[0] ?? null;
  }

  async insertVoucherRevision(
    tx: PoolClient,
    r: {
      documentType: "customer_payment" | "supplier_payment" | "treasury_voucher";
      documentId: string;
      documentNumber: string;
      revisionNumber: number;
      editKind: "descriptive" | "financial";
      editReason: string;
      editedBy: string;
      before: unknown;
      after: unknown;
      reversedJournalEntryId: string | null;
      newJournalEntryId: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.voucher_revisions
         (document_type, document_id, document_number, revision_number, edit_kind, edit_reason,
          edited_by, before_snapshot, after_snapshot, reversed_journal_entry_id, new_journal_entry_id)
       VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::uuid, $8::jsonb, $9::jsonb, $10::uuid, $11::uuid)
       RETURNING id::text AS id`,
      [
        r.documentType,
        r.documentId,
        r.documentNumber,
        r.revisionNumber,
        r.editKind,
        r.editReason,
        r.editedBy,
        JSON.stringify(r.before),
        JSON.stringify(r.after),
        r.reversedJournalEntryId,
        r.newJournalEntryId,
      ],
    );
    return rows[0].id;
  }

  async listVoucherRevisions(
    tx: PoolClient,
    documentType: string,
    documentId: string,
  ): Promise<unknown[]> {
    const { rows } = await tx.query(
      `SELECT vr.id::text, vr.revision_number, vr.edit_kind, vr.edit_reason, vr.edited_at,
              vr.edited_by::text, p.full_name AS edited_by_name,
              vr.before_snapshot, vr.after_snapshot,
              vr.reversed_journal_entry_id::text, vr.new_journal_entry_id::text
         FROM public.voucher_revisions vr
         LEFT JOIN public.profiles p ON p.id = vr.edited_by
        WHERE vr.document_type = $1 AND vr.document_id = $2::uuid
        ORDER BY vr.revision_number DESC`,
      [documentType, documentId],
    );
    return rows;
  }
}

export interface CustomerPaymentRow {
  id: string;
  customer_id: string;
  invoice_id: string | null;
  amount: string;
  payment_method: string;
  payment_date: string;
  note: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  payment_method_id: string | null;
  payment_reference: string | null;
  transaction_type: string | null;
  allocation_tracking: boolean;
  receipt_number: string | null;
  revision_count: number;
  created_at: string;
}

export interface SupplierPaymentRow {
  id: string;
  supplier_id: string;
  amount: string;
  payment_method: string;
  payment_date: string;
  notes: string | null;
  voucher_number: string | null;
  cashbox_id: string | null;
  bank_account_id: string | null;
  allocation_tracking: boolean;
  revision_count: number;
  created_at: string;
}
