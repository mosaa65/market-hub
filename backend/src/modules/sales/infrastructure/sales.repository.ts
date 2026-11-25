import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "@/core/errors/domain-error";

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

import { PgService } from "@/core/database/pg.service";

export interface InsertInvoiceArgs {
  invoiceNumber: string;
  customerId: string | null;
  warehouseId: string;
  paymentMethod: string;
  cashboxId: string | null;
  bankAccountId: string | null;
  paymentMethodId: string | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paid: number;
  status: string;
  note: string | null;
  createdBy: string;
  saleDate?: string | null;
}

export interface ResolvedSaleLine {
  productId: string | null;
  quantity: number;
  lineType: string;
  stockEffect: string;
  serviceName: string | null;
}

@Injectable()
export class SalesRepository {
  constructor(private readonly pgService: PgService) {}

  async nextInvoiceNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('sales_invoice') AS n",
    );
    return rows[0].n;
  }

  async insertSalesInvoice(tx: PoolClient, a: InsertInvoiceArgs): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_invoices
         (invoice_number, customer_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
          payment_method_id, subtotal, tax, discount, total, paid, status, note, created_by, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
               $7, $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::numeric,
               $13, $14, $15::uuid,
               coalesce($16::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        a.invoiceNumber,
        a.customerId,
        a.warehouseId,
        a.paymentMethod,
        a.cashboxId,
        a.bankAccountId,
        a.paymentMethodId,
        String(a.subtotal),
        String(a.tax),
        String(a.discount),
        String(a.total),
        String(a.paid),
        a.status,
        a.note,
        a.createdBy,
        a.saleDate ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertSalesInvoiceItem(
    tx: PoolClient,
    item: {
      invoiceId: string;
      productId: string | null;
      quantity: number;
      unitPrice: number;
      taxRate: number;
      taxAmount: number;
      total: number;
      batchId?: string | null;
      batchNumber?: string | null;
      uomId?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_invoice_lines
         (invoice_id, product_id, quantity, unit_price, tax_rate, tax_amount, total, batch_id, batch_number, uom_id)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::uuid, $9, $10::uuid)
       RETURNING id::text AS id`,
      [
        item.invoiceId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.taxRate),
        String(item.taxAmount),
        String(item.total),
        item.batchId ?? null,
        item.batchNumber ?? null,
        item.uomId ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertCustomerLedgerEntry(
    tx: PoolClient,
    args: {
      customerId: string;
      entryType: string;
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
       VALUES ($1::uuid, $2::public.customer_ledger_entry_type, $3::numeric, $4::uuid, $5,
               $6, $7::uuid, $8, $9::uuid, coalesce($10::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.customerId,
        args.entryType,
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

  async insertCustomerPaymentSplit(
    tx: PoolClient,
    split: {
      customerId: string;
      invoiceId: string;
      paymentMethod: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      amount: number;
      reference: string | null;
      createdBy: string;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_payment_splits
         (customer_id, invoice_id, payment_method, payment_method_id, cashbox_id, bank_account_id,
          amount, reference, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid,
               $7::numeric, $8, $9::uuid)
       RETURNING id::text AS id`,
      [
        split.customerId,
        split.invoiceId,
        split.paymentMethod,
        split.paymentMethodId,
        split.cashboxId,
        split.bankAccountId,
        String(split.amount),
        split.reference,
        split.createdBy,
      ],
    );
    return rows[0].id;
  }

  async customerCreditLimitAllows(
    tx: PoolClient,
    customerId: string,
    incrementalDebit: number,
  ): Promise<{ allowed: boolean; currentBalance: number; creditLimit: number }> {
    const pool = this.pgService.getPool();
    const { rows } = await pool.query<{
      credit_limit: string | null;
      balance: string | null;
    }>(
      `SELECT coalesce(c.credit_limit, 0) AS credit_limit,
              coalesce(c.balance, 0) AS balance
         FROM public.customers c WHERE c.id = $1`,
      [customerId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("customer", customerId);
    const limit = Number(row.credit_limit);
    const current = Number(row.balance);
    if (limit <= 0) return { allowed: true, currentBalance: current, creditLimit: limit };
    const allowed = current + incrementalDebit <= limit;
    return { allowed, currentBalance: current, creditLimit: limit };
  }

  async recalculateCustomerBalance(tx: PoolClient, customerId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT public.recalculate_customer_balance($1) AS balance",
      [customerId],
    );
    return rows[0]?.balance !== null ? Number(rows[0].balance) : 0;
  }

  async customerBalanceLock(tx: PoolClient, customerId: string): Promise<void> {
    await tx.query("SELECT public.customer_balance_lock($1)", [customerId]);
  }

  async nextSalesReturnNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('sales_return') AS n",
    );
    return rows[0].n;
  }

  async insertSalesReturn(
    tx: PoolClient,
    args: {
      returnNumber: string;
      invoiceId: string | null;
      customerId: string | null;
      warehouseId: string;
      refundMethod: string;
      total: number;
      refundAmount: number;
      creditAmount: number;
      note: string | null;
      createdBy: string;
      returnDate?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_returns
         (return_number, invoice_id, customer_id, warehouse_id, refund_method,
          total, refund_amount, credit_amount, note, created_by, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
               $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid,
               coalesce($11::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.returnNumber,
        args.invoiceId,
        args.customerId,
        args.warehouseId,
        args.refundMethod,
        String(args.total),
        String(args.refundAmount),
        String(args.creditAmount),
        args.note,
        args.createdBy,
        args.returnDate ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertSalesReturnItem(
    tx: PoolClient,
    item: {
      returnId: string;
      invoiceItemId: string | null;
      productId: string;
      quantity: number;
      unitPrice: number;
      total: number;
      uomId?: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.sales_return_lines
         (return_id, invoice_line_id, product_id, quantity, unit_price, total, uom_id)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::numeric, $7::uuid)`,
      [
        item.returnId,
        item.invoiceItemId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.total),
        item.uomId ?? null,
      ],
    );
  }

  async insertLoyaltyTransaction(
    tx: PoolClient,
    customerId: string,
    points: number,
    kind: string,
    note: string | null,
    createdBy: string,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.loyalty_points_ledger
         (customer_id, points, transaction_type, notes, created_by)
       VALUES ($1::uuid, $2::int, $3, $4, $5::uuid)
       RETURNING id::text AS id`,
      [customerId, points, kind, note, createdBy],
    );
    return rows[0].id;
  }

  async applyLoyaltyPoints(
    tx: PoolClient,
    customerId: string,
    signedPoints: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.customers
          SET loyalty_points = GREATEST(0, coalesce(loyalty_points, 0) + $2::int),
              updated_at = now()
        WHERE id = $1::uuid`,
      [customerId, signedPoints],
    );
  }
}
