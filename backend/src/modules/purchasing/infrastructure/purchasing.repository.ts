import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  inventoryAccountCodeForClass,
  nonTrackedPurchaseAccountCode,
} from "../../stock/domain/inventory-account";
import { resolveWritablePaymentMethod } from "../../../core/database/payment-method-resolver";
import { resolveBusinessTimestamp } from "../../../core/database/business-time";
import { BusinessRuleError } from "../../../core/errors/domain-error";

export interface InsertPurchaseArgs {
  invoiceNumber: string;
  supplierId: string;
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
  /** B5: تاريخ الفاتورة كما اختاره المستخدم — الافتراضي الآن (يحسب المُشغّل occurred_at منه). */
  invoiceDate?: string | null;
  /** هل ضريبة المدخلات قابلة للاسترداد؟ (افتراضي true). تُحفظ لتقرأها المرتجعات. */
  taxRecoverable?: boolean;
  /** عملة الفاتورة (ISO 4217). افتراضي العملة الأساسية. */
  currencyCode?: string | null;
  /** سعر الصرف المجمّد مقابل العملة الأساسية. افتراضي 1. */
  exchangeRate?: number | null;
  /** عملة الأساس وقت الإنشاء (Snapshot). */
  baseCurrencyCode?: string | null;
  /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
  companyId?: string | null;
}

