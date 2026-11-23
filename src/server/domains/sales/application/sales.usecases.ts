/**
 * Use Cases: المبيعات — المرحلة 5.
 * create_sale (بإعادة تصميم: Use Case + معاملة واحدة)، create_sales_return،
 * adjust_loyalty — مطابقة لدوال 007/012 الأصلية حرفيًا (التحقق، الأقفال،
 * ترتيب الكتابة، رسائل الرفض).
 *
 * اعتماديات انتقالية موثقة في DECISIONS-LOG:
 *  - recalculate_customer_balance / customer_balance_lock تبقى في القاعدة
 *    (3 مستدعي SQL باقون: الخزينة، ومُشغّل دفتر العميل) حتى المرحلة 7.
 *  - post_sales_invoice / balance_and_post_return / create_journal_entry
 *    (المحاسبة) — حتى المرحلة 9.
 *  - resolve_writable_payment_method / payment_method_ledger_account تبقى في
 *    القاعدة (كتالوج طرق الدفع ومشغلاته) حتى المرحلة 7.
 *  - حركات المخزون عبر محرك المرحلة 4 (postStockDelta) — لا اعتماد خلفي.
 */
import type { PoolClient } from "pg";
import { AuthorizationError, BusinessRuleError } from "@/server/shared/errors/domain-error";
import type { ServerSession } from "@/server/shared/auth/session";
import { withTransaction } from "@/server/shared/db/transaction";
import { postCustomerCreditSettlementInner } from "@/server/domains/accounting/application/accounting.usecases";
import { postStockDelta } from "@/server/domains/stock/application/engine";
import { roundN } from "@/server/domains/stock/infrastructure/stock.repository";
import {
  applyCustomerCreditToOldInvoices,
  allocateCustomerCreditToInvoice,
  customerLedgerBalance,
  openInvoicesForCustomer,
} from "@/server/domains/treasury/infrastructure/treasury.repository";
import {
  applyLoyaltyPoints,
  applyReturnCreditToInvoice,
  balanceAndPostReturn,
  companyAllowsNegativeSales,
  customerCreditLimitAllows,
  customerBalanceLock,
  insertAdHocServiceLine,
  insertAudit,
  insertCustomerLedgerEntry,
  insertCustomerPaymentSplit,
  insertLoyaltyTransaction,
  insertSalesInvoice,
  insertSalesInvoiceItem,
  insertSalesReturn,
  insertSalesReturnItem,
  invoiceItemFacts,
  invoiceOutstanding,
  isStaff,
  itemLineType,
  itemStockEffect,
  lockInvoice,
  markInvoiceReturnedIfSettled,
  hasRole,
  nextInvoiceNumber,
  nextSalesReturnNumber,
  postSalesInvoiceRpc,
  productBaseUomId,
  productSaleFacts,
  productTaxRate,
  productUomFactor,
  productUomPrice,
  productUomQuantityIncrement,
  productQuantityInBase,
  recalculateCustomerBalance,
  resolveDocumentSettlementAccount,
  resolveSaleLine,
  resolveSettlementVessel,
  resolveWritablePaymentMethod,
  returnedQuantityOnInvoice,
  saleStockAvailability,
  syncStockMovementDates,
  type InvoiceItemFacts,
  type JournalLine,
  type ResolvedSaleLine,
} from "../infrastructure/sales.repository";

// ── create_sale ─────────────────────────────────────────────────────────────

export interface SaleLineInput {
  productId?: string | null;
  quantity: number;
  unitPrice: number;
  taxRate?: number | null;
  isService?: boolean;
  name?: string | null;
  batchId?: string | null;
  batchNumber?: string | null;
  uomId?: string | null;
}

export interface PaymentSplitInput {
  method: string;
  amount: number;
  paymentMethodId?: string | null;
  payment_method_id?: string | null;
  cashboxId?: string | null;
  cashbox_id?: string | null;
  bankAccountId?: string | null;
  bank_account_id?: string | null;
  reference?: string | null;
}

export interface CreateSaleInput {
  warehouseId: string;
  customerId?: string | null;
  paymentMethod: string;
  cashboxId?: string | null;
  bankAccountId?: string | null;
  paymentMethodId?: string | null;
  paid?: number | null;
  discount?: number | null;
  note?: string | null;
  saleDate?: string | null;
  paymentSplits?: PaymentSplitInput[] | null;
  items: SaleLineInput[];
}

interface PaymentFacts {
  hasSplits: boolean;
  splitTotal: number;
  recordedMethod: string;
  splits: Array<{
    method: string;
    amount: number;
    cashboxId: string | null;
    bankAccountId: string | null;
    paymentMethodId: string | null;
    reference: string | null;
  }>;
}

/** التحقق من الدفع المجزأ — كما في الأصل (012). */
async function validatePayment(tx: PoolClient, input: CreateSaleInput): Promise<PaymentFacts> {
  const splits = (input.paymentSplits ?? []).filter((s) => s != null);
  const hasSplits = Array.isArray(splits) && splits.length > 0;

  if (hasSplits) {
    let splitTotal = 0;
    const resolved: PaymentFacts["splits"] = [];
    for (const s of splits) {
      if (
        s.method === null ||
        !["cash", "card", "bank_transfer", "mobile_money", "cheque"].includes(s.method)
      ) {
        throw new BusinessRuleError(`Unsupported split payment method: ${s.method}`);
      }
      const writable = await resolveWritablePaymentMethod(
        tx,
        s.paymentMethodId ?? s.method,
        "pos",
        true,
      );
      if (writable !== s.method) {
        throw new BusinessRuleError(`Payment method id does not match split tender ${s.method}`);
      }
      if (s.amount <= 0) {
        throw new BusinessRuleError("Every payment tender component requires a positive amount");
      }
      splitTotal += s.amount;
      const vessel = await resolveSettlementVessel(tx, {
        method: s.method,
        paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
        cashboxId: s.cashboxId ?? s.cashbox_id ?? null,
        bankAccountId: s.bankAccountId ?? s.bank_account_id ?? null,
      });
      resolved.push({
        method: s.method,
        amount: s.amount,
        cashboxId: vessel.cashboxId,
        bankAccountId: vessel.bankAccountId,
        paymentMethodId: s.paymentMethodId ?? s.payment_method_id ?? null,
        reference: s.reference?.trim() || null,
      });
    }
    const distinct = new Set(splits.map((s) => s.method));
    if (distinct.size !== splits.length) {
      throw new BusinessRuleError("A payment method may only be included once in a split");
    }
    return {
      hasSplits: true,
      splitTotal,
      recordedMethod: distinct.size > 1 ? "split" : input.paymentMethod,
      splits: resolved,
    };
  }

  if (
    !["cash", "card", "bank_transfer", "credit", "mobile_money", "cheque"].includes(
      input.paymentMethod,
    )
  ) {
    throw new BusinessRuleError(`Unsupported payment method: ${input.paymentMethod}`);
  }
  return { hasSplits: false, splitTotal: 0, recordedMethod: input.paymentMethod, splits: [] };
}

/** التحقق من رصيد المخزون لكل البنود — كما في الأصل (FOR UPDATE، بلا سماح سالب:
 *  السماح يعالجه مُشغّل الدفعات لا هذه الدالة). النصوص تُنسق من القاعدة نفسها
 *  لضمان تطابق رسالة الرفض حرفيًا مع طبع numeric في PostgreSQL. */
