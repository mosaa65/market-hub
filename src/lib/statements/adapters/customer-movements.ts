/**
 * حركات العميل الموحّدة — مصدر واحد لبطاقة العميل وسجل الفواتير والسدادات.
 *
 * المشكلة التي يحلها هذا الملف
 * ─────────────────────────────
 * كانت بطاقة العميل تقرأ `sales_invoices` ثم تحصي «المشتريات» من `total`
 * (الفاتورة كاملة)، وتحصي «المدفوعات» من جدول `customer_payments` وحده.
 * لكن البيع النقدي لا ينشئ صفًا في `customer_payments` إطلاقًا — دفعُه
 * يُحفظ في `customer_payment_splits` (أو لا يُحفظ إن كان بوسيلة واحدة).
 * النتيجة أن كل بيع نقدي يزيد «المشتريات» ويغيب عن «المدفوعات»، فيبدو رصيد
 * العميل مدينًا وهو خالص.
 *
 * القاعدة الملزمة هنا
 * ────────────────────
 *   • المبالغ تُقرأ من `customer_ledger` وحده: هو الدفتر الذي تحسبه تقارير
 *     الذمم وكشف الحساب، فأي جمع من جداول المستندات يفتح مصدر حقيقة ثانيًا.
 *   • الدور يُقرأ من المستند: هل الحركة فاتورة أم سند قبض أم رصيد افتتاحي.
 *   • الدفتر القديم (قبل هذا الإصلاح) سجّل فواتير الآجل بالمبلغ المتبقي فقط.
 *     لذلك يُكمَّل النقص من حقائق الفاتورة المحفوظة (الدفعة المقدمة المطبَّقة)
 *     ويُثبت ما لا أثر له في الدفتر (رصيد عميل دائن سابق استُهلك في الفاتورة).
 *     المكمَّل يُعلَّم `meta.derivedFrom` ليبقى مرئيًا وقابلًا للتدقيق.
 */
import { supabase } from "@/integrations/supabase/client";
import { customerLedgerTable } from "../untyped";
import { withCurrencySymbol } from "@/lib/format";
import { formatAmountNumber } from "@/lib/format-preferences";

/** نوع السطر في سجل العميل */
export type CustomerMovementKind = "invoice" | "receipt" | "refund" | "opening" | "adjustment";

export interface CustomerMovementAllocation {
  invoiceNumber: string;
  invoiceId: string;
  amount: number;
}

export interface CustomerMovement {
  /** `ledger:<id>` — مفتاح مستقر للترتيب ومفاتيح React */
  id: string;
  /** تاريخ حدوث الحركة (ISO) — مصدر الترتيب الزمني الوحيد */
  occurredAt: string;
  kind: CustomerMovementKind;
  /** المبلغ بلا إشارة: إجمالي الفاتورة، أو قيمة السند، أو مبلغ الافتتاحي */
  amount: number;
  /** الزيادة في ذمة العميل (مدين) */
  debit: number;
  /** الانخفاض في ذمة العميل (دائن) */
  credit: number;
  /** رقم الفاتورة / السند / مستند الافتتاحي */
  reference: string | null;
  /** البيان المخزَّن في الدفتر */
  description: string | null;
  /** نص تفصيل الوسائل إن وُجد: «نقدي 5,000 | بطاقة 3,000» */
  tenderBreakdown: string | null;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  originalAmount?: number | null;
  /** حالة الفاتورة — للفواتير فقط */
  paymentStatus: "paid" | "partial" | "unpaid" | "zero" | null;
  /** إجمالي الفاتورة وحالتها السدادية — للفواتير فقط */
  invoice: {
    id: string;
    number: string | null;
    total: number;
    paid: number;
    remaining: number;
  } | null;
  /** الفواتير التي خُصص لها هذا السند كما سُجلت وقت الترحيل */
  appliedInvoices: CustomerMovementAllocation[] | null;
  /** ما لم يُخصَّص من السند وبقي رصيدًا دائنًا للعميل */
  retainedCredit: number;
  /** مصدر المبلغ إن لم يكن صفَّ دفتر أصليًا (تدقيق) */
  derivedFrom: string | null;
  /** تصنيف مصدر الصف: دفتري أصلي أم مشتق من مستند أم معلوماتي */
  sourceKind: "ledger" | "derived" | "informational" | "unclassified";
  /** المفتاح المصدر إن وُجد */
  sourceKey: string | null;
  /** تفاصيل المرتجع إن كانت الحركة مرتجع بيع */
  returnInfo?: {
    id: string;
    returnNumber: string | null;
    total: number;
    partySettledAmount: number;
    cashRefundAmount: number;
  } | null;
}

