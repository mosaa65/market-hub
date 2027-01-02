import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { inventoryAccountCodeForClass } from "../../stock/domain/inventory-account";
import { BusinessRuleError, NotFoundError } from "../../../core/errors/domain-error";
import {
  resolveWritablePaymentMethod,
  assertNotCreditTender,
} from "../../../core/database/payment-method-resolver";

export function round2(value: number): number {
  const r = Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
  return value < 0 ? -r : r;
}

/**
 * تصنيف إيراد السطر حسب دور الصنف وطبيعته — مصدر واحد مشترك بين البيع والمرتجع (H3).
 * خدمة (item_nature أو item_class) ⇒ 4311، ناتج جانبي ⇒ 4211، وإلا إيراد سلع ⇒ 4111.
 */
export function revenueAccountCodeFromClassification(
  itemClass: string | null | undefined,
  itemNature: string | null | undefined,
): string {
  if (itemNature === "SERVICE" || itemClass === "SERVICE") return "4311";
  if (itemClass === "BY_PRODUCT") return "4211";
  return "4111";
}

import { PgService } from "../../../core/database/pg.service";
import {
  resolveBusinessDate,
  resolveBusinessTimestamp,
} from "../../../core/database/business-time";

let salesInvoiceDateColumnPresent: boolean | null = null;