async function assertStockAvailable(tx: PoolClient, input: CreateSaleInput): Promise<void> {
  // The database stock engine permits negative stock only for posted company
  // sales when this company setting is enabled. Keep this early guard aligned.
  if (await companyAllowsNegativeSales(tx)) return;

  const normalized = input.items.map((l) => ({
    product_id: l.productId ?? null,
    quantity: l.quantity,
    unit_price: l.unitPrice,
    tax_rate: l.taxRate ?? 0,
    is_service: l.isService === true,
    name: l.name ?? null,
    batch_id: l.batchId ?? null,
    batch_number: l.batchNumber ?? null,
    uom_id: l.uomId ?? null,
  }));
  const rows = await saleStockAvailability(tx, input.warehouseId, normalized);
  const formatQuantity = (value: string) => {
    const quantity = Number(value);
    if (!Number.isFinite(quantity)) return value;
    return quantity.toFixed(3).replace(/\.?0+$/, "");
  };
  for (const r of rows) {
    if (Number(r.availText) < Number(r.qtyText)) {
      throw new BusinessRuleError(
        `Insufficient stock for item ${r.productId}: available ${formatQuantity(r.availText)}, requested ${formatQuantity(r.qtyText)}`,
      );
    }
  }
}

/** حساب المجاميع والأسعار — كما في الأصل (مرور أول قبل الإدراج). */
interface ComputedLine {
  resolved: ResolvedSaleLine;
  inputPrice: number;
  inputTax: number;
  uomId: string | null;
  batchId: string | null;
  batchNumber: string | null;
  price: number;
  enteredPrice: number;
  taxRate: number;
  lineTotal: number;
  lineTax: number;
  baseQuantity: number | null;
  enteredQuantity: number | null;
  conversionFactor: number | null;
  quantityIncrement: number | null;
}

async function computeLines(tx: PoolClient, input: CreateSaleInput): Promise<ComputedLine[]> {
  const lines: ComputedLine[] = [];
  let subtotal = 0;
  let taxTotal = 0;

  for (const line of input.items) {
    const resolved = await resolveSaleLine(tx, line);
    const inputPrice = line.unitPrice ?? 0;
    const inputTax = line.taxRate ?? 0;
    const uomId = line.uomId ?? null;

    if (resolved.quantity === null || resolved.quantity <= 0) {
      throw new BusinessRuleError("Every sale line requires a positive quantity");
    }

    let price: number;
    let enteredPrice: number;
    let taxRate: number;
    let baseQuantity: number | null = null;

    if (resolved.productId === null) {
      if ((resolved.serviceName ?? "") === "") {
        throw new BusinessRuleError("Every service line requires a description");
      }
      if (inputPrice < 0 || inputTax < 0 || inputTax > 100) {
        throw new BusinessRuleError(
          `Service line "${resolved.serviceName}" has an invalid price or tax rate`,
        );
      }
      price = inputPrice;
      taxRate = inputTax;
      enteredPrice = inputPrice;
    } else {
      const facts = await productSaleFacts(tx, resolved.productId);
      if (facts === null) {
        throw new BusinessRuleError(`Item ${resolved.productId} is not available for sale`);
      }
      if (facts.sellable !== true) {
        throw new BusinessRuleError(`Item ${resolved.productId} is not marked as sellable`);
      }
      /*
       * سعر السطر: القاعدة الأصلية (RPC القديم) أن السعر يُؤخذ من المدخل
       * كما كتبه الكاشير — تعديل السعر في نقطة البيع قرار تشغيلي مشروع.
       * نرجع لهذا العقد: إن أُرسل سعر صريح نستخدمه كما هو (بنفس وحدة
       * الإدخال)، وإلا نرجع لسعر الكتالوج.
       */
      const inputPriceGiven = typeof line.unitPrice === "number" && line.unitPrice > 0;
      const [conversionFactor, inputBaseQuantity] = await Promise.all([
        productUomFactor(tx, resolved.productId, uomId, "SALE"),
        productQuantityInBase(tx, resolved.productId, line.quantity, uomId, "SALE"),
      ]);
      enteredPrice = inputPriceGiven
        ? line.unitPrice
        : await productUomPrice(tx, resolved.productId, uomId, "SALE");
      baseQuantity = inputBaseQuantity;
      price = roundN(enteredPrice / conversionFactor, 6);
      taxRate = facts.taxRate;
      if (enteredPrice < 0 || taxRate < 0 || taxRate > 100) {
        throw new BusinessRuleError(
          `Item ${resolved.productId} has invalid pricing or tax configuration`,
        );
      }
    }

    const lineTotal = roundN(
      resolved.quantity * (resolved.productId === null ? price : enteredPrice),
      2,
    );
    const lineTax = roundN((lineTotal * taxRate) / 100, 2);
    subtotal += lineTotal;
    taxTotal += lineTax;

    lines.push({
      resolved,
      inputPrice,
      inputTax,
      uomId,
      batchId: line.batchId ?? null,
      batchNumber: line.batchNumber ?? null,
      price,
      enteredPrice,
      taxRate,
      lineTotal,
      lineTax,
      baseQuantity,
      enteredQuantity: line.quantity,
      conversionFactor: resolved.productId === null ? null : null,
      quantityIncrement: null,
    });
  }

  return lines;
}