export interface CustomerMovementsResult {
  movements: CustomerMovement[];
  /** الرصيد الحقيقي = مجموع (مدين − دائن) لكل الدفتر */
  ledgerBalance: number;
  /** هل عثرنا على أي حركة أصلًا؟ */
  hasLedgerData: boolean;
  /** هل تعذّر جلب مصدر إثراء اختياري؟ */
  partialData?: boolean;
  /** تحذيرات عدم اكتمال الإثراء */
  warnings?: string[];
}

interface LedgerRow {
  id: string;
  entry_type: string;
  debit: number | string | null;
  credit: number | string | null;
  occurred_at: string;
  note: string | null;
  reference_id: string | null;
  reference_type: string | null;
  source_key: string | null;
}

interface InvoiceRow {
  id: string;
  invoice_number: string | null;
  created_at: string;
  total: number | string | null;
  paid: number | string | null;
  payment_method: string | null;
  status: string;
  customer_payment_splits?: Array<{
    method?: string | null;
    amount?: number | string | null;
    currency_code?: string | null;
    exchange_rate?: number | string | null;
    original_amount?: number | string | null;
  }> | null;
}

interface PaymentRow {
  id: string;
  invoice_id: string | null;
  amount: number | string | null;
  payment_date: string;
  created_at: string;
  note: string | null;
  payment_method: string | null;
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
  sales_invoices?: { invoice_number: string | null } | null;
}

interface PaymentAllocationRow {
  payment_id: string;
  invoice_id: string;
  amount: number | string | null;
}

interface SalesReturnRow {
  id: string;
  return_number: string | null;
  invoice_id: string | null;
  total: number | string | null;
  refund_method: string | null;
  note: string | null;
  created_at: string;
  party_settled_amount?: number | string | null;
  cash_refund_amount?: number | string | null;
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const abs = (value: unknown) => Math.abs(Number(value ?? 0)) || 0;

const METHOD_LABELS: Record<string, string> = {
  cash: "نقدي",
  card: "بطاقة",
  bank_transfer: "تحويل بنكي",
  mobile_money: "محفظة إلكترونية",
  cheque: "شيك",
  credit: "آجل",
};

function formatSplits(splits: InvoiceRow["customer_payment_splits"]): string | null {
  if (!Array.isArray(splits) || splits.length === 0) return null;
  const parts = splits
    .map((part) => {
      const method = String(part.method ?? "").trim();
      const amount = Number(part.amount ?? 0);
      if (!method || amount <= 0) return null;
      const code = part.currency_code?.trim().toUpperCase();
      const original = Number(part.original_amount ?? amount);
      const rate = Number(part.exchange_rate ?? 1);
      const detail =
        code && (original !== amount || rate !== 1)
          ? ` — ${formatAmountNumber(original)} ${code} × ${formatAmountNumber(rate)} = ${formatAmountNumber(amount)} YER`
          : "";
      return `${METHOD_LABELS[method] ?? method} ${formatAmountNumber(amount)}${detail}`;
    })
    .filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" | ") : null;
}

function paymentStatusOf(total: number, paid: number): CustomerMovement["paymentStatus"] {
  if (total <= 0) return "zero";
  if (paid + 0.005 >= total) return "paid";
  return paid > 0 ? "partial" : "unpaid";
}

/**
 * يقرأ تخصيصات السندات المسجلة وقت الترحيل؛ لا يعيد توزيعها حسب الأرصدة الحالية
 * حتى لا تتغير روابط السندات القديمة عند سداد فاتورة لاحقًا.
 */
function kindOf(entryType: string, referenceType: string | null): CustomerMovementKind {
  if (referenceType === "opening_balance") return "opening";
  if (entryType === "sale") return "invoice";
  if (entryType === "payment") return "receipt";
  /*
   * يميز المصدر الاسترداد لأن نوع الدفتر وحده لا يصف اتجاه هذا المستند.
   */
  return "adjustment";
}

/** الاسترداد يُستدل عليه من المفتاح لا من entry_type (المحصمور بالنوع). */
function isRefundRow(sourceKey: string | null): boolean {
  return typeof sourceKey === "string" && sourceKey.startsWith("customer_refund:");
}

/**
 * يقرأ حركات العميل ويوحّدها. صفر حسابات مالية هنا غير الجمع المباشر.
 */
