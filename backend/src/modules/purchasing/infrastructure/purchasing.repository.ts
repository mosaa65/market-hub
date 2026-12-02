import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { resolveWritablePaymentMethod } from "../../../core/database/payment-method-resolver";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";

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
  /** B5: تاريخ الفاتورة كما اختاره المستخدم — الافتراضي الآن (يحسب المُشغّل occurred_at منه). */
  invoiceDate?: string | null;
  /** هل ضريبة المدخلات قابلة للاسترداد؟ (افتراضي true). تُحفظ لتقرأها المرتجعات. */
  taxRecoverable?: boolean;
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
    // B6/P1-10: الحارس الموحّد — مُشغّل trg_four_payment_methods_purchase_invoice
    // يقارن القيمة المخزّنة بنتيجة الحل ويرفض عدم التطابق.
    const paymentMethod = await resolveWritablePaymentMethod(
      tx,
      a.paymentMethodId ?? a.paymentMethod,
      "purchases",
    );
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoices
         (invoice_number, supplier_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
          payment_method_id, subtotal, tax, discount, total, paid, status, note, created_by, created_at,
          tax_recoverable)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
               $7, $8::numeric, $9::numeric, $10::numeric, $11::numeric, $12::numeric,
               $13, $14, $15::uuid, coalesce($16::timestamptz, now()), $17)
       RETURNING id::text AS id`,
      [
        a.invoiceNumber,
        a.supplierId,
        a.warehouseId,
        paymentMethod,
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
        resolveBusinessTimestamp(a.invoiceDate),
        a.taxRecoverable !== false,
      ],
    );
    return rows[0].id;
  }

  async getSupplierBalanceForUpdate(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT coalesce(balance, 0)::text AS balance FROM public.suppliers WHERE id = $1::uuid FOR UPDATE",
      [supplierId],
    );
    return Number(rows[0]?.balance ?? 0);
  }

  async applyAdvanceToPurchaseInvoice(
    tx: PoolClient,
    invoiceId: string,
    advanceApplied: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.purchase_invoices
          SET paid = round(paid + $2::numeric, 2),
              advance_applied = round(coalesce(advance_applied, 0) + $2::numeric, 2),
              payment_status = public.derive_payment_status(round(paid + $2::numeric, 2), total),
              updated_at = now()
        WHERE id = $1::uuid`,
      [invoiceId, String(advanceApplied)],
    );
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
      allocatedAdditionalCost?: number;
      effectiveUnitCost?: number;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoice_items
         (invoice_id, product_id, quantity, unit_cost, tax, total, batch_number, expiry_date, uom_id, allocated_additional_cost, effective_unit_cost)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7, $8::date, $9::uuid, coalesce($10::numeric, 0), coalesce($11::numeric, $4::numeric))
       RETURNING id::text AS id`,
      [
        item.invoiceId,
        item.productId,
        String(item.quantity),
        String(item.unitCost),
        String(item.taxAmount),
        String(item.total),
        item.batchNumber ?? null,
        item.expiryDate ?? null,
        item.uomId ?? null,
        item.allocatedAdditionalCost != null ? String(item.allocatedAdditionalCost) : "0",
        item.effectiveUnitCost != null ? String(item.effectiveUnitCost) : String(item.unitCost),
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
         (supplier_id, entry_type, reference_type, reference_id, note, created_at,
          debit, credit)
       VALUES ($1::uuid,
               CASE WHEN $2::text = 'INVOICE' THEN 'payment' ELSE 'return' END,
               CASE WHEN $2::text = 'INVOICE' THEN 'purchase_invoice' ELSE 'purchase_return' END,
               $3::uuid, $4, coalesce($5::timestamptz, now()),
               CASE WHEN $2::text = 'INVOICE' THEN 0 ELSE $6::numeric END,
               CASE WHEN $2::text = 'INVOICE' THEN $6::numeric ELSE 0 END)
       RETURNING id::text AS id`,
      [
        args.supplierId,
        args.entryType,
        args.referenceId,
        args.notes,
        resolveBusinessTimestamp(args.createdAt),
        String(Math.abs(args.amount)),
      ],
    );
    return rows[0].id;
  }

  async addSupplierBalance(tx: PoolClient, supplierId: string, amount: number): Promise<void> {
    await this.recalculateSupplierBalance(tx, supplierId);
  }

  async subtractSupplierBalance(tx: PoolClient, supplierId: string, amount: number): Promise<void> {
    await this.recalculateSupplierBalance(tx, supplierId);
  }

  async recalculateSupplierBalance(tx: PoolClient, supplierId: string): Promise<number> {
    const { rows } = await tx.query<{ b: string }>(
      "SELECT public.recalculate_supplier_balance($1::uuid, 'recalculation')::text AS b",
      [supplierId],
    );
    return Number(rows[0]?.b ?? 0);
  }

  async insertPaymentSplit(
    tx: PoolClient,
    s: {
      documentId: string;
      method: string;
      amount: number;
      cashboxId: string | null;
      bankAccountId: string | null;
      paymentMethodId: string | null;
      reference: string | null;
      createdBy: string;
    },
  ): Promise<void> {
    // B6/P1-10: مُشغّل payment_splits سياقه 'document' → يُحلّ لـ 'purchases' لفاتورة الشراء.
    const method = await resolveWritablePaymentMethod(
      tx,
      s.paymentMethodId ?? s.method,
      "purchases",
    );
    await tx.query(
      `INSERT INTO public.payment_splits
         (document_type, document_id, method, amount, cashbox_id, bank_account_id,
          payment_method_id, reference, created_by)
       VALUES ('purchase_invoice', $1::uuid, $2, $3::numeric, $4::uuid, $5::uuid,
               $6, $7, $8::uuid)`,
      [
        s.documentId,
        method,
        String(s.amount),
        s.cashboxId,
        s.bankAccountId,
        s.paymentMethodId,
        s.reference,
        s.createdBy,
      ],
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
      subtotal: number;
      tax: number;
      total: number;
      note: string | null;
      createdBy: string;
      returnDate?: string | null;
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل purchase_returns يرفض عدم التطابق؛
    // الائتمان كحالة "استرداد إلى رصيد المورد" مسموح كقيمة مخزّنة.
    const refundMethod = await resolveWritablePaymentMethod(
      tx,
      args.refundMethod,
      "purchase_returns",
    );
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_returns
         (return_number, invoice_id, supplier_id, warehouse_id, refund_method,
          subtotal, tax, total, note, created_by, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
               $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid, coalesce($11::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.returnNumber,
        args.invoiceId,
        args.supplierId,
        args.warehouseId,
        refundMethod,
        String(args.subtotal),
        String(args.tax),
        String(args.total),
        args.note,
        args.createdBy,
        resolveBusinessTimestamp(args.returnDate),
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
      tax: number;
      total: number;
      uomId?: string | null;
    },
  ): Promise<void> {
    await tx.query(
      `INSERT INTO public.purchase_return_items
         (return_id, invoice_item_id, product_id, quantity, unit_cost, tax, total, uom_id)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::uuid)`,
      [
        item.returnId,
        item.invoiceItemId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.tax),
        String(item.total),
        item.uomId ?? null,
      ],
    );
  }

  async paymentMethodLedgerAccount(tx: PoolClient, paymentMethodId: string): Promise<string | null> {
    const { rows } = await tx.query<{ code: string | null }>(
      "SELECT public.payment_method_ledger_account($1) AS code",
      [paymentMethodId],
    );
    return rows[0]?.code ?? null;
  }

  /**
   * يحسم مدين السطر في المشتريات: مخزون أم مصروف؟
   *
   * كان كل سطر يُدين 1311 حتى الخدمات، فتُرسمل خدمة بيانها بلا كمية مخزون.
   * الآن: الخدمات والمواد غير المخزنية تُدين 5911 (مصروفات متنوعة) — وهو الحساب
   * المخصص في دليل الحسابات نفسه لـ«مصروف المشتريات غير المخزنية» — بدل رسملتها في المخزون.
   * والبضاعة والمادة الأولية والمنتج التام تُدين حساب المخزون المناسب.
   */
  async purchaseDebitAccountForProduct(
    tx: PoolClient,
    productId: string | null,
  ): Promise<string> {
    if (!productId) return "5911"; // سطر مصروف مباشر بلا صنف
    const { rows } = await tx.query<{
      item_class: string | null;
      item_nature: string | null;
      inventory_policy: string | null;
    }>(
      "SELECT item_class::text, item_nature::text, inventory_policy::text FROM public.products WHERE id = $1::uuid",
      [productId],
    );
    const r = rows[0];
    if (!r) return "5911";
    const isService = r.item_nature === "SERVICE" || r.item_class === "SERVICE";
    const isTracked = r.inventory_policy === "TRACKED";
    // خدمة أو صنف غير مخزني ⇒ مصروف، لا يلمس المخزون (5911 = مصروف مشتريات غير مخزنية).
    if (isService || !isTracked) return "5911";
    switch (r.item_class) {
      case "RAW_MATERIAL":
        return "1311";
      case "BY_PRODUCT":
        return "1314";
      case "PACKAGING":
        return "1315";
      case "FINISHED_GOOD":
      default:
        return "1313";
    }
  }

  async resolveVesselAccountCode(
    tx: PoolClient,
    opts: {
      paymentMethodId?: string | null;
      bankAccountId?: string | null;
      cashboxId?: string | null;
    },
  ): Promise<string> {
    if (opts.paymentMethodId) {
      const pmCode = await this.paymentMethodLedgerAccount(tx, opts.paymentMethodId);
      if (pmCode) return pmCode;
    }
    if (opts.bankAccountId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.company_bank_accounts b
           JOIN public.accounts a ON a.id = b.account_id
          WHERE b.id = $1::uuid AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.bankAccountId],
      );
      return rows[0]?.code ?? "1111";
    }
    if (opts.cashboxId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.cashboxes cb
           JOIN public.accounts a ON a.id = cb.account_id
          WHERE cb.id = $1::uuid AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.cashboxId],
      );
      return rows[0]?.code ?? "1101";
    }
    return "1101";
  }
}