/** التنفيذ الداخلي داخل معاملة ممرّرة — كما الأصل حرفيًا. */
export async function createSaleInner(
  tx: PoolClient,
  session: ServerSession,
  input: CreateSaleInput,
): Promise<string> {
  const userId = session.userId;
  if (
    !(await hasRole(tx, userId, "owner")) &&
    !(await hasRole(tx, userId, "manager")) &&
    !(await hasRole(tx, userId, "cashier"))
  ) {
    throw new BusinessRuleError("You are not permitted to post sales");
  }

  if (!input.warehouseId) throw new BusinessRuleError("Warehouse is required");
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BusinessRuleError("Cart is empty");
  }
  const discount = input.discount ?? 0;
  if (discount < 0) throw new BusinessRuleError("Discount cannot be negative");
  if ((input.paid ?? 0) < 0) throw new BusinessRuleError("Paid amount cannot be negative");

  const payment = await validatePayment(tx, input);
  await assertStockAvailable(tx, input);

  // حساب المجاميع (مرور واحد — يُعاد استخدام النتيجة عند الإدراج)
  const computed = await computeLines(tx, input);
  let subtotal = 0;
  let taxTotal = 0;
  for (const c of computed) {
    subtotal += c.lineTotal;
    taxTotal += c.lineTax;
  }
  const total = roundN(subtotal + taxTotal - discount, 2);
  if (discount > subtotal + taxTotal || total < 0) {
    throw new BusinessRuleError("Discount cannot exceed the invoice amount");
  }

  // العميل وحد الائتمان
  let systemCustomer = false;
  let customerBalance = 0;
  if (input.customerId) {
    const { rows } = await tx.query<{ balance: string | null; is_system: boolean | null }>(
      `SELECT balance::text, is_system FROM public.customers WHERE id = $1::uuid AND is_active = true FOR UPDATE`,
      [input.customerId],
    );
    if (!rows[0]) throw new BusinessRuleError("Selected customer is unavailable");
    systemCustomer = rows[0].is_system === true;
    // أي ائتمان غير مستخدم يُسدد الفواتير السابقة أولاً وبالترتيب FIFO.
    // تطبيق التخصيص لا يضيف حركة دفتر ثانية: أصل الفاتورة والرصيد الدائن
    // موجودان مسبقاً في دفتر العميل، ونحن نثبت فقط مصدر السداد وحالة الفاتورة.
    await applyCustomerCreditToOldInvoices(tx, {
      customerId: input.customerId,
      invoices: await openInvoicesForCustomer(tx, input.customerId),
      createdBy: userId,
      onApplied: (allocation) =>
        postCustomerCreditSettlementInner(tx, session, {
          customerId: input.customerId!,
          invoiceId: allocation.invoiceId,
          amount: allocation.amount,
          liabilityAccountCode: allocation.liabilityAccountCode,
          entryDate: input.saleDate ?? new Date().toISOString().slice(0, 10),
          creditSourceType: allocation.sourceType,
          creditSourceId: allocation.sourceId,
        }).then(() => undefined),
    });
    // The ledger is the source of truth; customers.balance is only a cache.
    customerBalance = await customerLedgerBalance(tx, input.customerId);
  }

  // سلف ودفعات العميل المقدمة: إذا كان رصيد العميل دائنًا (سالبًا)، يمتلك دفعة مقدمة
  const availableAdvance = Math.max(0, -customerBalance);
  const cashPaid = Math.min(input.paid ?? 0, total);

  if (payment.hasSplits && roundN(payment.splitTotal, 2) !== roundN(cashPaid, 2)) {
    throw new BusinessRuleError(
      `Split breakdown total (${roundN(payment.splitTotal, 2)}) does not match paid amount (${roundN(cashPaid, 2)})`,
    );
  }

  // تخصيص رصيد العميل الدائن تلقائياً للمتبقي من الفاتورة دون مطالبة العميل بنقد مرة ثانية
  const unpaidBeforeAdvance = roundN(total - cashPaid, 2);
  const appliedAdvance = input.customerId
    ? Math.min(availableAdvance, Math.max(0, unpaidBeforeAdvance))
    : 0;
  const effectivePaid = roundN(cashPaid + appliedAdvance, 2);
  const outstanding = roundN(total - effectivePaid, 2);

  if (outstanding > 0 && !input.customerId) {
    throw new BusinessRuleError("A customer is required when the sale has an unpaid amount");
  }
  if (outstanding > 0 && systemCustomer) {
    throw new BusinessRuleError(
      "The system cash customer cannot carry credit — select a real customer for a deferred sale",
    );
  }
  if (outstanding > 0 && input.customerId) {
    const allowed = await customerCreditLimitAllows(
      tx,
      input.customerId,
      roundN(appliedAdvance + outstanding, 2),
    );
    if (!allowed) {
      throw new BusinessRuleError(
        `Credit limit exceeded: current balance 0, requested debt ${outstanding}, limit 0`,
      );
    }
  }

  const invoiceNumber = await nextInvoiceNumber(tx);
  const saleDate = input.saleDate ?? null;
  const postedAt = new Date(
    `${saleDate ?? new Date().toISOString().slice(0, 10)}T${new Date().toISOString().slice(11, 19)}Z`,
  );

  const primaryTender = payment.splits[0];
  const singleVessel =
    !payment.hasSplits && cashPaid > 0 && input.paymentMethod !== "credit"
      ? await resolveSettlementVessel(tx, {
          method: input.paymentMethod,
          paymentMethodId: input.paymentMethodId ?? null,
          cashboxId: input.cashboxId ?? null,
          bankAccountId: input.bankAccountId ?? null,
        })
      : null;
  const invoiceId = await insertSalesInvoice(tx, {
    invoiceNumber,
    customerId: input.customerId ?? null,
    warehouseId: input.warehouseId,
    subtotal,
    discount,
    tax: taxTotal,
    total,
    paid: effectivePaid,
    advanceApplied: appliedAdvance,
    paymentMethod: payment.recordedMethod,
    cashboxId: singleVessel
      ? singleVessel.cashboxId
      : (primaryTender?.cashboxId ?? input.cashboxId ?? null),
    bankAccountId: singleVessel
      ? singleVessel.bankAccountId
      : (primaryTender?.bankAccountId ?? input.bankAccountId ?? null),
    paymentMethodId: input.paymentMethodId ?? primaryTender?.paymentMethodId ?? null,
    note: input.note?.trim() || null,
    createdBy: userId,
    createdAt: postedAt,
  });

  if (input.customerId && appliedAdvance > 0) {
    await allocateCustomerCreditToInvoice(tx, {
      customerId: input.customerId,
      invoiceId,
      amount: appliedAdvance,
      createdBy: userId,
    });
  }

  // سطور الفاتورة وحركات المخزون
  for (const c of computed) {
    if (c.resolved.productId === null) {
      await insertLine(tx, {
        invoiceId,
        line: c,
        lineType: "AD_HOC_SERVICE",
        effect: "NONE",
        warehouseId: input.warehouseId,
        createdBy: userId,
      });
      continue;
    }
    /*
     * الأداء: كل استعلامات السطر مستقلة عن بعضها (قراءات فقط) —
     * تُنفَّذ بالتوازي بدل 5 جولات متتالية عبر قاعدة سحابية بعيدة.
     */
    const [taxRate, conversionFactor, quantityIncrement, baseQty, lineType] = await Promise.all([
      productTaxRate(tx, c.resolved.productId),
      productUomFactor(tx, c.resolved.productId, c.uomId, "SALE"),
      productUomQuantityIncrement(tx, c.resolved.productId, c.uomId),
      productQuantityInBase(tx, c.resolved.productId, c.resolved.quantity, c.uomId, "SALE"),
      itemLineType(tx, c.resolved.productId, false),
    ]);
    /*
     * سعر السطر المُخزن = السعر المحسوب في المرحلة الأولى (الذي يحترم
     * تعديل الكاشير لسعر البيع) — لا إعادة جلب من الكتالوج هنا وإلا
     * اختلفت أرقام الفاتورة المخزنة عن الإجمالي الذي رآه الكاشير.
     */
    const enteredPrice = c.enteredPrice;
    const price = roundN(enteredPrice / conversionFactor, 6);
    const effect = await itemStockEffect(tx, c.resolved.productId, "out");

    if (effect === "STOCK_ISSUE") {
      await postStockDelta(tx, {
        productId: c.resolved.productId,
        warehouseId: input.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: -baseQty,
        unitCost: null,
        movementKind: "ISSUE",
        sourceType: "sales_invoice",
        sourceId: invoiceId,
        note: "POS sale",
        actorId: userId,
        movementTypeLegacy: "sale",
      });
    }

    await insertLine(tx, {
      invoiceId,
      line: c,
      lineType,
      effect,
      warehouseId: input.warehouseId,
      createdBy: userId,
      productId: c.resolved.productId,
      quantity: baseQty,
      enteredQuantity: c.resolved.quantity,
      conversionFactor,
      quantityIncrement,
      enteredPrice,
      price,
      taxRate,
    });
  }

  // مزامنة تواريخ حركات المخزون مع تاريخ البيع
  await syncStockMovementDates(tx, invoiceId, postedAt);

  // ذمة العميل وتسوية الدفعة المقدمة
  if (input.customerId && (appliedAdvance > 0 || outstanding > 0)) {
    const netDebtIncrease = roundN(appliedAdvance + outstanding, 2);
    await tx.query(
      `UPDATE public.customers
          SET balance = round(coalesce(balance, 0) + $2::numeric, 2), updated_at = now()
        WHERE id = $1::uuid`,
      [input.customerId, netDebtIncrease],
    );

    if (appliedAdvance > 0) {
      /*
       * نوع القيد 'credit' وليس 'advance_settlement': قيد
       * customer_ledger_entry_type_check في قاعدة البيانات يقبل
       * (sale, payment, return, adjustment, credit) فقط — أي اسم آخر يُفشل
       * الإدراج ويرمي الإدخال كله، فلا يستطيع عميل لديه رصيد دائن الشراء
       * آجلًا إطلاقًا (كل محاولة بيع تفشل برسالة قاعدة بيانات غير مفهومة).
       * 'credit' هو النوع المعتمد لنفس المعنى في صرف الخزينة.
       *
       * الأثر على الرصيد: مدين = المبلغ المطبَّق، لأن الرصيد الدائن (سالب)
       * في customers.balance هو مجموع (مدين − دائن)، فمدينٌ بهذا المبلغ
       * يعيده نحو الصفر بمقدار ما استُهلك.
       */
      await tx.query(
        `INSERT INTO public.customer_ledger (
           customer_id, entry_type, debit, reference_id, reference_type,
           occurred_at, created_by, source_key, note
         )
         VALUES ($1::uuid, 'credit', $2::numeric, $3::uuid, 'sales_invoice', $4, $5::uuid,
                 $6, 'تسوية دفعة مقدمة على فاتورة مبيعات')
         ON CONFLICT (source_key) DO NOTHING`,
        [
          input.customerId,
          appliedAdvance,
          invoiceId,
          postedAt,
          userId,
          `advance_settle:${invoiceId}`,
        ],
      );
    }

    if (outstanding > 0) {
      await tx.query(
        `INSERT INTO public.customer_ledger (
           customer_id, entry_type, debit, reference_id, reference_type,
           occurred_at, created_by, source_key, note
         )
         VALUES ($1::uuid, 'sale', $2::numeric, $3::uuid, 'sales_invoice', $4, $5::uuid,
                 $6, 'قيد بيع آجل')
         ON CONFLICT (source_key) DO NOTHING`,
        [input.customerId, outstanding, invoiceId, postedAt, userId, `sale:${invoiceId}`],
      );
    }
  }

  // سجل تفاصيل الدفع المجزأ الخاص بالفاتورة فقط عندما لا تُنشأ سجلات customer_payments.
  // التحصيلات المستقلة محفوظة مع payment_id لتجنب تكرارها في الكشوف.
  if (payment.hasSplits && payment.splits.length > 0) {
    for (const s of payment.splits) {
      if (s.amount <= 0) continue;
      await insertCustomerPaymentSplit(tx, {
        customerId: input.customerId ?? null,
        invoiceId,
        method: s.method,
        amount: s.amount,
        occurredAt: postedAt,
        createdBy: userId,
        paymentId: null,
        cashboxId: s.cashboxId,
        bankAccountId: s.bankAccountId,
        paymentMethodId: s.paymentMethodId,
        reference: s.reference,
      });
    }
  }

  await insertAudit(tx, {
    actorId: userId,
    action: "sale.posted",
    entityType: "sales_invoice",
    entityId: invoiceId,
    payload: {
      invoice_number: invoiceNumber,
      warehouse_id: input.warehouseId,
      customer_id: input.customerId ?? null,
      payment_method: payment.recordedMethod,
      total,
      paid: effectivePaid,
      advance_applied: appliedAdvance,
      cash_paid: cashPaid,
      outstanding,
      has_splits: payment.hasSplits,
      split_count: payment.hasSplits ? (input.paymentSplits ?? []).length : 0,
      line_count: input.items.length,
    },
  });

  await postSalesInvoiceRpc(tx, invoiceId, userId);

  return invoiceId;
}