export async function loadCustomerMovements(customerId: string): Promise<CustomerMovementsResult> {
  const ledgerRes = await customerLedgerTable<LedgerRow>()
    .select(
      "id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key",
    )
    .eq("customer_id", customerId)
    .order("occurred_at", { ascending: true })
    .order("id", { ascending: true });

  // نوع موحّد للاستعلامين (مع/بدون علاقة التقسيم) لتجنّب تعارض الأنواع عند الاحتياط
  let invoicesRes: { data: unknown[] | null; error: { message: string } | null } = await supabase
    .from("sales_invoices")
    .select(
      "id, invoice_number, created_at, total, paid, payment_method, status, customer_payment_splits(method, amount)",
    )
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true });
  if (
    invoicesRes.error &&
    /customer_payment_splits|relationship .* does not exist|could not find a relationship/i.test(
      invoicesRes.error.message,
    )
  ) {
    invoicesRes = await supabase
      .from("sales_invoices")
      .select("id, invoice_number, created_at, total, paid, payment_method, status")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: true });
  }

  const paymentsRes = await supabase
    .from("customer_payments")
    .select(
      "id, invoice_id, amount, payment_date, created_at, note, payment_method, currency_code, exchange_rate, original_amount, sales_invoices(invoice_number)",
    )
    .eq("customer_id", customerId)
    .order("payment_date", { ascending: true });
  const allocationRes = await (supabase as any)
    .from("customer_payment_allocations")
    .select("payment_id, invoice_id, amount")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true });

  const warnings: string[] = [];
  let returnsRows: SalesReturnRow[] = [];
  let returnsRes = await (supabase as any)
    .from("sales_returns")
    .select(
      "id, return_number, invoice_id, total, refund_method, note, created_at, party_settled_amount, cash_refund_amount",
    )
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true });
  if (
    returnsRes.error &&
    /party_settled_amount|cash_refund_amount|column .* does not exist/i.test(
      String(returnsRes.error.message ?? ""),
    )
  ) {
    returnsRes = await (supabase as any)
      .from("sales_returns")
      .select("id, return_number, invoice_id, total, refund_method, note, created_at")
      .eq("customer_id", customerId)
      .order("created_at", { ascending: true });
  }
  if (returnsRes.error) {
    warnings.push(`تعذّر إثراء مرتجعات المبيعات: ${returnsRes.error.message}`);
  } else {
    returnsRows = (returnsRes.data ?? []) as SalesReturnRow[];
  }

  if (ledgerRes.error) throw new Error(ledgerRes.error.message);
  if (invoicesRes.error) throw invoicesRes.error;
  if (paymentsRes.error) throw paymentsRes.error;
  if (allocationRes.error) throw allocationRes.error;

  const ledgerRowsList = (ledgerRes.data ?? []) as LedgerRow[];
  const invoiceRows = (invoicesRes.data ?? []) as unknown as InvoiceRow[];
  const paymentRows = (paymentsRes.data ?? []) as unknown as PaymentRow[];

  const invoiceById = new Map(invoiceRows.map((row) => [row.id, row]));
  const paymentById = new Map(paymentRows.map((row) => [row.id, row]));
  const returnById = new Map(returnsRows.map((row) => [row.id, row]));
  const correctedLegacyRefunds = new Set(
    ledgerRowsList
      .map((row) => row.source_key)
      .filter((key): key is string => key?.startsWith("customer_refund_sign_fix:") === true)
      .map((key) => key.slice("customer_refund_sign_fix:".length)),
  );
  const ledgerCompositeRefs = new Set<string>();
  const ledgerSourceKeys = new Set<string>();
  for (const row of ledgerRowsList) {
    if (row.reference_type && row.reference_id) {
      ledgerCompositeRefs.add(`${row.reference_type}:${row.reference_id}`);
    }
    if (row.source_key) {
      ledgerSourceKeys.add(row.source_key);
    }
  }
  const allocations = new Map<string, CustomerMovementAllocation[]>();
  for (const allocation of (allocationRes.data ?? []) as PaymentAllocationRow[]) {
    const invoice = invoiceById.get(allocation.invoice_id);
    if (!invoice) continue;
    const current = allocations.get(allocation.payment_id) ?? [];
    current.push({
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoice_number ?? "—",
      amount: round2(Number(allocation.amount ?? 0)),
    });
    allocations.set(allocation.payment_id, current);
  }

  const movements: CustomerMovement[] = [];
  /** فواتير لها سطر بيع في الدفتر — لتفادي التكرار عند الإكمال */
  const invoicedInLedger = new Set<string>();
  for (const row of ledgerRowsList) {
    if (row.source_key?.startsWith("customer_refund_sign_fix:") === true) continue;
    // تسوية الرصيد الدائن على فاتورة لها سطر مستقل في sales_invoices.
    // عرض هذا القيد كسطر حركة إضافي يجعل الفاتورة تظهر مرتين في ملف العميل.
    if (row.source_key?.startsWith("advance_settle:") === true) continue;
    const referenceType = row.reference_type;
    const isAdvanceReceipt = row.source_key?.startsWith("advance-payment:") === true;
    const kind = isRefundRow(row.source_key)
      ? "refund"
      : isAdvanceReceipt
        ? "receipt"
        : kindOf(row.entry_type, referenceType);
    let debit = abs(row.debit);
    let credit = abs(row.credit);
    if (
      isRefundRow(row.source_key) &&
      row.reference_id &&
      correctedLegacyRefunds.has(row.reference_id)
    ) {
      debit = credit;
      credit = 0;
    }

    let reference: string | null = null;
    let tenderBreakdown: string | null = null;
    let invoice: CustomerMovement["invoice"] = null;
    let appliedInvoices: CustomerMovementAllocation[] | null = null;
    let derivedFrom: string | null = null;
    let amount = round2(debit || credit);

    let returnInfo: CustomerMovement["returnInfo"] = null;
    if (referenceType === "sales_invoice" && row.reference_id) {
      if (kind === "invoice") invoicedInLedger.add(row.reference_id);
      const inv = invoiceById.get(row.reference_id);
      if (inv) {
        reference = inv.invoice_number;
        tenderBreakdown = formatSplits(inv.customer_payment_splits);
        const total = Number(inv.total ?? 0);
        const paid = Number(inv.paid ?? 0);
        invoice = {
          id: inv.id,
          number: inv.invoice_number,
          total: round2(total),
          paid: round2(paid),
          remaining: round2(Math.max(0, total - paid)),
        };
        /*
         * الدفتر القديم سجّل فواتير الآجل بالمبلغ المتبقي فقط (أو لم يسجّل
         * الفاتورة النقدية إطلاقًا)، فكان «إجمالي المشتريات» أقل من حقيقة
         * الفواتير. هنا نعيد المبلغ إلى إجمالي الفاتورة ونحافظ على أثر الرصيد ثابتًا.
         */
        if (kind === "invoice" && total > 0 && Math.abs(debit - total) > 0.01) {
          amount = round2(total);
          derivedFrom = "invoice.total";
        }
      }
    } else if (referenceType === "customer_payment" && row.reference_id) {
      const pay = paymentById.get(row.reference_id);
      if (pay) {
        reference = pay.sales_invoices?.invoice_number ?? null;
        appliedInvoices = allocations.get(pay.id) ?? [];
      }
    } else if (referenceType === "sales_return" && row.reference_id) {
      const ret = returnById.get(row.reference_id);
      if (ret) {
        const retTotal = round2(Number(ret.total ?? 0));
        const partySettledAmount = round2(Number(ret.party_settled_amount ?? credit));
        const cashRefundAmount = round2(Number(ret.cash_refund_amount ?? 0));
        reference = ret.return_number ?? null;
        returnInfo = {
          id: ret.id,
          returnNumber: ret.return_number,
          total: retTotal,
          partySettledAmount,
          cashRefundAmount,
        };
      }
    } else if (referenceType === "opening_balance" && row.reference_id) {
      reference = row.note ?? null;
    }

    const normalizedType = String(row.entry_type ?? "")
      .trim()
      .toLowerCase();
    const isKnownEntryType = [
      "sale",
      "payment",
      "return",
      "adjustment",
      "credit",
      "opening",
      "opening_balance",
      "advance_settlement",
    ].includes(normalizedType);

    movements.push({
      id: `ledger:${row.id}`,
      occurredAt:
        isRefundRow(row.source_key) &&
        row.reference_id &&
        correctedLegacyRefunds.has(row.reference_id)
          ? (paymentById.get(row.reference_id)?.created_at ?? row.occurred_at)
          : row.occurred_at,
      kind,
      amount,
      debit: round2(debit),
      credit: round2(credit),
      reference,
      description: row.note,
      tenderBreakdown,
      paymentStatus: invoice ? paymentStatusOf(invoice.total, invoice.paid) : null,
      invoice,
      appliedInvoices,
      retainedCredit: 0,
      derivedFrom,
      sourceKind: isKnownEntryType ? "ledger" : "unclassified",
      sourceKey: row.source_key,
      returnInfo,
    });
  }

  /*
   * سندات قبض قديمة لم تُكتب في الدفتر أصلًا: نستنتجها من جدول المستندات كي
   * لا تختفي مدفوعات مسجّلة. تُعلَّم sourceKind = "derived" لتبقى واضحة في التدقيق.
   */
  for (const pay of paymentRows) {
    const alreadyInLedger =
      ledgerCompositeRefs.has(`customer_payment:${pay.id}`) ||
      ledgerSourceKeys.has(`customer_payment:${pay.id}`) ||
      ledgerSourceKeys.has(`advance-payment:${pay.id}`);
    if (alreadyInLedger) continue;

    const applied = allocations.get(pay.id) ?? [];
    movements.push({
      id: `payment:${pay.id}`,
      occurredAt: `${pay.payment_date.slice(0, 10)}T12:00:00Z`,
      kind: "receipt",
      amount: round2(Number(pay.amount ?? 0)),
      debit: 0,
      credit: round2(Number(pay.amount ?? 0)),
      reference: pay.sales_invoices?.invoice_number ?? null,
      description:
        [
          pay.note,
          pay.currency_code && Number(pay.original_amount ?? pay.amount) !== Number(pay.amount ?? 0)
            ? `دفع ${withCurrencySymbol(formatAmountNumber(Number(pay.original_amount)), pay.currency_code)} بسعر ${formatAmountNumber(Number(pay.exchange_rate ?? 1))} = ${withCurrencySymbol(formatAmountNumber(Number(pay.amount)), "YER")}`
            : null,
        ]
          .filter(Boolean)
          .join(" — ") || "سند قبض",
      tenderBreakdown: null,
      paymentStatus: null,
      invoice: null,
      appliedInvoices: applied,
      retainedCredit: 0,
      derivedFrom: "customer_payments",
      sourceKind: "derived",
      sourceKey: `derived:customer_payment:${pay.id}`,
    });
  }

  /*
   * فاتورة بيع دون أي سطر في الدفتر (مثل بيع نقدي مسدّد بالكامل):
   * تُعرض كمعلومة مستندية (sourceKind = "informational") لا تُدخل في رصيد الذمم.
   */
  for (const inv of invoiceRows) {
    if (
      invoicedInLedger.has(inv.id) ||
      ledgerCompositeRefs.has(`sales_invoice:${inv.id}`) ||
      ledgerSourceKeys.has(`sales_invoice:${inv.id}`)
    ) {
      continue;
    }
    if (inv.status === "cancelled") continue;
    const total = Number(inv.total ?? 0);
    const paid = Number(inv.paid ?? 0);
    if (total <= 0) continue;

    const isSettledCash = paid + 0.005 >= total;
    movements.push({
      id: `invoice:${inv.id}`,
      occurredAt: inv.created_at,
      kind: "invoice",
      amount: round2(total),
      // نعرض القيمة الإجمالية حتى للفواتير المسددة، دون أن تدخل هذه الحركة المعلوماتية في الذمة.
      debit: round2(total),
      credit: round2(Math.min(paid, total)),
      reference: inv.invoice_number,
      description: inv.invoice_number ? `فاتورة ${inv.invoice_number}` : "فاتورة بيع",
      tenderBreakdown: formatSplits(inv.customer_payment_splits),
      paymentStatus: paymentStatusOf(total, paid),
      invoice: {
        id: inv.id,
        number: inv.invoice_number,
        total: round2(total),
        paid: round2(paid),
        remaining: round2(Math.max(0, total - paid)),
      },
      appliedInvoices: null,
      retainedCredit: 0,
      derivedFrom: "sales_invoices",
      sourceKind: isSettledCash ? "informational" : "derived",
      sourceKey: `${isSettledCash ? "info" : "derived"}:sales_invoice:${inv.id}`,
    });
  }

  /*
   * تسمية سند التحصيل: عندما يُحصَّل كامل المبلغ من عميل كان له رصيد دائن،
   * يبقى الجزء غير المخصص في الدفتر رصيدًا دائنًا.
   */
  for (const movement of movements) {
    if (movement.kind !== "receipt" || !movement.appliedInvoices) continue;
    const appliedTotal = movement.appliedInvoices.reduce((sum, row) => sum + row.amount, 0);
    movement.retainedCredit = round2(Math.max(0, movement.credit - appliedTotal));
  }

  movements.sort((a, b) => {
    if (a.occurredAt !== b.occurredAt) return a.occurredAt < b.occurredAt ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const ledgerBalance = round2(
    ledgerRowsList.reduce((sum, row) => sum + abs(row.debit) - abs(row.credit), 0),
  );

  return {
    movements,
    ledgerBalance,
    hasLedgerData: ledgerRowsList.length > 0,
    partialData: warnings.length > 0,
    warnings,
  };
}
