import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";

export interface InsertPurchaseArgs {
  invoiceNumber: string;
  supplierId: string;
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
}

@Injectable()
export class PurchasingRepository {
  async nextPurchaseNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('purchase_invoice') AS n",
    );
    return rows[0].n;
  }

  async insertPurchaseInvoice(tx: PoolClient, a: InsertPurchaseArgs): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoices
         (invoice_number, supplier_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
          payment_method_id, subtotal, tax, discount, total, paid, status, note, created_by)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
               $7, $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::numeric,
               $13, $14, $15::uuid)
       RETURNING id::text AS id`,
      [
        a.invoiceNumber,
        a.supplierId,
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
      ],
    );
    return rows[0].id;
  }

  async insertPurchaseInvoiceItem(
    tx: PoolClient,
    item: {
      invoiceId: string;
      productId: string | null;
      quantity: number;
      unitCost: number;
      taxRate: number;
      taxAmount: number;
      total: number;
      batchNumber?: string | null;
      expiryDate?: string | null;
      uomId?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoice_lines
         (invoice_id, product_id, quantity, unit_cost, tax_rate, tax_amount, total, batch_number, expiry_date, uom_id)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8, $9::date, $10::uuid)
       RETURNING id::text AS id`,
      [
        item.invoiceId,
        item.productId,
        String(item.quantity),
        String(item.unitCost),
        String(item.taxRate),
        String(item.taxAmount),
        String(item.total),
        item.batchNumber ?? null,
        item.expiryDate ?? null,
        item.uomId ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertSupplierLedgerEntry(
    tx: PoolClient,
    args: {
      supplierId: string;
      entryType: string;
      amount: number;
      referenceId: string;
      notes: string | null;
      createdAt?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.supplier_ledger
         (supplier_id, entry_type, amount, reference_id, notes, created_at)
       VALUES ($1::uuid, $2, $3::numeric, $4::uuid, $5, coalesce($6::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.supplierId,
        args.entryType,
        String(args.amount),
        args.referenceId,
        args.notes,
        args.createdAt ?? null,
      ],
    );
    return rows[0].id;
  }

  async addSupplierBalance(tx: PoolClient, supplierId: string, amount: number): Promise<void> {
    await tx.query(
      `UPDATE public.suppliers
          SET current_balance = current_balance + $2::numeric, updated_at = now()
        WHERE id = $1::uuid`,
      [supplierId, String(amount)],
    );
  }

  async subtractSupplierBalance(tx: PoolClient, supplierId: string, amount: number): Promise<void> {
    await tx.query(
      `UPDATE public.suppliers
          SET current_balance = current_balance - $2::numeric, updated_at = now()
        WHERE id = $1::uuid`,
      [supplierId, String(amount)],
    );
  }

  async nextPurchaseReturnNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('purchase_return') AS n",
    );
    return rows[0].n;
  }

  async insertPurchaseReturn(
    tx: PoolClient,
    args: {
      returnNumber: string;
      invoiceId: string | null;
      supplierId: string;
      warehouseId: string;
      refundMethod: string;
      total: number;
      note: string | null;
      createdBy: string;
      returnDate?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_returns
         (return_number, invoice_id, supplier_id, warehouse_id, refund_method,
          total, note, created_by, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
               $6::numeric, $7, $8::uuid, coalesce($9::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.returnNumber,
        args.invoiceId,
        args.supplierId,
        args.warehouseId,
        args.refundMethod,
        String(args.total),
        args.note,
        args.createdBy,
        args.returnDate ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertPurchaseReturnItem(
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
      `INSERT INTO public.purchase_return_lines
         (return_id, invoice_line_id, product_id, quantity, unit_cost, total, uom_id)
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
}