/** إدراج سطر فاتورة — يجمع منطق سطر الخدمة اللحظية وسطر المنتج. */
async function insertLine(
  tx: PoolClient,
  args: {
    invoiceId: string;
    line: ComputedLine;
    lineType: string;
    effect: string;
    warehouseId: string;
    createdBy: string;
    productId?: string;
    quantity?: number;
    enteredQuantity?: number;
    conversionFactor?: number;
    quantityIncrement?: number;
    enteredPrice?: number;
    price?: number;
    taxRate?: number;
  },
): Promise<void> {
  const c = args.line;
  const isAdHoc = c.resolved.productId === null;
  const enteredPrice = isAdHoc ? c.inputPrice : (args.enteredPrice ?? c.enteredPrice);
  const price = isAdHoc ? c.inputPrice : (args.price ?? c.price);
  const taxRate = isAdHoc ? c.inputTax : (args.taxRate ?? c.taxRate);
  const quantity = isAdHoc ? c.resolved.quantity : (args.quantity ?? c.resolved.quantity);
  const enteredQuantity = isAdHoc
    ? c.resolved.quantity
    : (args.enteredQuantity ?? c.resolved.quantity);

  const lineTotal = roundN((enteredQuantity ?? quantity) * enteredPrice, 2);
  const lineTax = roundN((lineTotal * taxRate) / 100, 2);

  const uomId = isAdHoc ? null : (c.uomId ?? (await productBaseUomId(tx, c.resolved.productId!)));
  const itemId = await insertSalesInvoiceItem(tx, {
    invoiceId: args.invoiceId,
    productId: c.resolved.productId,
    description: isAdHoc ? c.resolved.serviceName : null,
    quantity,
    unitPrice: price,
    tax: lineTax,
    total: lineTotal + lineTax,
    lineType: args.lineType,
    stockEffect: args.effect,
    uomId,
    batchId: c.batchId,
    batchNumber: c.batchNumber,
    baseUnitPrice: isAdHoc ? null : price,
    enteredQuantity: isAdHoc ? null : enteredQuantity,
    baseQuantity: isAdHoc ? null : quantity,
    uomConversionFactor: isAdHoc ? null : (args.conversionFactor ?? null),
    enteredUnitPrice: isAdHoc ? null : enteredPrice,
    uomQuantityIncrement: args.quantityIncrement ?? null,
  });

  if (args.lineType === "AD_HOC_SERVICE") {
    await insertAdHocServiceLine(tx, {
      invoiceId: args.invoiceId,
      invoiceItemId: itemId,
      description: c.resolved.serviceName,
      quantity,
      unitPrice: price,
      tax: lineTax,
      total: lineTotal + lineTax,
      createdBy: args.createdBy,
    });
  }
}

/** الغلاف العام: معاملة واحدة ذرّية. */
export function createSale(
  session: ServerSession,
  input: CreateSaleInput,
): Promise<{ invoiceId: string; invoiceNumber: string; total: number; paid: number }> {
  return withTransaction(async (tx) => {
    const invoiceId = await createSaleInner(tx, session, input);
    const { rows } = await tx.query<{ invoice_number: string; total: string; paid: string }>(
      `SELECT invoice_number, total::text, paid::text
         FROM public.sales_invoices WHERE id = $1::uuid`,
      [invoiceId],
    );
    const invoice = rows[0];
    if (!invoice)
      throw new BusinessRuleError("The sale was posted but its invoice could not be reloaded");
    return {
      invoiceId,
      invoiceNumber: invoice.invoice_number,
      total: Number(invoice.total),
      paid: Number(invoice.paid),
    };
  });
}