@Injectable()
export class PurchasingRepository {
  /** العملة الأساسية للمنشأة من company_settings.currency (افتراضي YER). */
  async getBaseCurrency(tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ currency: string | null }>(
      "SELECT currency FROM public.company_settings WHERE id = 1",
    );
    const raw = (rows[0]?.currency ?? "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(raw) ? raw : "YER";
  }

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
      a.paymentMethod === "split" ? "split" : (a.paymentMethodId ?? a.paymentMethod),
      "purchases",
    );
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoices
         (invoice_number, supplier_id, warehouse_id, payment_method, cashbox_id, bank_account_id,
          payment_method_id, payment_reference, subtotal, tax, discount, total, paid, status, note, created_by, created_at,
          tax_recoverable, currency_code, exchange_rate, base_currency_code, payment_status, company_id)
       VALUES ($1, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid,
               $7, $8, $9::numeric, $10::numeric, $11::numeric, $12::numeric, $13::numeric,
               $14, $15, $16::uuid, coalesce($17::timestamptz, now()), $18,
               coalesce($19::char(3), 'YER'), coalesce($20::numeric, 1), coalesce($21::char(3), 'YER'),
               public.derive_payment_status($13::numeric, $12::numeric), $22::uuid)
       RETURNING id::text AS id`,
      [
        a.invoiceNumber,
        a.supplierId,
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
        resolveBusinessTimestamp(a.invoiceDate),
        a.taxRecoverable !== false,
        a.currencyCode ?? null,
        a.exchangeRate ?? 1,
        a.baseCurrencyCode ?? null,
        a.companyId ?? null,
      ],
    );
    return rows[0].id;
  }

  /**
   * لقطة تحويل وحدة السطر من القاعدة — المصدر الموثوق للمعامل (لا الواجهة).
   * يعيد null إذا لم يُرسل uomId أو كانت الوحدة غير مسجلة للصنف (تعامل كوحدة أساس).
   */
  async getLineUomSnapshot(
    tx: PoolClient,
    productId: string | null | undefined,
    uomId: string | null | undefined,
  ): Promise<{ factor: number; increment: number } | null> {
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

  /**
   * الكمية القابلة للإرجاع لكل سطر في فاتورة المشتريات (بالوحدة الأساسية) بعد خصم
   * المرتجع سابقًا وما بيع من بضاعتها — المصدر الواحد مع شاشة المرتجع.
   */
  async getPurchaseReturnableQuantities(
    tx: PoolClient,
    invoiceId: string,
  ): Promise<
    Map<string, { invoiceQty: number; returnedQty: number; soldQty: number; returnableQty: number }>
  > {
    const { rows } = await tx.query<{
      invoice_item_id: string;
      invoice_quantity: string;
      returned_quantity: string;
      sold_quantity: string;
      returnable_quantity: string;
    }>(
      `SELECT invoice_item_id::text, invoice_quantity::text, returned_quantity::text,
              sold_quantity::text, returnable_quantity::text
         FROM public.purchase_invoice_returnable_quantities($1::uuid)`,
      [invoiceId],
    );
    return new Map(
      rows.map((row) => [
        row.invoice_item_id,
        {
          invoiceQty: Number(row.invoice_quantity),
          returnedQty: Number(row.returned_quantity),
          soldQty: Number(row.sold_quantity),
          returnableQty: Number(row.returnable_quantity),
        },
      ]),
    );
  }

  /** معرّفات الموردين النقديين للنظام (is_system / CASH_SUPPLIER) من بين المعرّفات المعطاة. */
  async findCashSupplierIds(tx: PoolClient, supplierIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(supplierIds.filter(Boolean))];
    if (ids.length === 0) return new Set();
    const { rows } = await tx.query<{ id: string }>(
      `SELECT id::text AS id FROM public.suppliers
        WHERE id = ANY($1::uuid[])
          AND (coalesce(is_system, false) OR system_key = 'CASH_SUPPLIER')`,
      [ids],
    );
    return new Set(rows.map((row) => row.id));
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
      /** اللقطة التاريخية لوحدة السطر (كما أدخلها المستخدم مقابل وحدة الأساس). */
      enteredQuantity?: number | null;
      baseQuantity?: number | null;
      uomConversionFactor?: number | null;
      enteredUnitCost?: number | null;
      uomQuantityIncrement?: number | null;
      /** عملة الفاتورة وسعرها المجمّد (لحفظ الأصل). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      /** تكلفة الوحدة الأصلية بالعملة الأجنبية (اختياري). */
      originalUnitCost?: number | null;
      /** الإجمالي الأصلي بالعملة الأجنبية (اختياري). */
      originalTotal?: number | null;
    },
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO public.purchase_invoice_items
         (invoice_id, product_id, quantity, unit_cost, tax, total, batch_number, expiry_date, uom_id, allocated_additional_cost, effective_unit_cost,
          entered_quantity, base_quantity, uom_conversion_factor, entered_unit_cost, uom_quantity_increment,
          currency_code, exchange_rate, original_unit_cost, original_total)
       VALUES ($1::uuid, $2::uuid, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7, $8::date, $9::uuid, coalesce($10::numeric, 0), coalesce($11::numeric, $4::numeric),
               $12::numeric, $13::numeric, $14::numeric, $15::numeric, $16::numeric,
               coalesce($17::char(3), 'YER'), coalesce($18::numeric, 1), $19::numeric, $20::numeric)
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
        item.enteredQuantity != null ? String(item.enteredQuantity) : null,
        item.baseQuantity != null ? String(item.baseQuantity) : null,
        item.uomConversionFactor != null ? String(item.uomConversionFactor) : null,
        item.enteredUnitCost != null ? String(item.enteredUnitCost) : null,
        item.uomQuantityIncrement != null ? String(item.uomQuantityIncrement) : null,
        item.currencyCode ?? null,
        item.exchangeRate ?? 1,
        item.originalUnitCost != null ? String(item.originalUnitCost) : null,
        item.originalTotal != null ? String(item.originalTotal) : null,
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
      currencyCode?: string | null;
      exchangeRate?: number | null;
      originalAmount?: number | null;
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
           payment_method_id, reference, created_by, currency_code, exchange_rate, original_amount)
       VALUES ('purchase_invoice', $1::uuid, $2, $3::numeric, $4::uuid, $5::uuid,
                $6, $7, $8::uuid, coalesce($9::char(3), 'YER'),
                coalesce($10::numeric, 1), $11::numeric)`,
      [
        s.documentId,
        method,
        String(s.amount),
        s.cashboxId,
        s.bankAccountId,
        s.paymentMethodId,
        s.reference,
        s.createdBy,
        s.currencyCode ?? null,
        s.exchangeRate ?? 1,
        s.originalAmount != null ? String(s.originalAmount) : null,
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
      partySettledAmount?: number | null;
      cashRefundAmount?: number | null;
      cashboxId?: string | null;
      bankAccountId?: string | null;
      paymentReference?: string | null;
      landedCostTreatment?: "COMPANY_LOSS" | "SUPPLIER" | null;
      landedCostAmount?: number;
      landedCostCharged?: number;
      /** عملة المرتجع وسعره المجمّد (يرثهما من فاتورة الشراء الأصلية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
      baseCurrencyCode?: string | null;
      /** معرّف الشركة (المرحلة 10) — NULL = المنشأة الحالية الأحادية (مشترك). */
      companyId?: string | null;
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
          subtotal, tax, total, note, created_by, created_at,
          party_settled_amount, cash_refund_amount, cashbox_id, bank_account_id, payment_reference,
          landed_cost_treatment, landed_cost_amount, landed_cost_charged,
          currency_code, exchange_rate, base_currency_code, company_id)
       VALUES ($1, $2::uuid, $3::uuid, $4::uuid, $5,
               $6::numeric, $7::numeric, $8::numeric, $9, $10::uuid, coalesce($11::timestamptz, now()),
               $12::numeric, $13::numeric, $14::uuid, $15::uuid, $16,
               $17, $18::numeric, $19::numeric,
               coalesce($20::char(3), 'YER'), coalesce($21::numeric, 1),
               coalesce($22::char(3), $20::char(3), 'YER'), $23::uuid)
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
        args.partySettledAmount == null ? null : String(args.partySettledAmount),
        args.cashRefundAmount == null ? null : String(args.cashRefundAmount),
        args.cashboxId ?? null,
        args.bankAccountId ?? null,
        args.paymentReference ?? null,
        args.landedCostTreatment ?? null,
        String(args.landedCostAmount ?? 0),
        String(args.landedCostCharged ?? 0),
        args.currencyCode ?? null,
        args.exchangeRate ?? 1,
        args.baseCurrencyCode ?? null,
        args.companyId ?? null,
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
      landedCostAmount?: number;
      /** عملة المرتجع وسعره المجمّد (يرثهما من فاتورة الشراء الأصلية). */
      currencyCode?: string | null;
      exchangeRate?: number | null;
    },
  ): Promise<void> {
    const rate = item.exchangeRate != null && item.exchangeRate > 0 ? item.exchangeRate : 1;
    const round2Local = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
    const originalUnitCost =
      rate === 1 ? item.unitPrice : Math.round((item.unitPrice / rate + Number.EPSILON) * 10000) / 10000;
    const originalTotal = rate === 1 ? item.total : round2Local(item.total / rate);
    await tx.query(
      `INSERT INTO public.purchase_return_items
         (return_id, invoice_item_id, product_id, quantity, unit_cost, tax, total, uom_id, landed_cost_amount,
          currency_code, exchange_rate, original_unit_cost, original_total)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::numeric, $5::numeric, $6::numeric, $7::numeric, $8::uuid, $9::numeric,
               coalesce($10::char(3), 'YER'), coalesce($11::numeric, 1), $12::numeric, $13::numeric)`,
      [
        item.returnId,
        item.invoiceItemId,
        item.productId,
        String(item.quantity),
        String(item.unitPrice),
        String(item.tax),
        String(item.total),
        item.uomId ?? null,
        String(item.landedCostAmount ?? 0),
        item.currencyCode ?? null,
        rate,
        String(originalUnitCost),
        String(originalTotal),
      ],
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
   * يحسم مدين السطر في المشتريات: مخزون أم مصروف؟
   *
   * كان كل سطر يُدين 1311 حتى الخدمات، فتُرسمل خدمة بيانها بلا كمية مخزون.
   * الآن: الخدمات والمواد غير المخزنية تُدين 5911 (مصروفات متنوعة) — وهو الحساب
   * المخصص في دليل الحسابات نفسه لـ«مصروف المشتريات غير المخزنية» — بدل رسملتها في المخزون.
   * والبضاعة والمادة الأولية والمنتج التام تُدين حساب المخزون المناسب.
   */
  async purchaseDebitAccountForProduct(tx: PoolClient, productId: string | null): Promise<string> {
    if (!productId) return "5911"; // سطر مصروف مباشر بلا صنف
    const { rows } = await tx.query<{
      item_class: string | null;
      item_nature: string | null;
      inventory_policy: string | null;
      attributes: Record<string, unknown> | null;
    }>(
      "SELECT item_class::text, item_nature::text, inventory_policy::text, attributes FROM public.products WHERE id = $1::uuid",
      [productId],
    );
    const r = rows[0];
    if (!r) return "5911";
    const isService = r.item_nature === "SERVICE" || r.item_class === "SERVICE";
    const isTracked = r.inventory_policy === "TRACKED";
    // H-01: خدمة أو صنف غير مخزني ⇒ حساب مصروف مخصص (مثل 5253 للتعبئة) وإلا 5911.
    if (isService || !isTracked) {
      return nonTrackedPurchaseAccountCode({
        itemClass: r.item_class,
        attributes: r.attributes,
      });
    }
    return inventoryAccountCodeForClass(r.item_class);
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

  async lockPurchaseInvoiceForEdit(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      invoice_number: string;
      supplier_id: string | null;
      warehouse_id: string;
      status: string;
      payment_status: string;
      subtotal: string;
      discount: string;
      tax: string;
      total: string;
      paid: string;
      advance_applied: string;
      payment_method: string | null;
      cashbox_id: string | null;
      bank_account_id: string | null;
      payment_method_id: string | null;
      payment_reference: string | null;
      note: string | null;
      tax_recoverable: boolean;
      additional_costs_total: string;
      landed_cost_status: string;
      created_at: string;
      invoice_date: string;
      /** بند 14.6/المرحلة 7: عملة الفاتورة وسعرها المجمّد (لتحرير فاتورة أجنبية). */
      currency_code: string | null;
      exchange_rate: string | null;
      revision_count: number;
      last_edited_at: string | null;
      last_edited_by: string | null;
      last_edit_reason: string | null;
      /** اسم عابر على مستند الجهة النقدية (قبل الترحيل: null). */
      walk_in_name: string | null;
    }>(
      `SELECT id::text, invoice_number, supplier_id::text, warehouse_id::text,
              status::text, payment_status::text,
              subtotal::text, discount::text, tax::text, total::text, paid::text,
              coalesce(advance_applied, 0)::text AS advance_applied,
              payment_method::text, cashbox_id::text, bank_account_id::text,
              payment_method_id, payment_reference, note,
              coalesce(tax_recoverable, true) AS tax_recoverable,
              coalesce(additional_costs_total, 0)::text AS additional_costs_total,
              coalesce(landed_cost_status, 'NONE') AS landed_cost_status,
              created_at::text, (created_at AT TIME ZONE 'Asia/Riyadh')::date::text AS invoice_date,
              currency_code::text AS currency_code, exchange_rate::text AS exchange_rate,
              coalesce(revision_count, 1) AS revision_count,
              last_edited_at::text, last_edited_by::text, last_edit_reason,
              (to_jsonb(purchase_invoices) ->> 'walk_in_name') AS walk_in_name
         FROM public.purchase_invoices
        WHERE id = $1::uuid
        FOR UPDATE`,
      [invoiceId],
    );
    return rows[0] ?? null;
  }

  async getPurchaseInvoiceItemsSnapshot(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      product_id: string | null;
      quantity: string;
      entered_quantity: string | null;
      unit_cost: string;
      entered_unit_cost: string | null;
      discount: string;
      tax: string;
      total: string;
      line_type: string | null;
      stock_effect: string | null;
      uom_id: string | null;
      batch_number: string | null;
      expiry_date: string | null;
      allocated_additional_cost: string;
      effective_unit_cost: string | null;
      product_name: string | null;
      product_name_ar: string | null;
      sku: string | null;
      tax_rate: string | null;
      tracking: string | null;
      uom_label: string | null;
      original_unit_cost: string | null;
    }>(
      `SELECT pii.id::text, pii.product_id::text, pii.quantity::text,
              pii.entered_quantity::text, pii.unit_cost::text, pii.entered_unit_cost::text,
              pii.discount::text, pii.tax::text, pii.total::text,
              pii.line_type, pii.stock_effect,
              pii.uom_id::text, pii.batch_number, pii.expiry_date::text,
              coalesce(pii.allocated_additional_cost, 0)::text AS allocated_additional_cost,
              pii.effective_unit_cost::text,
              p.name AS product_name, p.name_ar AS product_name_ar, p.sku,
              p.tax_rate::text, p.tracking::text,
              coalesce(u.name_ar, u.name) AS uom_label,
              pii.original_unit_cost::text AS original_unit_cost
         FROM public.purchase_invoice_items pii
         LEFT JOIN public.products p ON p.id = pii.product_id
         LEFT JOIN public.units u ON u.id = pii.uom_id
        WHERE pii.invoice_id = $1::uuid
        ORDER BY pii.id ASC`,
      [invoiceId],
    );
    return rows;
  }

  async getPurchasePaymentSplitsSnapshot(tx: PoolClient, invoiceId: string) {
    const { rows } = await tx.query<{
      id: string;
      method: string;
      payment_method_id: string | null;
      cashbox_id: string | null;
      bank_account_id: string | null;
      amount: string;
      reference: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
      original_amount: string | null;
    }>(
      `SELECT id::text, method::text, payment_method_id, cashbox_id::text, bank_account_id::text,
              amount::text, reference, currency_code::text AS currency_code,
              exchange_rate::text AS exchange_rate, original_amount::text AS original_amount
         FROM public.payment_splits
        WHERE document_type = 'purchase_invoice' AND document_id = $1::uuid
        ORDER BY id ASC`,
      [invoiceId],
    );
    return rows;
  }

  async getInlineLandedCostSnapshot(tx: PoolClient, invoiceId: string) {
    const { rows: vouchers } = await tx.query<{
      voucher_id: string;
      split_method: string;
      note: string | null;
      target_count: string;
    }>(
      `SELECT lcv.id::text AS voucher_id,
              lcv.split_method,
              lcv.note,
              (SELECT count(*)::text FROM public.landed_cost_target_invoices x WHERE x.voucher_id = lcv.id) AS target_count
         FROM public.landed_cost_target_invoices lcti
         JOIN public.landed_cost_vouchers lcv ON lcv.id = lcti.voucher_id
        WHERE lcti.purchase_invoice_id = $1::uuid
          AND lcv.status NOT IN ('REVERSED', 'CANCELLED')
        ORDER BY lcv.created_at DESC`,
      [invoiceId],
    );
    const inlineVoucher = vouchers.find(
      (v) =>
        Number(v.target_count) === 1 &&
        (v.note ?? "").startsWith("تكاليف إضافية مدمجة لفاتورة الشراء:"),
    );
    if (!inlineVoucher) return null;

    const { rows: costItems } = await tx.query<{
      cost_type_id: string | null;
      description: string;
      supplier_id: string | null;
      amount: string;
      tax_rate: string;
      payment_method: string;
      cashbox_id: string | null;
      bank_account_id: string | null;
      payment_reference: string | null;
      source_expense_id: string | null;
      target_purchase_invoice_item_id: string | null;
      currency_code: string | null;
      exchange_rate: string | null;
      original_amount: string | null;
    }>(
      `SELECT cost_type_id::text, description, supplier_id::text, amount::text,
              tax_rate::text, payment_method, cashbox_id::text, bank_account_id::text,
              payment_reference, source_expense_id::text,
              target_purchase_invoice_item_id::text,
              currency_code::text AS currency_code,
              exchange_rate::text AS exchange_rate,
              original_amount::text AS original_amount
         FROM public.landed_cost_items
        WHERE voucher_id = $1::uuid
        ORDER BY created_at ASC, id ASC`,
      [inlineVoucher.voucher_id],
    );

    return {
      voucherId: inlineVoucher.voucher_id,
      splitMethod: inlineVoucher.split_method as "BY_VALUE" | "BY_QUANTITY" | "MANUAL",
      costItems: costItems.map((c) => ({
        costTypeId: c.cost_type_id,
        description: c.description,
        supplierId: c.supplier_id,
        amount: Number(c.amount),
        taxRate: Number(c.tax_rate),
        paymentMethod: c.payment_method,
        cashboxId: c.cashbox_id,
        bankAccountId: c.bank_account_id,
        paymentReference: c.payment_reference,
        sourceExpenseId: c.source_expense_id,
        targetPurchaseInvoiceItemId: c.target_purchase_invoice_item_id,
        currencyCode: c.currency_code?.trim().toUpperCase() || null,
        exchangeRate: c.exchange_rate != null ? Number(c.exchange_rate) : null,
        originalAmount: c.original_amount != null ? Number(c.original_amount) : null,
      })),
    };
  }

  async checkPurchaseInvoiceBlockers(
    tx: PoolClient,
    invoiceId: string,
    header: {
      status: string;
      invoice_date: string;
      warehouse_id: string;
      supplier_id: string | null;
      total: string;
      paid: string;
      created_at: string;
    },
  ): Promise<string[]> {
    const blockers: string[] = [];

    if (["draft", "cancelled", "returned"].includes(header.status)) {
      blockers.push("لا يمكن تعديل فاتورة مسودة أو ملغاة أو مرتجعة");
    }

    const { rows: periodRows } = await tx.query<{ status: string | null }>(
      `SELECT status::text FROM public.fiscal_periods
        WHERE $1::date BETWEEN start_date AND end_date LIMIT 1`,
      [header.invoice_date],
    );
    if (periodRows[0]?.status === "CLOSED") {
      blockers.push(`الفترة المالية لتاريخ الفاتورة (${header.invoice_date}) مقفلة`);
    }

    const [returnsRes, chequesRes, lcRes] = await Promise.all([
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.purchase_returns WHERE invoice_id = $1::uuid",
        [invoiceId],
      ),
      tx.query<{ cnt: string }>(
        "SELECT count(*)::text AS cnt FROM public.cheques_register WHERE invoice_id = $1::uuid AND status <> 'CANCELLED'",
        [invoiceId],
      ),
      tx.query<{
        voucher_id: string;
        note: string | null;
        target_count: string;
      }>(
        `SELECT lcv.id::text AS voucher_id,
                lcv.note,
                (SELECT count(*)::text FROM public.landed_cost_target_invoices x WHERE x.voucher_id = lcv.id) AS target_count
           FROM public.landed_cost_target_invoices lcti
           JOIN public.landed_cost_vouchers lcv ON lcv.id = lcti.voucher_id
          WHERE lcti.purchase_invoice_id = $1::uuid
            AND lcv.status NOT IN ('REVERSED', 'CANCELLED')`,
        [invoiceId],
      ),
    ]);

    if (Number(returnsRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("توجد مرتجعات مشتريات مسجلة على هذه الفاتورة");
    }
    if (Number(chequesRes.rows[0]?.cnt ?? 0) > 0) {
      blockers.push("يوجد شيك مسجل ومرتبط بهذه الفاتورة");
    }
    const hasExternalLandedCost = lcRes.rows.some(
      (v) =>
        Number(v.target_count) > 1 ||
        !(v.note ?? "").startsWith("تكاليف إضافية مدمجة لفاتورة الشراء:"),
    );
    if (hasExternalLandedCost) {
      blockers.push("توجد سندات تكاليف إضافية خارجية أو مشتركة مرتبطة بهذه الفاتورة");
    }

    // سندات صرف موثقة التخصيص على هذه الفاتورة: تعديلها يتم من سند الصرف أولاً
    const { rows: spaRows } = await tx.query<{ cnt: string }>(
      "SELECT count(*)::text AS cnt FROM public.supplier_payment_allocations WHERE invoice_id = $1::uuid",
      [invoiceId],
    );
    if (Number(spaRows[0]?.cnt ?? 0) > 0) {
      blockers.push("توجد سندات صرف مخصصة لهذه الفاتورة");
    }

    // فحص دفعات المورد اللاحقة للفاتورة إذا كانت آجلة أو مسددة جزئياً
    const outstanding = Number(header.total) - Number(header.paid);
    if (outstanding > 0.005 && header.supplier_id) {
      const { rows: payRows } = await tx.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
           FROM public.supplier_payments
          WHERE supplier_id = $1::uuid
            AND created_at > $2::timestamptz`,
        [header.supplier_id, header.created_at],
      );
      if (Number(payRows[0]?.cnt ?? 0) > 0) {
        blockers.push("توجد سندات سداد مورد لاحقة مسجلة بعد هذه الفاتورة");
      }
    }

    // فحص توفر الكمية في المستودع وسلامة الدفعات المستلمة (لمنع العكس إذا تم صرفها أو بيعها)
    const { rows: trackedItems } = await tx.query<{
      product_id: string;
      product_name: string | null;
      required_qty: string;
      available_qty: string;
    }>(
      `SELECT pii.product_id::text,
              coalesce(p.name_ar, p.name) AS product_name,
              sum(pii.quantity)::text AS required_qty,
              coalesce(inv.quantity, 0)::text AS available_qty
         FROM public.purchase_invoice_items pii
         JOIN public.products p ON p.id = pii.product_id
         LEFT JOIN public.inventory inv
           ON inv.product_id = pii.product_id AND inv.warehouse_id = $2::uuid
        WHERE pii.invoice_id = $1::uuid
          AND p.item_nature <> 'SERVICE'
          AND p.inventory_policy = 'TRACKED'
        GROUP BY pii.product_id, coalesce(p.name_ar, p.name), inv.quantity`,
      [invoiceId, header.warehouse_id],
    );
    for (const row of trackedItems) {
      if (Number(row.available_qty) + 0.0005 < Number(row.required_qty)) {
        blockers.push(
          `الكمية المتوفرة في المستودع للصنف (${row.product_name ?? row.product_id}) أقل من الكمية المشتراة ولا يمكن عكس الاستلام`,
        );
        break;
      }
    }

    const { rows: batchItems } = await tx.query<{
      batch_id: string | null;
      batch_number: string | null;
      item_qty: string;
      batch_qty: string | null;
      used_cnt: string;
    }>(
      `SELECT pb.id::text AS batch_id,
              pii.batch_number,
              sum(pii.quantity)::text AS item_qty,
              pb.quantity::text AS batch_qty,
              CASE WHEN pb.id IS NULL THEN '0' ELSE (
                SELECT (
                  (SELECT count(*) FROM public.sales_invoice_item_batch_allocations sba
                    WHERE sba.batch_id = pb.id AND sba.created_at >= $3::timestamptz)
                  +
                  (SELECT count(*) FROM public.purchase_return_item_batch_allocations pba
                    WHERE pba.batch_id = pb.id AND pba.created_at >= $3::timestamptz)
                )::text
              ) END AS used_cnt
         FROM public.purchase_invoice_items pii
         JOIN public.products p ON p.id = pii.product_id
         LEFT JOIN public.product_batches pb
           ON pb.product_id = pii.product_id
          AND pb.warehouse_id = $2::uuid
          AND pb.batch_number = btrim(pii.batch_number)
        WHERE pii.invoice_id = $1::uuid
          AND p.tracking = 'BATCH'::public.item_tracking
        GROUP BY pb.id, pii.batch_number, pb.quantity`,
      [invoiceId, header.warehouse_id, header.created_at],
    );
    for (const b of batchItems) {
      if (
        Number(b.used_cnt) > 0 ||
        (b.batch_id && Number(b.batch_qty ?? 0) + 0.0005 < Number(b.item_qty))
      ) {
        blockers.push(`تم صرف أو تخصيص جزء من الدفعة (${b.batch_number ?? "-"}) بعد هذه الفاتورة`);
        break;
      }
    }

    return blockers;
  }

  async getActivePurchaseMovementsToReverse(tx: PoolClient, invoiceId: string) {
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
                   THEN round(sum(coalesce(sm.total_cost, 0)) / abs(sum(sm.quantity)), 9)::text
                   ELSE NULL END AS avg_unit_cost
         FROM public.stock_movements sm
        WHERE sm.source_type = 'purchase_invoice'
          AND sm.source_id = $1::uuid
        GROUP BY sm.product_id, sm.warehouse_id
       HAVING sum(sm.quantity) <> 0`,
      [invoiceId],
    );
    return rows;
  }

  async markPurchaseMovementsSuperseded(tx: PoolClient, invoiceId: string): Promise<void> {
    await tx.query("SELECT set_config('app.stock_engine', 'on', true)");
    try {
      await tx.query(
        `UPDATE public.stock_movements
            SET source_type = 'purchase_invoice_superseded'
          WHERE source_type = 'purchase_invoice'
            AND source_id = $1::uuid`,
        [invoiceId],
      );
    } finally {
      await tx.query("SELECT set_config('app.stock_engine', 'off', true)");
    }
  }

  async reversePurchaseBatchesAndLandedCostsAndDeleteItems(
    tx: PoolClient,
    invoiceId: string,
    warehouseId: string,
    inlineVoucherId: string | null,
  ): Promise<void> {
    if (inlineVoucherId) {
      await tx.query(
        `UPDATE public.landed_cost_vouchers
            SET status = 'REVERSED', updated_at = now()
          WHERE id = $1::uuid`,
        [inlineVoucherId],
      );
      await tx.query("DELETE FROM public.landed_cost_allocations WHERE voucher_id = $1::uuid", [
        inlineVoucherId,
      ]);
      await tx.query("DELETE FROM public.landed_cost_target_invoices WHERE voucher_id = $1::uuid", [
        inlineVoucherId,
      ]);
    }

    // PostgreSQL يرفض FOR UPDATE مع GROUP BY (0A000)، فنقفل صفوف الدفعات أولاً
    // باستعلام بلا تجميع (بترتيب ثابت لتفادي الجمود) ثم نجمع الكميات.
    await tx.query(
      `SELECT pb.id
         FROM public.product_batches pb
        WHERE pb.warehouse_id = $2::uuid
          AND EXISTS (
            SELECT 1
              FROM public.purchase_invoice_items pii
              JOIN public.products p ON p.id = pii.product_id
             WHERE pii.invoice_id = $1::uuid
               AND p.tracking = 'BATCH'::public.item_tracking
               AND pii.product_id = pb.product_id
               AND btrim(pii.batch_number) = pb.batch_number
          )
        ORDER BY pb.id
        FOR UPDATE`,
      [invoiceId, warehouseId],
    );
    const { rows: batchItems } = await tx.query<{
      batch_id: string;
      item_qty: string;
    }>(
      `SELECT pb.id::text AS batch_id,
              sum(pii.quantity)::text AS item_qty
         FROM public.purchase_invoice_items pii
         JOIN public.products p ON p.id = pii.product_id
         JOIN public.product_batches pb
           ON pb.product_id = pii.product_id
          AND pb.warehouse_id = $2::uuid
          AND pb.batch_number = btrim(pii.batch_number)
        WHERE pii.invoice_id = $1::uuid
          AND p.tracking = 'BATCH'::public.item_tracking
        GROUP BY pb.id`,
      [invoiceId, warehouseId],
    );
    for (const b of batchItems) {
      await tx.query(
        `UPDATE public.product_batches
            SET quantity = GREATEST(0, round(quantity - $2::numeric, 3)),
                updated_at = now()
          WHERE id = $1::uuid`,
        [b.batch_id, b.item_qty],
      );
    }

    await tx.query("DELETE FROM public.purchase_invoice_items WHERE invoice_id = $1::uuid", [
      invoiceId,
    ]);
  }

  async reversePurchaseSupplierLedger(
    tx: PoolClient,
    invoiceId: string,
    invoiceNumber: string,
    revisionNumber: number,
    editReason: string,
  ): Promise<void> {
    const { rows } = await tx.query<{
      supplier_id: string;
      is_system: boolean;
      total_debit: string;
      total_credit: string;
    }>(
      `SELECT sl.supplier_id::text,
              coalesce(s.is_system, false) AS is_system,
              coalesce(sum(sl.debit), 0)::text AS total_debit,
              coalesce(sum(sl.credit), 0)::text AS total_credit
         FROM public.supplier_ledger sl
         JOIN public.suppliers s ON s.id = sl.supplier_id
        WHERE sl.reference_id = $1::uuid
          AND sl.reference_type IN ('purchase_invoice', 'purchase_invoice_payment')
        GROUP BY sl.supplier_id, s.is_system`,
      [invoiceId],
    );

    for (const row of rows) {
      if (row.is_system) continue;
      // رصيد المورد = credit - debit؛ للعكس إذا netCredit > 0 نُدرج debit، وإذا < 0 نُدرج credit
      const netCredit = Number((Number(row.total_credit) - Number(row.total_debit)).toFixed(2));
      if (Math.abs(netCredit) <= 0.004) continue;

      await tx.query(
        `INSERT INTO public.supplier_ledger
           (supplier_id, entry_type, reference_type, reference_id, note, occurred_at, debit, credit, source_key)
         VALUES ($1::uuid, 'adjustment', 'purchase_invoice', $2::uuid, $3, now(), $4::numeric, $5::numeric, $6)`,
        [
          row.supplier_id,
          invoiceId,
          `عكس أثر تعديل فاتورة شراء ${invoiceNumber} (مراجعة ${revisionNumber}): ${editReason}`,
          netCredit > 0 ? String(netCredit) : "0",
          netCredit < 0 ? String(Math.abs(netCredit)) : "0",
          `PINV-REV-${invoiceId}-${row.supplier_id}-r${revisionNumber}`,
        ],
      );
      await this.recalculateSupplierBalance(tx, row.supplier_id);
    }
  }

  async deletePurchasePaymentSplits(tx: PoolClient, invoiceId: string): Promise<void> {
    await tx.query(
      "DELETE FROM public.payment_splits WHERE document_type = 'purchase_invoice' AND document_id = $1::uuid",
      [invoiceId],
    );
  }

  async insertPurchaseRevisionSupplierLedger(
    tx: PoolClient,
    args: {
      supplierId: string;
      invoiceId: string;
      invoiceNumber: string;
      revisionNumber: number;
      total: number;
      cashPaid: number;
      note: string | null;
      invoiceDate?: string | null;
      createdBy: string;
    },
  ): Promise<void> {
    const { rows: supRows } = await tx.query<{ is_system: boolean }>(
      "SELECT coalesce(is_system, false) AS is_system FROM public.suppliers WHERE id = $1::uuid",
      [args.supplierId],
    );
    if (supRows[0]?.is_system) {
      await this.recalculateSupplierBalance(tx, args.supplierId);
      return;
    }

    const occurredAt = resolveBusinessTimestamp(args.invoiceDate);
    await tx.query(
      `INSERT INTO public.supplier_ledger (
         supplier_id, entry_type, debit, credit, balance_after,
         reference_type, reference_id, occurred_at, source_key, note, created_by
       ) VALUES (
         $1::uuid, 'PURCHASE_INVOICE', 0, round($2::numeric, 2),
         (SELECT balance FROM public.suppliers WHERE id = $1::uuid),
         'purchase_invoice', $3::uuid, coalesce($4::timestamptz, now()), $5, $6, $7::uuid
       ) ON CONFLICT (source_key) DO NOTHING`,
      [
        args.supplierId,
        String(args.total),
        args.invoiceId,
        occurredAt,
        `PINV-${args.invoiceId}-r${args.revisionNumber}`,
        `فاتورة مشتريات معدّلة (v${args.revisionNumber}) رقم ${args.invoiceNumber}${args.note ? ` - ${args.note}` : ""}`,
        args.createdBy,
      ],
    );

    if (args.cashPaid > 0) {
      await tx.query(
        `INSERT INTO public.supplier_ledger (
           supplier_id, entry_type, debit, credit, balance_after,
           reference_type, reference_id, occurred_at, source_key, note, created_by
         ) VALUES (
           $1::uuid, 'PAYMENT', round($2::numeric, 2), 0,
           (SELECT balance FROM public.suppliers WHERE id = $1::uuid),
           'purchase_invoice_payment', $3::uuid, coalesce($4::timestamptz, now()), $5, $6, $7::uuid
         ) ON CONFLICT (source_key) DO NOTHING`,
        [
          args.supplierId,
          String(args.cashPaid),
          args.invoiceId,
          occurredAt,
          `PINV-PAID-${args.invoiceId}-r${args.revisionNumber}`,
          `سداد فوري مرافق لفاتورة مشتريات معدّلة (v${args.revisionNumber}) ${args.invoiceNumber}`,
          args.createdBy,
        ],
      );
    }

    await this.recalculateSupplierBalance(tx, args.supplierId);
  }

  async updatePurchaseInvoiceHeader(
    tx: PoolClient,
    args: {
      invoiceId: string;
      supplierId: string;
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
      invoiceDate?: string | null;
      taxRecoverable: boolean;
      additionalCostsTotal: number;
      landedCostStatus: "NONE" | "PARTIAL" | "ALLOCATED";
      revisionCount: number;
      editedBy: string;
      editReason: string;
    },
  ): Promise<void> {
    const paymentMethod = await resolveWritablePaymentMethod(
      tx,
      args.paymentMethod === "split" ? "split" : (args.paymentMethodId ?? args.paymentMethod),
      "purchases",
    );
    const effectivePaid = Number((args.paid + args.advanceApplied).toFixed(2));
    await tx.query(
      `UPDATE public.purchase_invoices
          SET supplier_id = $2::uuid,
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
              tax_recoverable = $18,
              additional_costs_total = $19::numeric,
              landed_cost_status = $20,
              revision_count = $21::int,
              last_edited_at = now(),
              last_edited_by = $22::uuid,
              last_edit_reason = $23,
              updated_at = now()
        WHERE id = $1::uuid`,
      [
        args.invoiceId,
        args.supplierId,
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
        resolveBusinessTimestamp(args.invoiceDate),
        args.taxRecoverable,
        String(args.additionalCostsTotal),
        args.landedCostStatus,
        args.revisionCount,
        args.editedBy,
        args.editReason,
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
