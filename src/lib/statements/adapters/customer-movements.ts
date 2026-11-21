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
  /** على أي فواتير وُزّع هذا السند (FIFO) — للسندات فقط */
  appliedInvoices: CustomerMovementAllocation[] | null;
  /** ما لم يُخصَّص من السند وبقي رصيدًا دائنًا للعميل */
  retainedCredit: number;
  /** مصدر المبلغ إن لم يكن صفَّ دفتر أصليًا (تدقيق) */
  derivedFrom: string | null;
}

export interface CustomerMovementsResult {
  movements: CustomerMovement[];
  /** الرصيد الحقيقي = مجموع (مدين − دائن) لكل الدفتر */
  ledgerBalance: number;
  /** هل عثرنا على أي حركة أصلًا؟ */
  hasLedgerData: boolean;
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
  }> | null;
}

interface PaymentRow {
  id: string;
  invoice_id: string | null;
  amount: number | string | null;
  payment_date: string;
  note: string | null;
  payment_method: string | null;
  sales_invoices?: { invoice_number: string | null } | null;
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
      return `${METHOD_LABELS[method] ?? method} ${amount.toLocaleString("en-US", {
        maximumFractionDigits: 2,
      })}`;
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
 * يوزّع سندات القبض على الفواتير المفتوحة بالترتيب الزمني (FIFO) — نفس قاعدة
 * محرك التحصيل في الباك اند — ليعرض كل سند الفواتير التي سددها فعليًا.
 */
function allocateReceipts(
  invoiceFacts: Map<string, InvoiceRow>,
  payments: PaymentRow[],
): Map<string, CustomerMovementAllocation[]> {
  const open = [...invoiceFacts.values()]
    .filter((inv) => inv.status !== "cancelled" && inv.status !== "returned")
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .map((inv) => ({
      id: inv.id,
      number: inv.invoice_number ?? "—",
      remaining: Math.max(0, Number(inv.total ?? 0) - Number(inv.paid ?? 0)),
    }));

  const result = new Map<string, CustomerMovementAllocation[]>();
  const ordered = [...payments].sort(
    (a, b) => new Date(a.payment_date).getTime() - new Date(b.payment_date).getTime(),
  );

  for (const payment of ordered) {
    let remaining = Number(payment.amount ?? 0);
    const applied: CustomerMovementAllocation[] = [];

    if (payment.invoice_id) {
      const target = open.find((row) => row.id === payment.invoice_id);
      if (target && target.remaining > 0.005) {
        const take = Math.min(remaining, target.remaining);
        target.remaining = round2(target.remaining - take);
        remaining = round2(remaining - take);
        applied.push({ invoiceId: target.id, invoiceNumber: target.number, amount: round2(take) });
      }
    }

    for (const row of open) {
      if (remaining <= 0.005) break;
      if (row.remaining <= 0.005) continue;
      const take = Math.min(remaining, row.remaining);
      row.remaining = round2(row.remaining - take);
      remaining = round2(remaining - take);
      applied.push({ invoiceId: row.id, invoiceNumber: row.number, amount: round2(take) });
    }

    result.set(payment.id, applied);
  }
  return result;
}

function kindOf(entryType: string, referenceType: string | null): CustomerMovementKind {
  if (referenceType === "opening_balance") return "opening";
  if (entryType === "sale") return "invoice";
  if (entryType === "payment") return "receipt";
  /*
   * استرداد الرصيد الدائن يُكتب بنوع 'credit' في الدفتر (النوع المسموح فقط)،
   * ويُميَّز عبر source_key الذى يبدأ بـ customer_refund. بدونه كان يظهر
   * «تسوية» مجهولة بدل «استرداد نقدي».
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

  const [invoicesRes, paymentsRes] = await Promise.all([
    supabase
      .from("sales_invoices")
      .select(
        "id, invoice_number, created_at, total, paid, payment_method, status, customer_payment_splits(method, amount)",
      )
      .eq("customer_id", customerId)
      .order("created_at", { ascending: true }),
    supabase
      .from("customer_payments")
      .select(
        "id, invoice_id, amount, payment_date, note, payment_method, sales_invoices(invoice_number)",
      )
      .eq("customer_id", customerId)
      .order("payment_date", { ascending: true }),
  ]);

  if (ledgerRes.error) throw new Error(ledgerRes.error.message);
  if (invoicesRes.error) throw invoicesRes.error;
  if (paymentsRes.error) throw paymentsRes.error;

  const ledgerRowsList = (ledgerRes.data ?? []) as LedgerRow[];
  const invoiceRows = (invoicesRes.data ?? []) as unknown as InvoiceRow[];
  const paymentRows = (paymentsRes.data ?? []) as unknown as PaymentRow[];

  const invoiceById = new Map(invoiceRows.map((row) => [row.id, row]));
  const paymentById = new Map(paymentRows.map((row) => [row.id, row]));
  const allocations = allocateReceipts(invoiceById, paymentRows);

  const movements: CustomerMovement[] = [];
  /** فواتير لها سطر بيع في الدفتر — لتفادي التكرار عند الإكمال */
  const invoicedInLedger = new Set<string>();
  /** حقيقة «دفعة مقدمة استُهلكت في فاتورة» مكتملة من الدفتر نفسه */
  const advanceSettled = new Set<string>();

  for (const row of ledgerRowsList) {
    const referenceType = row.reference_type;
    const kind = isRefundRow(row.source_key) ? "refund" : kindOf(row.entry_type, referenceType);
    const debit = abs(row.debit);
    const credit = abs(row.credit);

    let reference: string | null = null;
    let tenderBreakdown: string | null = null;
    let invoice: CustomerMovement["invoice"] = null;
    let appliedInvoices: CustomerMovementAllocation[] | null = null;
    let derivedFrom: string | null = null;
    let amount = round2(debit || credit);

    if (referenceType === "sales_invoice" && row.reference_id) {
      invoicedInLedger.add(row.reference_id);
      if (kind === "adjustment" && debit > 0) {
        advanceSettled.add(row.reference_id);
      }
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
         * الفواتير. هنا نعيد المبلغ إلى إجمالي الفاتورة ونعطي الفرقَ
         * حقيقتَه: مدينٌ للجزء المتبقي، ودائنٌ لما دُفع فعلًا. النتيجة
         * أن أثر الرصيد لا يتغيّر أبدًا (مدين − دائن ثابت)، لكن العرض
         * والتحصيل والمشتريات تصبح مطابقة للمستند.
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
    } else if (referenceType === "opening_balance" && row.reference_id) {
      reference = row.note ?? null;
    }

    movements.push({
      id: `ledger:${row.id}`,
      occurredAt: row.occurred_at,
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
    });
  }

  /*
   * سندات قبض قديمة لم تُكتب في الدفتر أصلًا: نستنتجها من جدول المستندات كي
   * لا تختفي مدفوعات مسجّلة. تُعلَّم derivedFrom لتبقى واضحة في التدقيق.
   */
  for (const pay of paymentRows) {
    const alreadyInLedger = ledgerRowsList.some(
      (row) => row.reference_type === "customer_payment" && row.reference_id === pay.id,
    );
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
      description: pay.note ?? "سند قبض",
      tenderBreakdown: null,
      paymentStatus: null,
      invoice: null,
      appliedInvoices: applied,
      retainedCredit: 0,
      derivedFrom: "customer_payments",
    });
  }

  /*
   * فاتورة بيع دون أي سطر في الدفتر (بيع نقدي تمّ قبل هذا الإصلاح): تُضمّ
   * للمرة الواحدة بحقيقتين — إجمالي الفاتورة مدينًا، وما دُفع منها دائنًا —
   * كي لا تغيب من سجل العميل ولا يختل الرصيد.
   */
  for (const inv of invoiceRows) {
    if (invoicedInLedger.has(inv.id)) continue;
    if (inv.status === "cancelled") continue;
    const total = Number(inv.total ?? 0);
    const paid = Number(inv.paid ?? 0);
    if (total <= 0) continue;

    movements.push({
      id: `invoice:${inv.id}`,
      occurredAt: inv.created_at,
      kind: "invoice",
      amount: round2(total),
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
    });
  }

  /*
   * تسمية سند التحصيل: عندما يُحصَّل كامل المبلغ من عميل كان له رصيد دائن،
   * يبقى الجزء غير المخصص في الدفتر رصيدًا دائنًا. نعرضه صريحًا على السند
   * بدل أن يبدو السند قد «أكل» المال.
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

  return { movements, ledgerBalance, hasLedgerData: ledgerRowsList.length > 0 };
}