// ── create_sales_return ─────────────────────────────────────────────────────

export interface ReturnLineInput {
  productId: string;
  quantity: number;
  uomId?: string | null;
  /** سطر الفاتورة الأصلي — غيابه يعني سطر مرتجع من الكتالوج. */
  invoiceItemId?: string | null;
  /** سعر وحدة الإدخال (اختياري في مسار الكتالوج؛ يسقط لسعر الكتالوج). */
  unitPrice?: number | null;
}

export interface CreateSalesReturnInput {
  /**
   * الفاتورة الأصلية — اختيارية منذ شاشة إنشاء المرتجع الموحدة: يمكن للمستخدم
   * إضافة بنود من كتالوج الأصناف مباشرة بدل ربط المرتجع بفاتورة بعينها.
   * إن وُجدت، تُفرض قيودها (نفس العميل والمستودع، الكمية المتبقية القابلة للإرجاع).
   */
  invoiceId?: string | null;
  warehouseId?: string | null;
  customerId?: string | null;
  refundMethod: string;
  note?: string | null;
  /** تاريخ المرتجع (YYYY-MM-DD) — يُحفظ ويُرحَّل عليه القيد المحاسبي. */
  returnDate?: string | null;
  items: ReturnLineInput[];
}

async function groupReturnLines(
  tx: PoolClient,
  invoiceId: string,
  input: CreateSalesReturnInput,
): Promise<Map<string, InvoiceItemFacts & { returnedQty: number }>> {
  const grouped = new Map<string, InvoiceItemFacts & { returnedQty: number }>();
  for (const src of input.items) {
    const facts = await invoiceItemFacts(
      tx,
      invoiceId,
      src.invoiceItemId as string,
      src.productId,
      src.uomId ?? null,
    );
    if (facts === null) {
      throw new BusinessRuleError(
        "Every sales return line must match an original invoice line and its unit",
      );
    }
    const prev = grouped.get(facts.id);
    const add = src.quantity;
    grouped.set(facts.id, {
      ...facts,
      returnedQty: (prev?.returnedQty ?? 0) + add,
    });
  }
  return grouped;
}