async function hasSalesInvoiceDateColumn(tx: PoolClient): Promise<boolean> {
  if (salesInvoiceDateColumnPresent === true) return true;
  const { rows } = await tx.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'sales_invoices'
          AND column_name = 'invoice_date'
     ) AS present`,
  );
  const present = rows[0]?.present === true;
  if (present) salesInvoiceDateColumnPresent = true;
  return present;
}

export interface InsertInvoiceArgs {
  invoiceNumber: string;
  customerId: string | null;
  warehouseId: string;
  paymentMethod: string;
  cashboxId: string | null;
  bankAccountId: string | null;
  paymentMethodId: string | null;
  paymentReference?: string | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  paid: number;
  status: string;
  note: string | null;
  createdBy: string;
  saleDate?: string | null;
  /** عملة الفاتورة (ISO 4217). افتراضي العملة الأساسية. */
  currencyCode?: string | null;
  /** سعر الصرف المجمّد مقابل العملة الأساسية. افتراضي 1. */
  exchangeRate?: number | null;
  /** عملة الأساس وقت الإنشاء (Snapshot). */
  baseCurrencyCode?: string | null;
  /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
  companyId?: string | null;
}

export interface LineUomSnapshot {
  /** معامل تحويل وحدة السطر إلى وحدة الأساس (1 = وحدة الأساس). */
  factor: number;
  /** خطوة الكمية المسموحة لوحدة السطر. */
  increment: number;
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

  /**
   * لقطة تحويل وحدة السطر من القاعدة — المصدر الموثوق للمعامل (لا الواجهة).
   * يعيد null إذا لم يُرسل uomId أو كانت الوحدة غير مسجلة للصنف (تعامل كوحدة أساس).
   */
  /** أسماء الأصناف (من القائمة) التي سعر تكلفتها المسجل صفر أو فارغ — لا يُباع صنف بلا تكلفة. */
  async findZeroCostProducts(tx: PoolClient, productIds: string[]): Promise<string[]> {
    if (productIds.length === 0) return [];
    const { rows } = await tx.query<{ name: string }>(
      `SELECT coalesce(nullif(name_ar, ''), name) AS name
         FROM public.products
        WHERE id = ANY($1::uuid[]) AND coalesce(cost_price, 0) <= 0
          -- الخدمة لا تملك تكلفة مخزنية ولا تُخرج مخزونًا، فتُباع وتكلفتها صفر.
          AND NOT (
            is_service = true
            OR item_nature::text = 'SERVICE'
            OR coalesce(item_class::text, '') = 'SERVICE'
          )
        ORDER BY name`,
      [productIds],
    );
    return rows.map((r) => r.name);
  }

  async getLineUomSnapshot(
    tx: PoolClient,
    productId: string | null | undefined,
    uomId: string | null | undefined,
  ): Promise<LineUomSnapshot | null> {
    if (!productId || !uomId) return null;
    const { rows } = await tx.query<{
      factor: string;
      increment: string;
    }>(
      `SELECT factor_to_base::text AS factor, quantity_increment::text AS increment
         FROM public.product_uoms
        WHERE product_id = $1::uuid AND unit_id = $2::uuid AND is_active = true`,
      [productId, uomId],
    );
    const row = rows[0];
    if (!row) {
      // وحدة الأساس قد لا يكون لها سطر في product_uoms — معاملها 1.
      const { rows: baseRows } = await tx.query<{ ok: boolean }>(
        `SELECT true AS ok FROM public.products WHERE id = $1::uuid AND unit_id = $2::uuid`,
        [productId, uomId],
      );
      if (baseRows[0]?.ok) return null;
      // سابقًا كانت الوحدة غير المعروفة/الموقوفة تُعامل بمعامل 1 بصمت فيُخصم من
      // المخزون كمية خاطئة (كرتون يُخصم كحبة). الرفض أسلم من حركة مخزون خاطئة.
      throw new BusinessRuleError(
        "وحدة السطر غير مرتبطة بالصنف أو موقوفة؛ أعد اختيار الوحدة ثم احفظ مجددًا",
      );
    }
    const factor = Number(row.factor);
    if (!Number.isFinite(factor) || factor <= 0) {
      throw new BusinessRuleError("معامل تحويل وحدة السطر غير صالح");
    }
    return { factor, increment: Number(row.increment) || 1 };
  }

  /** العملة الأساسية للمنشأة من company_settings.currency (افتراضي YER). */
  async getBaseCurrency(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ currency: string | null }>(
      "SELECT currency FROM public.company_settings WHERE id = 1",
    );
    const raw = (rows[0]?.currency ?? "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(raw) ? raw : "YER";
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
      a.paymentMethod === "split" ? "split" : (a.paymentMethodId ?? a.paymentMethod),
      "sales",
    );
    const hasInvoiceDate = await hasSalesInvoiceDateColumn(tx);
    const { rows } = await tx.query<{ id: string }>(
      hasInvoiceDate
        ? `INSERT INTO public.sales_invoices
             (invoice_number, customer_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
              payment_method_id, payment_reference, subtotal, tax, discount, total, paid, status, note, created_by, created_at,
              currency_code, exchange_rate, base_currency_code, payment_status, company_id, invoice_date)
           VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
                   $7, $8, $9::numeric, $10::numeric, $11::numeric, $12::numeric, $13::numeric,
                   $14, $15, $16::uuid,
                   coalesce($17::timestamptz, now()),
                   coalesce($18::char(3), 'YER'), coalesce($19::numeric, 1), coalesce($20::char(3), 'YER'),
                   public.derive_payment_status($13::numeric, $12::numeric), $21::uuid, $22::date)
           RETURNING id::text AS id`
        : `INSERT INTO public.sales_invoices
             (invoice_number, customer_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
              payment_method_id, payment_reference, subtotal, tax, discount, total, paid, status, note, created_by, created_at,
              currency_code, exchange_rate, base_currency_code, payment_status, company_id)
           VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
                   $7, $8, $9::numeric, $10::numeric, $11::numeric, $12::numeric, $13::numeric,
                   $14, $15, $16::uuid,
                   coalesce($17::timestamptz, now()),
                   coalesce($18::char(3), 'YER'), coalesce($19::numeric, 1), coalesce($20::char(3), 'YER'),
                   public.derive_payment_status($13::numeric, $12::numeric), $21::uuid)
           RETURNING id::text AS id`,
      [
        a.invoiceNumber,
        a.customerId,
        a.warehouseId,
        paymentMethod,
        a.cashboxId,
        a.bankAccountId,
        a.paymentMethod === "split" ? null : a.paymentMethodId,
        a.paymentReference ?? null,
        String(a.subtotal),
        String(a.tax),
        String(a.discount),
        String(a.total),
        String(a.paid),
        a.status,
        a.note,
        a.createdBy,
        resolveBusinessTimestamp(a.saleDate),
        a.currencyCode ?? null,
        a.exchangeRate ?? 1,
        a.baseCurrencyCode ?? null,
        a.companyId ?? null,
        ...(hasInvoiceDate ? [resolveBusinessDate(a.saleDate)] : []),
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
          SET paid = round(coalesce(paid, 0) + $2::numeric, 2),
              advance_applied = round(coalesce(advance_applied, 0) + $2::numeric, 2),
              payment_status = public.derive_payment_status(
                round(coalesce(paid, 0) + $2::numeric, 2),
                total
              ),
              updated_at = now()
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
      /** اللقطة التاريخية لوحدة السطر (كما أدخلها المستخدم مقابل وحدة الأساس). */
      enteredQuantity?: number | null;
      baseQuantity?: number | null;
      uomConversionFactor?: number | null;
      enteredUnitPrice?: number | null;
      uomQuantityIncrement?: number | null;
      lineType?: string | null;
      stockEffect?: string | null;
      description?: string | null;
      /** عملة الفاتورة وسعرها المجمّد (لحفظ الأصل). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      /** سعر الوحدة الأصلي بالعملة الأجنبية (اختياري). */
      originalUnitPrice?: number | null;
      /** الإجمالي الأصلي بالعملة الأجنبية (اختياري). */
      originalTotal?: number | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_invoice_items
          (invoice_id, product_id, quantity, unit_price, tax, total, batch_id, batch_number, uom_id,
              line_type, stock_effect, description,
              entered_quantity, base_quantity, uom_conversion_factor, entered_unit_price, uom_quantity_increment,
              currency_code, exchange_rate, original_unit_price, original_total)
          VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7::uuid, $8, $9::uuid,
                  $10, $11, $12, $13::numeric, $14::numeric, $15::numeric, $16::numeric, $17::numeric,
                  coalesce($18::char(3), 'YER'), coalesce($19::numeric, 1), $20::numeric, $21::numeric)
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
        item.description ?? null,
        item.enteredQuantity != null ? String(item.enteredQuantity) : null,
        item.baseQuantity != null ? String(item.baseQuantity) : null,
        item.uomConversionFactor != null ? String(item.uomConversionFactor) : null,
        item.enteredUnitPrice != null ? String(item.enteredUnitPrice) : null,
        item.uomQuantityIncrement != null ? String(item.uomQuantityIncrement) : null,
        item.currencyCode ?? null,
        item.exchangeRate ?? 1,
        item.originalUnitPrice != null ? String(item.originalUnitPrice) : null,
        item.originalTotal != null ? String(item.originalTotal) : null,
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
      customerId: string | null;
      invoiceId: string;
      paymentMethod: string;
      paymentMethodId: string | null;
      cashboxId: string | null;
      bankAccountId: string | null;
      amount: number;
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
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
          amount, reference_no, created_by, currency_code, exchange_rate, original_amount)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::uuid,
               $7::numeric, $8, $9::uuid, coalesce($10::char(3), 'YER'),
               coalesce($11::numeric, 1), $12::numeric)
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
        split.currencyCode ?? null,
        split.exchangeRate ?? 1,
        split.originalAmount != null ? String(split.originalAmount) : null,
      ],
    );
    return rows[0].id;
  }

  /**
   * Credit-limit check for a debt about to be booked on a customer.
   *
   * `balanceBeforeEdit` is set only when an existing invoice of THIS customer is
   * being edited (and its old ledger rows were already reversed). An edit that
   * leaves the customer owing no more than before the edit is always allowed —
   * even above the limit — because reducing or keeping a debt is never what the
   * limit protects against. Mirrors `creditLimitAllows` in the web app.
   */
  async customerCreditLimitAllows(
    tx: PoolClient,
    customerId: string,
    incrementalDebit: number,
    opts: { balanceBeforeEdit?: number | null } = {},
  ): Promise<{
    allowed: boolean;
    currentBalance: number;
    creditLimit: number;
    projectedBalance: number;
  }> {
    const { rows } = await tx.query<{
      credit_limit: string | null;
      balance: string | null;
    }>(
      `SELECT coalesce(c.credit_limit, 0) AS credit_limit,
              coalesce(c.balance, 0) AS balance
         FROM public.customers c WHERE c.id = $1::uuid`,
      [customerId],
    );
    const row = rows[0];
    if (!row) throw new NotFoundError("customer", customerId);
    const limit = Number(row.credit_limit);
    const current = Number(row.balance);
    const projected = Math.round((current + incrementalDebit) * 100) / 100;
    if (limit <= 0) {
      return {
        allowed: true,
        currentBalance: current,
        creditLimit: limit,
        projectedBalance: projected,
      };
    }
    const withinLimit = projected <= limit + 0.005;
    const notWorseThanBefore =
      opts.balanceBeforeEdit !== null &&
      opts.balanceBeforeEdit !== undefined &&
      projected <= Math.round(opts.balanceBeforeEdit * 100) / 100 + 0.005;
    return {
      allowed: withinLimit || notWorseThanBefore,
      currentBalance: current,
      creditLimit: limit,
      projectedBalance: projected,
    };
  }

  /** Current stored balance of a customer (0 when missing). */
  async getCustomerBalance(tx: PoolClient, customerId: string): Promise<number> {
    const { rows } = await tx.query<{ balance: string | null }>(
      "SELECT coalesce(balance, 0)::text AS balance FROM public.customers WHERE id = $1::uuid",
      [customerId],
    );
    return Math.round(Number(rows[0]?.balance ?? 0) * 100) / 100;
  }

  /** Net debit (debit − credit) a sales invoice currently leaves on a customer's ledger. */
  async getInvoiceNetCustomerLedgerDebit(
    tx: PoolClient,
    invoiceId: string,
    customerId: string | null,
  ): Promise<number> {
    if (!invoiceId || !customerId) return 0;
    const { rows } = await tx.query<{ net_debit: string }>(
      `SELECT coalesce(sum(debit - credit), 0)::text AS net_debit
         FROM public.customer_ledger
        WHERE reference_type = 'sales_invoice'
          AND reference_id = $1::uuid
          AND customer_id = $2::uuid`,
      [invoiceId, customerId],
    );
    return Math.round(Number(rows[0]?.net_debit ?? 0) * 100) / 100;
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
      partySettledAmount?: number | null;
      cashRefundAmount?: number | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      /** عملة المرتجع وسعره المجمّد (يرثهما من الفاتورة الأصلية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
      companyId?: string | null;
    },
  ): Promise<string> {
    // B6/P1-10: الحارس الموحّد — مُشغّل sales_returns يقبل الائتمان كحالة "استرداد إلى رصيد"،
    // لكنه يرفض أي قيمة مخزّنة لا تطابق نتيجة الحل.
    const refundMethod = await resolveWritablePaymentMethod(tx, args.refundMethod, "sales_returns");
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.sales_returns
         (return_number, invoice_id, customer_id, warehouse_id, refund_method,
          subtotal, tax, total, note, created_by, created_at,
          party_settled_amount, cash_refund_amount, cashbox_id, bank_account_id, payment_reference,
          currency_code, exchange_rate, base_currency_code, company_id)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
             $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid,
             coalesce($11::timestamptz, now()),
               $12::numeric, $13::numeric, $14::uuid, $15::uuid, $16,
               coalesce($17::char(3), 'YER'), coalesce($18::numeric, 1),
               coalesce($17::char(3), 'YER'), $19::uuid)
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
        args.partySettledAmount == null ? null : String(args.partySettledAmount),
        args.cashRefundAmount == null ? null : String(args.cashRefundAmount),
        args.cashboxId ?? null,
        args.bankAccountId ?? null,
        args.paymentReference ?? null,
        args.currencyCode ?? null,
        args.exchangeRate ?? 1,
        args.companyId ?? null,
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
      /** عملة المرتجع وسعره المجمّد (يرثهما من الفاتورة الأصلية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
    },
  ): Promise<void> {
    const rate = item.exchangeRate != null && item.exchangeRate > 0 ? item.exchangeRate : 1;
    const originalUnitPrice = rate === 1 ? item.unitPrice : round2(item.unitPrice / rate);
    const originalTotal = rate === 1 ? item.total : round2(item.total / rate);
    await tx.query(
      `INSERT INTO public.sales_return_items
         (return_id, invoice_item_id, product_id, quantity, unit_price, tax, total, uom_id,
          currency_code, exchange_rate, original_unit_price, original_total)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::uuid,
               coalesce($9::char(3), 'YER'), coalesce($10::numeric, 1), $11::numeric, $12::numeric)`,
      [
        item.returnId,
        item.invoiceItemId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.tax),
        String(item.total),
        item.uomId ?? null,
        item.currencyCode ?? null,
        rate,
        String(originalUnitPrice),
        String(originalTotal),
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

  async paymentMethodLedgerAccount(
    tx: PoolClient,
    paymentMethodId: string,
  ): Promise<string | null> {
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
  async revenueAccountCodeForProduct(tx: PoolClient, productId: string | null): Promise<string> {
    if (!productId) return "4311"; // سطر خدمة حر (بلا صنف) — إيراد خدمات
    const { rows } = await tx.query<{ item_class: string | null; item_nature: string | null }>(
      "SELECT item_class::text, item_nature::text FROM public.products WHERE id = $1::uuid",
      [productId],
    );
    return revenueAccountCodeFromClassification(rows[0]?.item_class, rows[0]?.item_nature);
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
                   THEN round(sum(sm.total_cost) / abs(sum(sm.quantity)), 9)::text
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
    return rows
      .map((r) => ({
        accountCode: inventoryAccountCodeForClass(r.item_class),
        cost: Number(r.cost),
      }))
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
    // الحساب المرتبط بالوعاء المختار صراحةً يتقدم على الحساب العام لطريقة الدفع.
    if (opts.bankAccountId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.company_bank_accounts b
           JOIN public.accounts a ON a.id = b.account_id
          WHERE b.id = $1::uuid AND b.is_active AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.bankAccountId],
      );
      if (!rows[0]?.code) {
        throw new BusinessRuleError(
          "الحساب البنكي / المحفظة المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return rows[0].code;
    }
    if (opts.cashboxId) {
      const { rows } = await tx.query<{ code: string }>(
        `SELECT a.code
           FROM public.cashboxes cb
           JOIN public.accounts a ON a.id = cb.account_id
          WHERE cb.id = $1::uuid AND cb.is_active AND a.is_active AND a.is_postable
          LIMIT 1`,
        [opts.cashboxId],
      );
      if (!rows[0]?.code) {
        throw new BusinessRuleError(
          "الصندوق المختار غير نشط أو غير مربوط بحساب محاسبي قابل للترحيل",
        );
      }
      return rows[0].code;
    }
    if (opts.paymentMethodId) {
      const pmCode = await this.paymentMethodLedgerAccount(tx, opts.paymentMethodId);
      if (pmCode) return pmCode;
    }
    return "1101";
  }

  /**
   * جميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية) متعددة العملات ولا تفرض عملة ثابتة.
   */
  async resolveVesselCurrency(
    _tx: PoolClient,
    _opts: { cashboxId?: string | null; bankAccountId?: string | null },
  ): Promise<string | null> {
    return null;
  }

  async lockSalesInvoiceForEdit(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      customer_id: string | null;
      warehouse_id: string;
      status: string;
      payment_status: string;
      subtotal: string;
      discount: string;
      tax: string;
      total: string;
      paid: string;
      advance_applied: string;
      payment_method: string;
      cashbox_id: string | null;
      bank_account_id: string | null;
      payment_method_id: string | null;
      payment_reference: string | null;
      note: string | null;
      created_at: string;
      sale_date: string;
      /** بند 14.6/المرحلة 7: عملة الفاتورة وسعرها المجمّد (لتحرير فاتورة أجنبية). */
      currency_code: string | null;
      exchange_rate: string | null;
      base_currency_code: string | null;
      revision_count: number;
      last_edited_at: string | null;
      last_edited_by: string | null;
      last_edit_reason: string | null;
      /** اسم عابر على مستند الجهة النقدية (قبل الترحيل: null). */
      walk_in_name: string | null;
    }>(
      `SELECT id::text, invoice_number, customer_id::text, warehouse_id::text,
              status::text, payment_status::text,
              subtotal::text, discount::text, tax::text, total::text, paid::text,
              coalesce(advance_applied, 0)::text AS advance_applied,
              payment_method::text, cashbox_id::text, bank_account_id::text,
              payment_method_id, payment_reference, note,
              created_at::text,
              coalesce(to_jsonb(sales_invoices) ->> 'invoice_date', (created_at AT TIME ZONE 'Asia/Aden')::date::text) AS sale_date,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate,
              base_currency_code::text AS base_currency_code,
              coalesce(revision_count, 1) AS revision_count,
              last_edited_at::text, last_edited_by::text, last_edit_reason,
              (to_jsonb(sales_invoices) ->> 'walk_in_name') AS walk_in_name
         FROM public.sales_invoices
        WHERE id = $1::uuid
        FOR UPDATE`,
      [invoiceId],
    );
    return rows[0] ?? null;
  }

  async getSalesInvoiceItemsSnapshot(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      product_id: string | null;
      quantity: string;
      entered_quantity: string | null;
      unit_price: string;
      entered_unit_price: string | null;
      discount: string;
      tax: string;
      total: string;
      description: string | null;
      line_type: string | null;
      stock_effect: string | null;
      uom_id: string | null;
      batch_id: string | null;
      batch_number: string | null;
      product_name: string | null;
      product_name_ar: string | null;
      sku: string | null;
      tax_rate: string | null;
      uom_label: string | null;
    }>(
      `SELECT sii.id::text, sii.product_id::text, sii.quantity::text,
              sii.entered_quantity::text, sii.unit_price::text, sii.entered_unit_price::text,
              sii.discount::text, sii.tax::text, sii.total::text,
              sii.description, sii.line_type, sii.stock_effect,
              sii.uom_id::text, sii.batch_id::text, sii.batch_number,
              p.name AS product_name, p.name_ar AS product_name_ar, p.sku,
              p.tax_rate::text,
              coalesce(u.name_ar, u.name) AS uom_label
         FROM public.sales_invoice_items sii
         LEFT JOIN public.products p ON p.id = sii.product_id
         LEFT JOIN public.units u ON u.id = sii.uom_id
        WHERE sii.invoice_id = $1::uuid
        ORDER BY sii.id ASC`,
      [invoiceId],
    );
    return rows;
  }

  async getSalesPaymentSplitsSnapshot(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      method: string;
      payment_method_id: string | null;
      cashbox_id: string | null;
      bank_account_id: string | null;
      amount: string;
      reference_no: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
      original_amount: string | null;
    }>(
      `SELECT id::text, method::text, payment_method_id, cashbox_id::text, bank_account_id::text,
              amount::text, reference_no,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate,
              original_amount::text AS original_amount
         FROM public.customer_payment_splits
        WHERE invoice_id = $1::uuid
          AND payment_id IS NULL
        ORDER BY id ASC`,
      [invoiceId],
    );
    return rows;
  }

  async checkSalesInvoiceBlockers(
    tx: PoolClient,
    invoiceId: string,
    header: { status: string; sale_date: string },
  ): Promise<string[]> {
    const blockers: string[] = [];

    if (["draft", "cancelled", "returned"].includes(header.status)) {
      blockers.push("لا يمكن تعديل فاتورة مسودة أو ملغاة أو مرتجعة");
    }

    const { rows: periodRows } = await tx.query<{ status: string | null }>(
      `SELECT status::text FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
      [header.sale_date],
    );
    if (periodRows[0]?.status === "CLOSED") {
      blockers.push(`الفترة المالية لتاريخ الفاتورة (${header.sale_date}) مقفلة`);
    }

    const [
      returnsRes,
      allocRes,
      directPayRes,
      openingCreditRes,
      chequesRes,
      millingRes,
      millingOpRes,
      loyaltyRes,
    ] = await Promise.all([
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.sales_returns WHERE invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_payment_allocations WHERE invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_payments WHERE invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.customer_opening_credit_allocations WHERE invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.cheques_register WHERE invoice_id = $1::uuid AND status <> 'CANCELLED'",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.milling_service_documents WHERE sales_invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.milling_operation_invoices WHERE sales_invoice_id = $1::uuid AND reversed_at IS NULL",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.loyalty_transactions WHERE reference_type = 'sales_invoice' AND reference_id = $1::uuid",
        [invoiceId],
      ),
    ]);

    if (Number(returnsRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("توجد مرتجعات مبيعات مسجلة على هذه الفاتورة");
    }
    if (
      Number(allocRes.rows[0]?.cnt ?? 0) > 0 ||
      Number(directPayRes.rows[0]?.cnt ?? 0) > 0 ||
      Number(openingCreditRes.rows[0]?.cnt ?? 0) > 0
    ) {
      blockers.push("توجد سندات قبض أو تخصيصات سداد مرتبطة بهذه الفاتورة");
    }
    if (Number(chequesRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("يوجد شيك مسجل ومرتبط بهذه الفاتورة");
    }
    if (Number(millingRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("الفاتورة مرتبطة بمستند خدمة طحن");
    }
    if (Number(millingOpRes.rows[0]?.cnt ?? 0) > 0) {
      // يطابق MILLING_OPERATION_INVOICE_BLOCKER في MillingService
      blockers.push("الفاتورة مرتبطة بعملية طحن");
    }
    if (Number(loyaltyRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("توجد حركات نقاط ولاء مرتبطة بهذه الفاتورة");
    }

    return blockers;
  }

  async getLinkedMillingDocumentByInvoiceId(
    tx: PoolClient,
    invoiceId: string,
  ): Promise<{ id: string; documentNumber: string; status: string } | null> {
    const { rows } = await tx.query<{
      id: string;
      document_number: string;
      status: string;
    }>(
      `SELECT id::text, document_number, status::text
         FROM public.milling_service_documents
        WHERE sales_invoice_id = $1::uuid
        LIMIT 1`,
      [invoiceId],
    );
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      documentNumber: rows[0].document_number,
      status: rows[0].status,
    };
  }

  async restoreSalesBatchesAndDeleteItems(tx: PoolClient, invoiceId: string): Promise<void> {
    const { rows: allocs } = await tx.query<{
      batch_id: string;
      quantity: string;
    }>(
      `SELECT a.batch_id::text, a.quantity::text
         FROM public.sales_invoice_item_batch_allocations a
         JOIN public.sales_invoice_items sii ON sii.id = a.sales_invoice_item_id
         JOIN public.product_batches pb ON pb.id = a.batch_id
        WHERE sii.invoice_id = $1::uuid
        FOR UPDATE OF pb`,
      [invoiceId],
    );

    for (const alloc of allocs) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = round(quantity + $2::numeric, 3),
                updated_at = now()
          WHERE id = $1::uuid`,
        [alloc.batch_id, alloc.quantity],
      );
    }

    await tx.query(
      `DELETE FROM public.sales_invoice_item_batch_allocations a
        USING public.sales_invoice_items sii
        WHERE a.sales_invoice_item_id = sii.id
          AND sii.invoice_id = $1::uuid`,
      [invoiceId],
    );

    await tx.query("DELETE FROM public.sales_invoice_items WHERE invoice_id = $1::uuid", [
      invoiceId,
    ]);
  }

  async getActiveSalesMovementsToReverse(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      product_id: string;
      warehouse_id: string;
      signed_qty: string;
      avg_unit_cost: string | null;
    }>(
      `SELECT sm.product_id::text,
              sm.warehouse_id::text,
              sum(sm.quantity)::text AS signed_qty,
              CASE WHEN sum(sm.quantity) <> 0 AND sum(coalesce(sm.total_cost, 0)) > 0
                   THEN round(sum(coalesce(sm.total_cost, 0)) / abs(sum(sm.quantity)), 4)::text
                   ELSE NULL END AS avg_unit_cost
         FROM public.stock_movements sm
        WHERE sm.source_type = 'sales_invoice'
          AND sm.source_id = $1::uuid
        GROUP BY sm.product_id, sm.warehouse_id
       HAVING sum(sm.quantity) <> 0`,
      [invoiceId],
    );
    return rows;
  }

  async markSalesMovementsSuperseded(tx: PoolClient, invoiceId: string): Promise<void> {
    await tx.query("SELECT set_config('app.stock_engine', 'on', true)");
    try {
      await tx.query(
        `UPDATE public.stock_movements
            SET source_type = 'sales_invoice_superseded'
          WHERE source_type = 'sales_invoice'
            AND source_id = $1::uuid`,
        [invoiceId],
      );
    } finally {
      await tx.query("SELECT set_config('app.stock_engine', 'off', true)");
    }
  }

  async reverseSalesCustomerLedger(
    tx: PoolClient,
    invoiceId: string,
    customerId: string | null,
    invoiceNumber: string,
    revisionNumber: number,
    editReason: string,
  ): Promise<void> {
    if (!customerId) return;
    const { rows } = await tx.query<{ total_debit: string; total_credit: string }>(
      `SELECT coalesce(sum(debit), 0)::text AS total_debit,
              coalesce(sum(credit), 0)::text AS total_credit
         FROM public.customer_ledger
        WHERE reference_type = 'sales_invoice'
          AND reference_id = $1::uuid
          AND customer_id = $2::uuid`,
      [invoiceId, customerId],
    );
    const net = round2(Number(rows[0]?.total_debit ?? 0) - Number(rows[0]?.total_credit ?? 0));
    if (Math.abs(net) <= 0.004) return;

    await tx.query(
      `INSERT INTO public.customer_ledger
         (customer_id, entry_type, reference_type, reference_id, note, occurred_at, debit, credit, source_key)
       VALUES ($1::uuid, 'adjustment', 'sales_invoice', $2::uuid, $3, now(), $4::numeric, $5::numeric, $6)`,
      [
        customerId,
        invoiceId,
        `عكس أثر تعديل فاتورة بيع ${invoiceNumber} (مراجعة ${revisionNumber}): ${editReason}`,
        net < 0 ? String(Math.abs(net)) : "0",
        net > 0 ? String(net) : "0",
        `SINV-REV-${invoiceId}-r${revisionNumber}`,
      ],
    );
    await this.recalculateCustomerBalance(tx, customerId);
  }

  async deleteSalesPaymentSplits(tx: PoolClient, invoiceId: string): Promise<void> {
    await tx.query(
      "DELETE FROM public.customer_payment_splits WHERE invoice_id = $1::uuid AND payment_id IS NULL",
      [invoiceId],
    );
  }

  async updateSalesInvoiceHeader(
    tx: PoolClient,
    args: {
      invoiceId: string;
      customerId: string | null;
      warehouseId: string;
      paymentMethod: string;
      cashboxId: string | null;
      bankAccountId: string | null;
      paymentMethodId: string | null;
      paymentReference: string | null;
      subtotal: number;
      tax: number;
      discount: number;
      total: number;
      paid: number;
      advanceApplied: number;
      note: string | null;
      saleDate?: string | null;
      revisionCount: number;
      editedBy: string;
      editReason: string;
    },
  ): Promise<void> {
    const paymentMethod = await resolveWritablePaymentMethod(
      tx,
      args.paymentMethod === "split" ? "split" : (args.paymentMethodId ?? args.paymentMethod),
      "sales",
    );
    const effectivePaid = round2(args.paid + args.advanceApplied);
    const hasInvoiceDate = await hasSalesInvoiceDateColumn(tx);
    await tx.query(
      hasInvoiceDate
        ? `UPDATE public.sales_invoices
              SET customer_id = $2::uuid,
                  warehouse_id = $3::uuid,
                  payment_method = $4::public.payment_method,
                  cashbox_id = $5::uuid,
                  bank_account_id = $6::uuid,
                  payment_method_id = $7,
                  payment_reference = $8,
                  subtotal = $9::numeric,
                  tax = $10::numeric,
                  discount = $11::numeric,
                  total = $12::numeric,
                  paid = $13::numeric,
                  advance_applied = $14::numeric,
                  payment_status = public.derive_payment_status($15::numeric, $12::numeric),
                  status = 'confirmed'::public.invoice_status,
                  note = $16,
                  created_at = coalesce($17::timestamptz, created_at),
                  invoice_date = coalesce($21::date, invoice_date),
                  revision_count = $18::int,
                  last_edited_at = now(),
                  last_edited_by = $19::uuid,
                  last_edit_reason = $20,
                  updated_at = now()
            WHERE id = $1::uuid`
        : `UPDATE public.sales_invoices
              SET customer_id = $2::uuid,
                  warehouse_id = $3::uuid,
                  payment_method = $4::public.payment_method,
                  cashbox_id = $5::uuid,
                  bank_account_id = $6::uuid,
                  payment_method_id = $7,
                  payment_reference = $8,
                  subtotal = $9::numeric,
                  tax = $10::numeric,
                  discount = $11::numeric,
                  total = $12::numeric,
                  paid = $13::numeric,
                  advance_applied = $14::numeric,
                  payment_status = public.derive_payment_status($15::numeric, $12::numeric),
                  status = 'confirmed'::public.invoice_status,
                  note = $16,
                  created_at = coalesce($17::timestamptz, created_at),
                  revision_count = $18::int,
                  last_edited_at = now(),
                  last_edited_by = $19::uuid,
                  last_edit_reason = $20,
                  updated_at = now()
            WHERE id = $1::uuid`,
      [
        args.invoiceId,
        args.customerId,
        args.warehouseId,
        paymentMethod,
        args.cashboxId,
        args.bankAccountId,
        args.paymentMethod === "split" ? null : args.paymentMethodId,
        args.paymentReference,
        String(args.subtotal),
        String(args.tax),
        String(args.discount),
        String(args.total),
        String(effectivePaid),
        String(args.advanceApplied),
        String(effectivePaid),
        args.note,
        resolveBusinessTimestamp(args.saleDate),
        args.revisionCount,
        args.editedBy,
        args.editReason,
        ...(hasInvoiceDate ? [args.saleDate ? resolveBusinessDate(args.saleDate) : null] : []),
      ],
    );
  }

  async insertInvoiceRevision(
    tx: PoolClient,
    args: {
      documentType: "sales_invoice" | "purchase_invoice";
      documentId: string;
      documentNumber: string;
      revisionNumber: number;
      editReason: string;
      editedBy: string;
      beforeSnapshot: Record<string, unknown>;
      afterSnapshot: Record<string, unknown>;
      reversedJournalEntryId: string | null;
      newJournalEntryId: string | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.invoice_revisions
         (document_type, document_id, document_number, revision_number, edit_reason, edited_by,
          before_snapshot, after_snapshot, reversed_journal_entry_id, new_journal_entry_id)
       VALUES ($1, $2::uuid, $3, $4::int, $5, $6::uuid, $7::jsonb, $8::jsonb, $9::uuid, $10::uuid)
       RETURNING id::text AS id`,
      [
        args.documentType,
        args.documentId,
        args.documentNumber,
        args.revisionNumber,
        args.editReason,
        args.editedBy,
        JSON.stringify(args.beforeSnapshot),
        JSON.stringify(args.afterSnapshot),
        args.reversedJournalEntryId,
        args.newJournalEntryId,
      ],
    );
    return rows[0].id;
  }

  async getInvoiceRevisions(
    tx: PoolClient,
    documentType: "sales_invoice" | "purchase_invoice",
    documentId: string,
  ) {
    const { rows } = await tx.query<{
      id: string;
      document_type: string;
      document_id: string;
      document_number: string;
      revision_number: number;
      edit_reason: string;
      edited_by: string | null;
      editor_name: string | null;
      edited_at: string;
      before_snapshot: Record<string, unknown>;
      after_snapshot: Record<string, unknown>;
      reversed_journal_entry_id: string | null;
      new_journal_entry_id: string | null;
    }>(
      `SELECT r.id::text, r.document_type, r.document_id::text, r.document_number,
              r.revision_number, r.edit_reason, r.edited_by::text,
              coalesce(nullif(trim(p.full_name), ''), r.edited_by::text) AS editor_name,
              r.edited_at::text, r.before_snapshot, r.after_snapshot,
              r.reversed_journal_entry_id::text, r.new_journal_entry_id::text
         FROM public.invoice_revisions r
         LEFT JOIN public.profiles p ON p.id = r.edited_by
        WHERE r.document_type = $1 AND r.document_id = $2::uuid
        ORDER BY r.revision_number DESC`,
      [documentType, documentId],
    );
    return rows;
  }
}
