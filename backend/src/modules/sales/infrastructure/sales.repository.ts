import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { NotFoundError } from "../../../core/errors/domain-error";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

import { PgService } from "../../../core/database/pg.service";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";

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

  /**
   * تحليل سطر بيع عبر دالة القاعدة resolve_sale_line (عقد السطر):
   * lineType (STOCKED_GOOD/SERVICE/…) و stockEffect (STOCK_ISSUE/NONE) مصدرهما القاعدة لا الواجهة.
   */
  async resolveSaleLine(
    tx: PoolClient,
    line: {
      productId?: string | null;
      quantity: number;
      isService?: boolean;
      name?: string | null;
    },
  ): Promise<ResolvedSaleLine> {
    const { rows } = await tx.query<{
      o_product_id: string | null;
      o_quantity: number | null;
      o_line_type: string | null;
      o_stock_effect: string | null;
      o_service_name: string | null;
    }>("SELECT * FROM public.resolve_sale_line($1::jsonb)", [
      JSON.stringify({
        product_id: line.productId ?? null,
        quantity: line.quantity,
        is_service: line.isService ?? false,
        name: line.name ?? null,
      }),
    ]);
    const r = rows[0];
    return {
      productId: r?.o_product_id ?? null,
      quantity: line.quantity,
      lineType: r?.o_line_type ?? "AD_HOC_SERVICE",
      stockEffect: r?.o_stock_effect ?? "NONE",
      serviceName: r?.o_service_name ?? null,
    };
  }

  async nextInvoiceNumber(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ n: string }>(
      "SELECT public.fn_next_document_number('sales_invoice') AS n",
    );
    return rows[0].n;
  }

  /** B1: جلب رقم فاتورة محفوظ حديثاً للعرض/الربط. */
  async getInvoiceNumber(tx: PoolClient, invoiceId: string): Promise<string | null> {
    const { rows } = await tx.query<{ invoice_number: string | null }>(
      "SELECT invoice_number FROM public.sales_invoices WHERE id = $1::uuid",
      [invoiceId],
    );
    return rows[0]?.invoice_number ?? null;
  }

  async insertSalesInvoice(tx: PoolClient, a: InsertInvoiceArgs): Promise<string> {
    // B6/P1-10: القيمة المخزّنة يجب أن تطابق نتيجة الحارس الموحّد في القاعدة
    // (مُشغّل trg_four_payment_methods_sales_invoice يقارن ويرفض عدم التطابق).
    const paymentMethod = await resolveWritablePaymentMethod(
      tx,
      a.paymentMethodId ?? a.paymentMethod,
      "sales",
    );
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
        resolveBusinessTimestamp(a.saleDate),
      ],
    );
    return rows[0].id;
  }

  /**
   * تطبيق الرصيد الدائن المسبق للعميل على الفاتورة بعد الإدراج
   * حتى لا يرفض مُشغّل sales_invoices_reject_paid_credit_insert الفاتورة الآجلة عند الإدراج.
   */
  async applyAdvanceToSalesInvoice(
    tx: PoolClient,
    invoiceId: string,
    advanceApplied: number,
  ): Promise<void> {
    await tx.query(
      `UPDATE public.sales_invoices
          SET paid = round(coalesce(paid, 0) + $2::numeric, 2)
        WHERE id = $1::uuid`,
      [invoiceId, String(advanceApplied)],
    );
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
      lineType?: string | null;
      stockEffect?: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_invoice_items
         (invoice_id, product_id, quantity, unit_price, tax, total, batch_id, batch_number, uom_id,
          line_type, stock_effect)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7::uuid, $8, $9::uuid,
               $10, $11)
       RETURNING id::text AS id`,
      [
        item.invoiceId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.taxAmount),
        String(item.total),
        item.batchId ?? null,
        item.batchNumber ?? null,
        item.uomId ?? null,
        item.lineType ?? null,
        item.stockEffect ?? null,
      ],
    );
    return rows[0].id;
  }

  async insertCustomerLedgerEntry(
    tx: PoolClient,
    args: {
      customerId: string;
      /** INVOICE = بيع آجل (debit) · PAYMENT = مرتجع مبيعات دائن (credit) · CUSTOMER_PAYMENT = دفعة عميل (credit) */
      entryType: string;
      amount: number;
      referenceId: string;
      referenceType: string;
      notes: string | null;
      createdAt?: string | null;
    },
  ): Promise<string> {
    const isDebit = args.entryType === "INVOICE";
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_ledger
              (customer_id, entry_type, reference_type, reference_id, note, occurred_at,
               debit, credit)
              VALUES ($1::uuid,
                    CASE WHEN $2::boolean THEN 'sale' ELSE
                      CASE WHEN $5::text = 'sales_return' THEN 'return' ELSE 'payment' END
                    END,
                    $5::text, $3::uuid, $4, coalesce($6::timestamptz, now()),
                    CASE WHEN $2::boolean THEN $7::numeric ELSE 0 END,
                    CASE WHEN $2::boolean THEN 0 ELSE $7::numeric END)
            RETURNING id::text AS id`,
      [
        args.customerId,
        isDebit,
        args.referenceId,
        args.notes,
        args.referenceType,
        resolveBusinessTimestamp(args.createdAt),
        String(args.amount),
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
    // B6/P1-10: مُشغّل customer_payment_splits سياقه 'customer_collection'.
    const method = await resolveWritablePaymentMethod(
      tx,
      split.paymentMethodId ?? split.paymentMethod,
      "customer_collection",
    );
    assertNotCreditTender(method, "قسط الدفع المجزأ");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.customer_payment_splits
         (customer_id, invoice_id, method, payment_method_id, cashbox_id, bank_account_id,
          amount, reference_no, created_by)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid,
               $7::numeric, $8, $9::uuid)
       RETURNING id::text AS id`,
      [
        split.customerId,
        split.invoiceId,
        method,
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
    const { rows } = await tx.query<{ recalc: string }>(
      "SELECT public.recalculate_customer_balance($1::uuid, NULL, 'recalculation')::text AS recalc",
      [customerId],
    );
    const parsed = JSON.parse(rows[0]?.recalc ?? "{}") as { corrected_balance?: number };
    return Number(parsed.corrected_balance ?? 0);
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
      subtotal: number;
      tax: number;
      total: number;
      note: string | null;
      createdBy: string;
      returnDate?: string | null;
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل sales_returns يقبل الائتمان كحالة "استرداد إلى رصيد"،
    // لكنه يرفض أي قيمة مخزّنة لا تطابق نتيجة الحل.
    const refundMethod = await resolveWritablePaymentMethod(tx, args.refundMethod, "sales_returns");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_returns
         (return_number, invoice_id, customer_id, warehouse_id, refund_method,
          subtotal, tax, total, note, created_by, created_at)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
             $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid,
             coalesce($11::timestamptz, now()))
       RETURNING id::text AS id`,
      [
        args.returnNumber,
        args.invoiceId,
        args.customerId,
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

  async insertSalesReturnItem(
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
      `INSERT INTO public.sales_return_items
         (return_id, invoice_item_id, product_id, quantity, unit_price, tax, total, uom_id)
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

  async insertLoyaltyTransaction(
    tx: PoolClient,
    customerId: string,
    points: number,
    kind: string,
    note: string | null,
    createdBy: string,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.loyalty_transactions
         (customer_id, points, kind, note, created_by)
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

  async paymentMethodLedgerAccount(tx: PoolClient, paymentMethodId: string): Promise<string | null> {
    const { rows } = await tx.query<{ code: string | null }>(
      "SELECT public.payment_method_ledger_account($1) AS code",
      [paymentMethodId],
    );
    return rows[0]?.code ?? null;
  }

  /**
   * تصنيف إيراد السطر حسب دور الصنف — مصدر واحد للحقيقة يتطابق مع خريطة المرتجع.
   * خدمة ⇒ 4311، ناتج جانبي ⇒ 4211، وإلا إيراد سلع ⇒ 4111.
   */
  async revenueAccountCodeForProduct(
    tx: PoolClient,
    productId: string | null,
  ): Promise<string> {
    if (!productId) return "4311"; // سطر خدمة حر (بلا صنف) — إيراد خدمات
    const { rows } = await tx.query<{ item_class: string | null; item_nature: string | null }>(
      "SELECT item_class::text, item_nature::text FROM public.products WHERE id = $1::uuid",
      [productId],
    );
    const itemClass = rows[0]?.item_class;
    const itemNature = rows[0]?.item_nature;
    if (itemNature === "SERVICE" || itemClass === "SERVICE") return "4311";
    if (itemClass === "BY_PRODUCT") return "4211";
    return "4111";
  }

  /**
   * تكلفة الوحدة الأصلية لصنف من فاتورة بيع معينة (من حركة الصرف الأصلية).
   * تُستخدم لتقييم استلام المرتجع بنفس تكلفة البيع الأولى بدل المتوسط اللحظي،
   * فيعود COGS المرتجع مطابقًا لما رُحّل أصلًا ولا يتشوه الهامش.
   */
  async originalSaleUnitCost(
    tx: PoolClient,
    invoiceId: string,
    productId: string,
  ): Promise<number | null> {
    const { rows } = await tx.query<{ unit_cost: string | null }>(
      `SELECT CASE WHEN sum(sm.quantity) < 0
                   THEN round(sum(sm.total_cost) / abs(sum(sm.quantity)), 4)::text
                   ELSE NULL END AS unit_cost
         FROM public.stock_movements sm
        WHERE sm.source_type = 'sales_invoice' AND sm.source_id = $1::uuid
          AND sm.product_id = $2::uuid
        HAVING sum(sm.total_cost) > 0 AND sum(sm.quantity) <> 0`,
      [invoiceId, productId],
    );
    const raw = rows[0]?.unit_cost;
    return raw != null ? Number(raw) : null;
  }

  /**
   * تكلفة البضاعة المباعة فعليًا لهذه الفاتورة، مجمّعة حسب حساب المخزون المناسب.
   *
   * يُقرأ من `stock_movements.total_cost` التي حسبها محرك المخزون لكل سطر صرف مخزني
   * (`source_type='sales_invoice' AND source_id=invoiceId`). هذا هو المصدر الصحيح الذي
   * كان محسوبًا ومُهملًا: القيد لم يكن يُنشأ منه إطلاقًا فيسخو المخزون ويرتفع الربح.
   *
   * الأصناف غير المخزنية (خدمات) لا تُنشئ حركة صرف أصلًا، فلا تظهر هنا — وهذا صحيح.
   */
  async getSalesCogsByInventoryAccount(
    tx: PoolClient,
    invoiceId: string,
  ): Promise<Array<{ accountCode: string; cost: number }>> {
    const { rows } = await tx.query<{ item_class: string | null; cost: string }>(
      `SELECT p.item_class::text,
              round(coalesce(sum(sm.total_cost), 0), 2)::text AS cost
         FROM public.stock_movements sm
         JOIN public.products p ON p.id = sm.product_id
        WHERE sm.source_type = 'sales_invoice' AND sm.source_id = $1::uuid
          AND sm.total_cost IS NOT NULL AND sm.total_cost > 0
        GROUP BY p.item_class`,
      [invoiceId],
    );
    const inventoryCodeFor = (itemClass: string | null): string => {
      switch (itemClass) {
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
    };
    return rows
      .map((r) => ({ accountCode: inventoryCodeFor(r.item_class), cost: Number(r.cost) }))
      .filter((r) => r.cost > 0);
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