export async function createSalesReturnInner(
  tx: PoolClient,
  session: ServerSession,
  input: CreateSalesReturnInput,
): Promise<{ returnId: string }> {
  const userId = session.userId;
  if (!(await isStaff(tx, userId))) throw new AuthorizationError("Forbidden");
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new BusinessRuleError("No items");
  }
  if (
    !["cash", "card", "bank_transfer", "mobile_money", "split", "credit"].includes(
      input.refundMethod,
    )
  ) {
    throw new BusinessRuleError(
      "A return refund method must be one of: cash, card, bank_transfer, mobile_money, split, credit",
    );
  }
  if (!input.warehouseId) {
    throw new BusinessRuleError("Warehouse is required");
  }

  // مسار الكتالوج: المرتجع يُبنى من الأصناف مباشرة بلا فاتورة أصلية.
  if (!input.invoiceId) {
    return createCatalogSalesReturnInner(tx, session, input);
  }

  const inv = await lockInvoice(tx, input.invoiceId);
  if (!inv) {
    throw new BusinessRuleError(`Original invoice ${input.invoiceId} does not exist`);
  }
  if (inv.status === "draft" || inv.status === "cancelled") {
    throw new BusinessRuleError(
      `Invoice ${inv.invoiceNumber} is ${inv.status} - a return needs a confirmed sale`,
    );
  }
  if (input.customerId && inv.customerId !== input.customerId) {
    throw new BusinessRuleError("The return customer does not match the invoice customer");
  }
  if (input.warehouseId && inv.warehouseId !== input.warehouseId) {
    throw new BusinessRuleError(
      `A return must go back to the invoice warehouse (${inv.warehouseId})`,
    );
  }
  const discountFactor =
    inv.subtotal > 0 && inv.discount > 0 ? 1 - Math.min(1, inv.discount / inv.subtotal) : 1;

  // كل سطر مرتجع يجب أن يطابق سطر فاتورة أصلي ووحدته (mod on increment)
  for (const src of input.items) {
    if (!src.invoiceItemId || src.quantity <= 0) {
      throw new BusinessRuleError(
        "Every sales return line must match an original invoice line and its unit",
      );
    }
    const facts = await invoiceItemFacts(
      tx,
      input.invoiceId,
      src.invoiceItemId,
      src.productId,
      src.uomId ?? null,
    );
    if (facts === null) {
      throw new BusinessRuleError(
        "Every sales return line must match an original invoice line and its unit",
      );
    }
    if (
      facts.quantityIncrement > 0 &&
      Math.abs(
        src.quantity / facts.quantityIncrement - Math.round(src.quantity / facts.quantityIncrement),
      ) > 1e-9
    ) {
      throw new BusinessRuleError(
        "Every sales return line must match an original invoice line and its unit",
      );
    }
  }
  // تجميع كل سطر أصلي في سطر مرتجع واحد
  const seen = new Set<string>();
  for (const src of input.items) {
    if (seen.has(src.invoiceItemId as string)) {
      throw new BusinessRuleError("Combine each original invoice line into one return line");
    }
    seen.add(src.invoiceItemId as string);
  }

  const grouped = await groupReturnLines(tx, input.invoiceId, input);
  let sub = 0;
  let tax = 0;
  for (const r of grouped.values()) {
    const baseQty = roundN(r.returnedQty * r.conversionFactor, 6);
    if (baseQty !== roundN(baseQty, 3)) {
      throw new BusinessRuleError(
        `Returned base quantity exceeds the inventory precision for line ${r.id}`,
      );
    }
    const alreadyReturned = await returnedQuantityOnInvoice(
      tx,
      input.invoiceId,
      r.productId!,
      r.id,
    );
    if (alreadyReturned + baseQty > r.soldQuantity) {
      throw new BusinessRuleError(`Return exceeds the remaining quantity on invoice line ${r.id}`);
    }
    sub += roundN((r.unitPrice ?? 0) * baseQty * discountFactor, 2);
    tax += roundN(r.unitTax * baseQty, 2);
  }

  const tot = roundN(sub + tax, 2);
  if (tot <= 0) throw new BusinessRuleError("The return value must be greater than zero");

  const returnNumber = await nextSalesReturnNumber(tx);
  const returnId = await insertSalesReturn(tx, {
    returnNumber,
    invoiceId: input.invoiceId,
    customerId: input.customerId ?? inv.customerId,
    warehouseId: inv.warehouseId,
    subtotal: sub,
    tax,
    total: tot,
    refundMethod: input.refundMethod,
    note: input.note?.trim() || null,
    createdBy: userId,
    returnDate: input.returnDate ?? null,
  });

  for (const r of grouped.values()) {
    const baseQty = roundN(r.returnedQty * r.conversionFactor, 6);
    const lt = roundN(baseQty * roundN(r.unitPrice ?? 0, 6) * discountFactor, 2);
    const ltax = roundN(r.unitTax * baseQty, 2);
    const lineType = await itemLineType(tx, r.productId!, false);
    const effect = await itemStockEffect(tx, r.productId!, "in");

    await insertSalesReturnItem(tx, {
      returnId,
      productId: r.productId!,
      quantity: baseQty,
      unitPrice: roundN(r.unitPrice ?? 0, 6),
      tax: ltax,
      total: lt + ltax,
      lineType,
      invoiceItemId: r.id,
      uomId: r.uomId,
      enteredQuantity: r.returnedQty,
      baseQuantity: baseQty,
      uomConversionFactor: r.conversionFactor,
      enteredUnitPrice: roundN(r.enteredUnitPrice ?? 0, 4),
      uomQuantityIncrement: r.quantityIncrement,
    });

    if (effect === "STOCK_RECEIPT") {
      let returnUnitCost: number | null = null;
      const { rows: origCostRows } = await tx.query<{
        unit_cost: string | null;
        total_cost: string | null;
        quantity: string;
      }>(
        `SELECT unit_cost, total_cost, quantity
           FROM public.stock_movements
          WHERE source_type = 'sales_invoice'
            AND source_id = $1::uuid
            AND product_id = $2::uuid
            AND movement_kind = 'ISSUE'::public.stock_movement_kind
          ORDER BY created_at DESC LIMIT 1`,
        [input.invoiceId, r.productId],
      );
      if (origCostRows.length > 0) {
        const origQty = Math.abs(Number(origCostRows[0].quantity));
        const origTotal = Number(origCostRows[0].total_cost ?? 0);
        if (origQty > 0 && origTotal > 0) {
          returnUnitCost = roundN(origTotal / origQty, 4);
        } else if (origCostRows[0].unit_cost != null) {
          returnUnitCost = Number(origCostRows[0].unit_cost);
        }
      }

      await postStockDelta(tx, {
        productId: r.productId!,
        warehouseId: inv.warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: baseQty,
        unitCost: returnUnitCost,
        movementKind: "RECEIPT",
        sourceType: "sales_return",
        sourceId: returnId,
        note: `Sales return ${returnNumber}`,
        actorId: userId,
        movementTypeLegacy: "sale_return",
      });
    }
  }

  // الأثر على العميل: توزيع بين الذمة والاسترداد النقدي
  const invoiceOutstandingVal = await invoiceOutstanding(tx, input.invoiceId);
  if (inv.customerId) {
    await customerBalanceLock(tx, inv.customerId);

    const creditApplied = roundN(Math.min(tot, invoiceOutstandingVal), 2);
    const cashRefund = roundN(tot - creditApplied, 2);

    if (creditApplied > 0) {
      await applyReturnCreditToInvoice(tx, { invoiceId: input.invoiceId, creditApplied });
      await insertCustomerLedgerEntry(tx, {
        customerId: inv.customerId,
        entryType: "return",
        credit: creditApplied,
        referenceId: returnId,
        referenceType: "sales_return",
        sourceKey: `return:${returnId}`,
        note: "مرتجع مبيعات — خصم من الذمة",
        createdBy: userId,
      });
    } else {
      await markInvoiceReturnedIfSettled(tx, input.invoiceId);
    }

    if (input.refundMethod === "credit" && cashRefund > 0) {
      await insertCustomerLedgerEntry(tx, {
        customerId: inv.customerId,
        entryType: "return",
        credit: cashRefund,
        referenceId: returnId,
        referenceType: "sales_return_credit",
        sourceKey: `return-credit:${returnId}`,
        note: "مرتجع مبيعات — رصيد دائن للعميل",
        createdBy: userId,
      });
    }
    // استرداد نقدي: لا سطر دفتر — الأثر النقدي كامل في القيد المحاسبي.

    await recalculateCustomerBalance(
      tx,
      inv.customerId,
      `مرتجع مبيعات ${returnNumber}`,
      "document_repost",
    );
  }

  // القيد المحاسبي: يعكس الإيراد والضريبة وCOGS
  const lines: JournalLine[] = [];
  const byBucket = new Map<string, number>();
  for (const r of grouped.values()) {
    const bucket = (await productItemClass(tx, r.productId!)) ?? "UNCLASSIFIED";
    const net = roundN(
      (r.unitPrice ?? 0) * roundN(r.returnedQty * r.conversionFactor, 6) * discountFactor,
      2,
    );
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + net);
  }
  for (const [bucket, net] of [...byBucket.entries()].sort()) {
    if (net === 0) continue;
    lines.push({
      account_code: bucket === "BY_PRODUCT" ? "4211" : bucket === "SERVICE" ? "4311" : "4111",
      debit: roundN(net, 2),
      memo: `مرتجع إيراد ${bucket}`,
    });
  }
  if (tax !== 0) {
    lines.push({ account_code: "2311", debit: roundN(tax, 2), memo: "عكس ضريبة القيمة المضافة" });
  }

  // الطرف الدائن
  const invoiceOutstandingFinal = invoiceOutstandingVal;
  const creditAppliedFinal = roundN(Math.min(tot, invoiceOutstandingFinal), 2);
  const cashRefundFinal = roundN(tot - creditAppliedFinal, 2);
  if (input.refundMethod === "credit") {
    lines.push({
      account_code: "1211",
      credit: tot,
      partner_type: "customer",
      partner_id: inv.customerId,
      memo: "عكس ذمم مبيعات — مرتجع آجل",
    });
  } else {
    if (creditAppliedFinal > 0 && inv.customerId) {
      lines.push({
        account_code: "1211",
        credit: creditAppliedFinal,
        partner_type: "customer",
        partner_id: inv.customerId,
        memo: "عكس ذم العميل",
      });
    }
    if (cashRefundFinal > 0) {
      const cashAcct = await resolveDocumentSettlementAccount(
        tx,
        input.refundMethod,
        null,
        null,
        null,
      );
      if (!cashAcct) {
        throw new BusinessRuleError(
          `No ledger account could be resolved for refund tender ${input.refundMethod} — record the refund through the treasury`,
        );
      }
      lines.push({
        account_code: cashAcct,
        credit: cashRefundFinal,
        memo: "استرداد نقدي للعميل",
      });
    }
  }

  // عكس COGS من حركات المرتجع
  const { rows: cogsRows } = await tx.query<{
    item_class: string | null;
    cost: string | null;
  }>(
    `SELECT p.item_class, sum(coalesce(sm.total_cost, 0))::text AS cost
         FROM public.stock_movements sm
         JOIN public.products p ON p.id = sm.product_id
        WHERE sm.source_type = 'sales_return'
          AND sm.source_id = $1::uuid
          AND sm.warehouse_id = $2::uuid
          AND sm.movement_kind = 'RECEIPT'::public.stock_movement_kind
        GROUP BY p.item_class`,
    [returnId, inv.warehouseId],
  );
  for (const r of cogsRows) {
    const cost = Number(r.cost ?? 0);
    if (cost === 0) continue;
    const code =
      r.item_class === "RAW_MATERIAL" ? "1311" : r.item_class === "BY_PRODUCT" ? "1314" : "1313";
    lines.push({
      account_code: code,
      debit: roundN(cost, 2),
      memo: `مرتجع مخزون ${r.item_class}`,
    });
    lines.push({
      account_code: "5111",
      credit: roundN(cost, 2),
      memo: "عكس تكلفة البضاعة المباعة",
    });
  }

  let entryId: string | null = null;
  const debits = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credits = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  if (debits > 0 || credits > 0) {
    entryId = await balanceAndPostReturn(tx, {
      memo: `مرتجع مبيعات ${returnNumber}`,
      sourceType: "sales_return",
      sourceId: returnId,
      lines,
      actorId: userId,
      entryDate: input.returnDate ?? null,
    });
  }

  await insertAudit(tx, {
    actorId: userId,
    action: "sales_return.posted",
    entityType: "sales_return",
    entityId: returnId,
    payload: {
      return_number: returnNumber,
      invoice_id: input.invoiceId,
      customer_id: inv.customerId,
      total: tot,
      customer_credit: creditAppliedFinal,
      cash_refund: cashRefundFinal,
      journal_entry_id: entryId,
    },
  });

  return { returnId };
}

/**
 * مرتجع مبيعات من الكتالوج — بلا فاتورة أصلية.
 *
 * شاشة إنشاء المرتجع تُتيح للعميل إضافة أكثر من صنف مباشرة (كما في شاشة
 * تسجيل المصروف والقيد الافتتاحي). حين لا تكون هناك فاتورة مرتبطة:
 *  - السعر يؤخذ من سطر الإدخال أو من سعر بيع الكتالوج إن لم يُحدَّد.
 *  - الكمية تُحوَّل لوحدة الأساس عبر محرك الوحدات نفسه.
 *  - المخزون يرجع عبر محرك المخزون (postStockDelta) وبتكلفته الحالية.
 *  - العميل إن اختير: يُخصم من ذمته أو يُسجَّل رصيد دائن حسب طريقة الاسترداد.
 *  - القيد المحاسبي يعكس الإيراد والضريبة وتكلفة البضاعة المباعة.
 */
async function createCatalogSalesReturnInner(
  tx: PoolClient,
  session: ServerSession,
  input: CreateSalesReturnInput,
): Promise<{ returnId: string }> {
  const userId = session.userId;
  const warehouseId = input.warehouseId as string;

  const prepared: Array<{
    productId: string;
    uomId: string | null;
    enteredQty: number;
    baseQty: number;
    conversionFactor: number;
    quantityIncrement: number;
    enteredPrice: number;
    unitPrice: number;
    taxRate: number;
    lineTotal: number;
    lineTax: number;
    lineType: string;
    effect: string;
  }> = [];

  let sub = 0;
  let tax = 0;

  for (const src of input.items) {
    if (!src.productId || !(src.quantity > 0)) {
      throw new BusinessRuleError("Every returned item needs a product and a positive quantity");
    }
    const facts = await productSaleFacts(tx, src.productId);
    if (facts === null) {
      throw new BusinessRuleError(`Item ${src.productId} is not available`);
    }
    const [conversionFactor, quantityIncrement, baseQty] = await Promise.all([
      productUomFactor(tx, src.productId, src.uomId ?? null, "SALE"),
      productUomQuantityIncrement(tx, src.productId, src.uomId ?? null),
      productQuantityInBase(tx, src.productId, src.quantity, src.uomId ?? null, "SALE"),
    ]);
    if (quantityIncrement > 0) {
      const ratio = src.quantity / quantityIncrement;
      if (Math.abs(ratio - Math.round(ratio)) > 1e-9) {
        throw new BusinessRuleError(
          `Returned quantity must follow the unit increment ${quantityIncrement}`,
        );
      }
    }
    if (baseQty !== roundN(baseQty, 3)) {
      throw new BusinessRuleError(
        `Returned base quantity exceeds inventory precision for item ${src.productId}`,
      );
    }

    const enteredPrice =
      typeof src.unitPrice === "number" && src.unitPrice > 0
        ? src.unitPrice
        : await productUomPrice(tx, src.productId, src.uomId ?? null, "SALE");
    if (enteredPrice < 0) {
      throw new BusinessRuleError(`Item ${src.productId} has an invalid return price`);
    }
    const unitPrice = roundN(enteredPrice / conversionFactor, 6);
    const taxRate = facts.taxRate;
    if (taxRate < 0 || taxRate > 100) {
      throw new BusinessRuleError(`Item ${src.productId} has an invalid tax configuration`);
    }

    const lineTotal = roundN(baseQty * unitPrice, 2);
    const lineTax = roundN((lineTotal * taxRate) / 100, 2);
    sub += lineTotal;
    tax += lineTax;

    const effect = await itemStockEffect(tx, src.productId, "in");

    prepared.push({
      productId: src.productId,
      uomId: src.uomId ?? null,
      enteredQty: src.quantity,
      baseQty,
      conversionFactor,
      quantityIncrement,
      enteredPrice,
      unitPrice,
      taxRate,
      lineTotal,
      lineTax,
      lineType: await itemLineType(tx, src.productId, false),
      effect,
    });
  }

  const tot = roundN(sub + tax, 2);
  if (tot <= 0) throw new BusinessRuleError("The return value must be greater than zero");

  // عميل محدد فقط هو ما يحمل ذمة — الكاشير قد يُرجع بضاعة لعميل نقدي مجهول.
  const customerId = input.customerId ?? null;
  if (customerId) {
    const { rows } = await tx.query<{ is_system: boolean | null }>(
      `SELECT is_system FROM public.customers WHERE id = $1::uuid AND is_active = true FOR UPDATE`,
      [customerId],
    );
    if (!rows[0]) throw new BusinessRuleError("Selected customer is unavailable");
  }
  if (input.refundMethod === "credit" && !customerId) {
    throw new BusinessRuleError(
      "A credit return needs a registered customer - the cash customer cannot hold credit",
    );
  }

  const returnNumber = await nextSalesReturnNumber(tx);
  const returnId = await insertSalesReturn(tx, {
    returnNumber,
    invoiceId: null,
    customerId,
    warehouseId,
    subtotal: sub,
    tax,
    total: tot,
    refundMethod: input.refundMethod,
    note: input.note?.trim() || null,
    createdBy: userId,
    returnDate: input.returnDate ?? null,
  });

  for (const p of prepared) {
    await insertSalesReturnItem(tx, {
      returnId,
      productId: p.productId,
      quantity: p.baseQty,
      unitPrice: p.unitPrice,
      tax: p.lineTax,
      total: p.lineTotal + p.lineTax,
      lineType: p.lineType,
      invoiceItemId: null,
      uomId: p.uomId,
      enteredQuantity: p.enteredQty,
      baseQuantity: p.baseQty,
      uomConversionFactor: p.conversionFactor,
      enteredUnitPrice: roundN(p.enteredPrice, 4),
      uomQuantityIncrement: p.quantityIncrement,
    });

    // تكلفة الإرجاع = متوسط تكلفة آخر استلام/حركة مخزون للصنف في المستودع
    let unitCost: number | null = null;
    const { rows: costRows } = await tx.query<{ unit_cost: string | null }>(
      `SELECT unit_cost
         FROM public.stock_movements
        WHERE product_id = $1::uuid
          AND warehouse_id = $2::uuid
          AND unit_cost IS NOT NULL
        ORDER BY created_at DESC LIMIT 1`,
      [p.productId, warehouseId],
    );
    if (costRows[0]?.unit_cost != null) unitCost = Number(costRows[0].unit_cost);

    if (p.effect === "STOCK_RECEIPT") {
      await postStockDelta(tx, {
        productId: p.productId,
        warehouseId,
        ownerType: "COMPANY",
        ownerId: null,
        signedQty: p.baseQty,
        unitCost,
        movementKind: "RECEIPT",
        sourceType: "sales_return",
        sourceId: returnId,
        note: `Sales return ${returnNumber}`,
        actorId: userId,
        movementTypeLegacy: "sale_return",
      });
    }
  }

  // أثر العميل: خصم من الذمة إن كان مديناً، وإلا رصيد دائن (مرتجع آجل/رصيد).
  if (customerId) {
    await customerBalanceLock(tx, customerId);
    if (input.refundMethod === "credit") {
      await insertCustomerLedgerEntry(tx, {
        customerId,
        entryType: "return",
        credit: tot,
        referenceId: returnId,
        referenceType: "sales_return_credit",
        sourceKey: `return-credit:${returnId}`,
        note: "مرتجع مبيعات — رصيد دائن للعميل",
        createdBy: userId,
      });
    } else {
      const { rows: balRows } = await tx.query<{ balance: string | null }>(
        `SELECT balance::text FROM public.customers WHERE id = $1::uuid`,
        [customerId],
      );
      const currentDebt = Math.max(0, Number(balRows[0]?.balance ?? 0));
      const creditApplied = roundN(Math.min(tot, currentDebt), 2);
      const surplus = roundN(tot - creditApplied, 2);
      if (creditApplied > 0) {
        await insertCustomerLedgerEntry(tx, {
          customerId,
          entryType: "return",
          credit: creditApplied,
          referenceId: returnId,
          referenceType: "sales_return",
          sourceKey: `return:${returnId}`,
          note: "مرتجع مبيعات — خصم من الذمة",
          createdBy: userId,
        });
      }
      if (surplus > 0) {
        await insertCustomerLedgerEntry(tx, {
          customerId,
          entryType: "return",
          credit: surplus,
          referenceId: returnId,
          referenceType: "sales_return_credit",
          sourceKey: `return-surplus:${returnId}`,
          note: "مرتجع مبيعات — استرداد نقدي أسقط الذمة",
          createdBy: userId,
        });
      }
    }
    await recalculateCustomerBalance(
      tx,
      customerId,
      `مرتجع مبيعات ${returnNumber}`,
      "document_repost",
    );
  }

  // القيد: عكس الإيراد والضريبة + إعادة المخزون وتكلفته.
  const lines: JournalLine[] = [];
  const byBucket = new Map<string, number>();
  for (const p of prepared) {
    const bucket = (await productItemClass(tx, p.productId)) ?? "UNCLASSIFIED";
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + p.lineTotal);
  }
  for (const [bucket, net] of [...byBucket.entries()].sort()) {
    if (net === 0) continue;
    lines.push({
      account_code: bucket === "BY_PRODUCT" ? "4211" : bucket === "SERVICE" ? "4311" : "4111",
      debit: roundN(net, 2),
      memo: `مرتجع إيراد ${bucket}`,
    });
  }
  if (tax !== 0) {
    lines.push({ account_code: "2311", debit: roundN(tax, 2), memo: "عكس ضريبة القيمة المضافة" });
  }

  if (input.refundMethod === "credit") {
    lines.push({
      account_code: "1211",
      credit: tot,
      partner_type: "customer",
      partner_id: customerId,
      memo: "عكس ذمم مبيعات — مرتجع آجل",
    });
  } else {
    const cashAcct = await resolveDocumentSettlementAccount(
      tx,
      input.refundMethod,
      null,
      null,
      null,
    );
    if (!cashAcct) {
      throw new BusinessRuleError(
        `No ledger account could be resolved for refund tender ${input.refundMethod} — record the refund through the treasury`,
      );
    }
    lines.push({
      account_code: cashAcct,
      credit: tot,
      memo: "استرداد نقدي للعميل",
    });
  }

  const { rows: cogsRows } = await tx.query<{ item_class: string | null; cost: string | null }>(
    `SELECT p.item_class, sum(coalesce(sm.total_cost, 0))::text AS cost
       FROM public.stock_movements sm
       JOIN public.products p ON p.id = sm.product_id
      WHERE sm.source_type = 'sales_return'
        AND sm.source_id = $1::uuid
        AND sm.warehouse_id = $2::uuid
        AND sm.movement_kind = 'RECEIPT'::public.stock_movement_kind
      GROUP BY p.item_class`,
    [returnId, warehouseId],
  );
  for (const r of cogsRows) {
    const cost = Number(r.cost ?? 0);
    if (cost === 0) continue;
    const code =
      r.item_class === "RAW_MATERIAL" ? "1311" : r.item_class === "BY_PRODUCT" ? "1314" : "1313";
    lines.push({ account_code: code, debit: roundN(cost, 2), memo: `مرتجع مخزون ${r.item_class}` });
    lines.push({
      account_code: "5111",
      credit: roundN(cost, 2),
      memo: "عكس تكلفة البضاعة المباعة",
    });
  }

  const debits = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credits = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  let entryId: string | null = null;
  if (debits > 0 || credits > 0) {
    entryId = await balanceAndPostReturn(tx, {
      memo: `مرتجع مبيعات ${returnNumber}`,
      sourceType: "sales_return",
      sourceId: returnId,
      lines,
      actorId: userId,
      entryDate: input.returnDate ?? null,
    });
  }

  await insertAudit(tx, {
    actorId: userId,
    action: "sales_return.posted",
    entityType: "sales_return",
    entityId: returnId,
    payload: {
      return_number: returnNumber,
      invoice_id: null,
      source: "catalog",
      customer_id: customerId,
      total: tot,
      journal_entry_id: entryId,
    },
  });

  return { returnId };
}

/** الغلاف العام: معاملة واحدة ذرّية. */
export function createSalesReturn(
  session: ServerSession,
  input: CreateSalesReturnInput,
): Promise<{ returnId: string }> {
  return withTransaction((tx) =>
    createSalesReturnInner(tx, session, input).then((r) => ({ returnId: r.returnId })),
  );
}

async function productItemClass(tx: PoolClient, productId: string): Promise<string | null> {
  const { rows } = await tx.query<{ item_class: string | null }>(
    "SELECT item_class::text FROM public.products WHERE id = $1::uuid",
    [productId],
  );
  return rows[0]?.item_class ?? null;
}

// ── adjust_loyalty ──────────────────────────────────────────────────────────

export interface AdjustLoyaltyInput {
  customerId: string;
  points: number;
  kind: "earn" | "redeem" | "adjust";
  note?: string | null;
}

export async function adjustLoyalty(
  session: ServerSession,
  input: AdjustLoyaltyInput,
): Promise<{ transactionId: string }> {
  return withTransaction(async (tx) => {
    if (!(await isStaff(tx, session.userId))) throw new AuthorizationError("Forbidden");
    if (!["earn", "redeem", "adjust"].includes(input.kind)) {
      throw new BusinessRuleError("Invalid kind");
    }
    const transactionId = await insertLoyaltyTransaction(tx, {
      customerId: input.customerId,
      points: input.points,
      kind: input.kind,
      note: input.note ?? null,
      createdBy: session.userId,
    });
    await applyLoyaltyPoints(tx, {
      customerId: input.customerId,
      kind: input.kind,
      points: input.points,
    });
    return { transactionId };
  });
}
