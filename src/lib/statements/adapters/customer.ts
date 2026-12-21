/**
 * Statement Adapter — العميل
 *
 * المصدر الأساسي: public.customer_ledger (الدفتر الموجود أصلًا في المشروع).
 * لا يُنشأ أي جدول أو عمود. قراءة فقط.
 *
 * ملاحظة مهمة: الجدول منشأ في migration 20260912140000 و يحتوي:
 *   entry_type IN ('sale','payment','return','adjustment','credit')
 *   debit, credit, occurred_at, reference_id, reference_type, source_key, note
 */

import { supabase } from "@/integrations/supabase/client";
import type { LedgerEntry, StatementEntity } from "../types";
import { customerLedgerTable } from "../untyped";
import { formatAmountNumber } from "@/lib/format-preferences";

/** صفوف دفتر العميل كما تُقرأ من قاعدة البيانات */
interface CustomerLedgerRow {
  id: string;
  entry_type: string;
  debit: number | null;
  credit: number | null;
  occurred_at: string;
  note: string | null;
  reference_id: string | null;
  reference_type: string | null;
  source_key: string | null;
  /** بند 14.6: العملة الأصلية للحركة وسعرها وقيمتها بالأصلية. */
  currency_code?: string | null;
  exchange_rate?: number | null;
  original_amount?: number | null;
}

/**
 * خريطة أنواع قيود الدفتر إلى أنواع الحركات الموحّدة.
 * النوعان 'adjustment' و 'credit' يُوحَّدان إلى adjustment لأن كليهما تسوية
 * بلا أثر تشغيلي على الفاتورة — وهذا لا يحتاج أي تعديل في قاعدة البيانات.
 */
const ENTRY_TYPE_MAP: Record<string, LedgerEntry["kind"]> = {
  sale: "sale",
  payment: "payment",
  return: "return",
  adjustment: "adjustment",
  credit: "adjustment",
  /*
   * تسوية دفعة مقدمة على فاتورة (بيع خصم رصيد العميل الدائن). الخادم كان
   * يكتب 'advance_settlement' وهو نوع غير مسموح في قيد customer_ledger،
   * ثم صار 'credit'. يبقى هنا للتوافق مع أي صف قديم.
   */
  advance_settlement: "adjustment",
};

function mapLedgerEntryType(entryType: string): LedgerEntry["kind"] {
  return ENTRY_TYPE_MAP[entryType] ?? "adjustment";
}

/** تحويل صف دفتر خام إلى حركة موحّدة (بلا أي حساب أرصدة) */
function toLedgerEntry(row: CustomerLedgerRow): LedgerEntry {
  return {
    id: `ledger:${row.id}`,
    occurredAt: row.occurred_at,
    kind: mapLedgerEntryType(row.entry_type),
    debit: Number(row.debit ?? 0),
    credit: Number(row.credit ?? 0),
    reference: null, // يُملأ في مرحلة الإثراء
    description: row.note,
    referenceId: row.reference_id,
    referenceType: row.reference_type,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: { sourceKey: row.source_key, ledgerId: row.id, entitySource: "customer_ledger" },
  };
}

/**
 * جلب مراجع الحركات (أرقام الفواتير والسندات) في نداءين فقط — لا N+1.
 * الحركات التي مرجعها فاتورة تُقرأ من sales_invoices،
 * والحركات التي مرجعها سند سداد تُقرأ من sales_invoices عبر invoice_id.
 */
async function enrichReferences(
  entries: LedgerEntry[],
  fallbackLabel: { receipt: string; entry: string },
  lang: "ar" | "en" = "ar",
): Promise<LedgerEntry[]> {
  const invoiceIds = Array.from(
    new Set(
      entries
        .filter((e) => e.referenceType === "sales_invoice" && e.referenceId)
        .map((e) => e.referenceId as string),
    ),
  );
  const paymentIds = Array.from(
    new Set(
      entries
        .filter((e) => e.referenceType === "customer_payment" && e.referenceId)
        .map((e) => e.referenceId as string),
    ),
  );

  const invoiceNumberById = new Map<string, string>();
  const invoiceMethodById = new Map<string, string>();
  const invoiceTenderById = new Map<string, string>();
  const methodByPaymentId = new Map<string, string>();
  const invoiceNumberByPaymentId = new Map<string, string>();

  if (invoiceIds.length > 0) {
    const { data } = await supabase
      .from("sales_invoices")
      .select("id, invoice_number, payment_method, customer_payment_splits(method,amount)")
      .in("id", invoiceIds);
    for (const row of (data ?? []) as any[]) {
      invoiceNumberById.set(row.id, row.invoice_number);
      if (row.payment_method) {
        invoiceMethodById.set(row.id, row.payment_method);
      }
      // تفصيل الدفع المجزأ الفعلي (بند لكل وسيلة) إن وُجد.
      const tender = formatTenderBreakdown(row.customer_payment_splits);
      if (tender) invoiceTenderById.set(row.id, tender);
    }
  }

  if (paymentIds.length > 0) {
    const { data } = await supabase
      .from("customer_payments")
      .select("id, payment_method, invoice_id, sales_invoices(invoice_number)")
      .in("id", paymentIds);
    for (const row of (data ?? []) as any[]) {
      methodByPaymentId.set(row.id, row.payment_method);
      const invNo = row.sales_invoices?.invoice_number;
      if (invNo) invoiceNumberByPaymentId.set(row.id, invNo);
    }
  }

  return entries.map((entry) => {
    let reference = entry.reference;
    let paymentMethod = entry.meta?.paymentMethod as string | undefined;
    let paymentBreakdown = entry.meta?.paymentBreakdown as string | undefined;

    if (entry.referenceType === "sales_invoice" && entry.referenceId) {
      reference = invoiceNumberById.get(entry.referenceId) ?? null;
      paymentMethod = invoiceMethodById.get(entry.referenceId) ?? paymentMethod;
      paymentBreakdown = invoiceTenderById.get(entry.referenceId) ?? paymentBreakdown;
    } else if (entry.referenceType === "customer_payment" && entry.referenceId) {
      reference = invoiceNumberByPaymentId.get(entry.referenceId) ?? fallbackLabel.receipt;
      paymentMethod = methodByPaymentId.get(entry.referenceId) ?? paymentMethod;
    } else if (entry.referenceType === "opening_balance") {
      /*
       * الرصيد الافتتاحي مرجعه مستند فتح (opening_document) لا فاتورة ولا سند،
       * فكان `reference` يبقى null فيظهر السطر بلا مرجع في الكشف. البيان
       * المخزّن يحمل رقم المستند ووصفه («رصيد افتتاحي OB-000123»)، وهو
       * أوضح ما يمكن عرضه لهذا النوع من الحركات.
       */
      reference = entry.description ?? (lang === "ar" ? "رصيد افتتاحي" : "Opening balance");
    }

    return {
      ...entry,
      reference,
      meta: { ...(entry.meta ?? {}), paymentMethod, paymentBreakdown },
    };
  });
}

/**
 * يعيد بناء تخصيص كل سند قبض على الفواتير (FIFO — أقدم فاتورة أولًا)
 * كما يفعل محرك السداد في الباك اند. النتيجة تُرفق في meta.appliedTo
 * ليعرضها سجل السداد داخل كشف الحساب.
 */
function attachPaymentAllocations(entries: LedgerEntry[]): LedgerEntry[] {
  const ordered = [...entries].sort(compareEntriesPure);
  const open: Array<{ id: string; ref: string | null; remaining: number }> = [];
  for (const e of ordered) {
    if (e.kind === "sale" && e.debit > 0) {
      open.push({ id: e.referenceId ?? e.id, ref: e.reference, remaining: e.debit });
    } else if (e.kind === "payment" && e.credit > 0) {
      let rem = e.credit;
      const appliedTo: Array<{ invoiceId: string; reference: string | null; amount: number }> = [];
      for (const inv of open) {
        if (rem <= 0.004) break;
        const take = Math.min(rem, inv.remaining);
        if (take <= 0.004) continue;
        inv.remaining = Math.round((inv.remaining - take) * 100) / 100;
        rem = Math.round((rem - take) * 100) / 100;
        appliedTo.push({ invoiceId: inv.id, reference: inv.ref, amount: take });
      }
      if (appliedTo.length > 0) {
        e.meta = { ...(e.meta ?? {}), appliedTo };
      }
    }
  }
  return entries;
}

/** نسخة نقية من مقارنة الترتيب (sale قبل payment في نفس اللحظة) بلا استيراد المحرك. */
function compareEntriesPure(a: LedgerEntry, b: LedgerEntry): number {
  if (a.occurredAt !== b.occurredAt) return a.occurredAt < b.occurredAt ? -1 : 1;
  const rank: Record<string, number> = { sale: 0, return: 1, payment: 2, adjustment: 3 };
  const r = (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9);
  if (r !== 0) return r;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * يبني نص تفصيل الدفع المجزأ من صفوف customer_payment_splits.
 * مثال: "نقدي 5,000 | بطاقة 3,000".
 * يعيد `null` إن لم توجد بنود فعلية (فاتورة بوسيلة واحدة).
 */
function formatTenderBreakdown(splits: unknown): string | null {
  if (!Array.isArray(splits) || splits.length === 0) return null;
  const labels: Record<string, string> = {
    cash: "نقدي",
    card: "بطاقة",
    bank_transfer: "تحويل بنكي",
    mobile_money: "محفظة إلكترونية",
    credit: "آجل",
  };
  const parts = (splits as Array<{ method?: string; amount?: number }>)
    .map((part) => {
      const method = String(part.method ?? "").trim();
      const amount = Number(part.amount ?? 0);
      if (!method || amount <= 0) return null;
      return `${labels[method] ?? method} ${formatAmountNumber(amount)}`;
    })
    .filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" | ") : null;
}

export interface CustomerStatementData {
  entity: StatementEntity | null;
  entries: LedgerEntry[];
  /** الرصيد المخزَّن في customers.balance — للتحقق */
  cachedBalance: number | null;
  /** هل الدفتر يحتوي أي قيود أصلًا؟ */
  hasLedgerData: boolean;
}

/**
 * قراءة كامل كشف العميل: بيانات الجهة + الحركات + الرصيد المخزَّن.
 * ملاحظة: الرصيد المخزَّن يُقرأ مباشرة من customers.balance وهو cache
 * يُحدَّثه RPC — ولا نعتمد عليه في الحساب، بل للتحقق فقط.
 */
export async function loadCustomerStatement(
  customerId: string,
  lang: "ar" | "en" = "ar",
): Promise<CustomerStatementData> {
  const fallbackLabel = {
    receipt: lang === "ar" ? "سند قبض" : "Receipt",
    entry: lang === "ar" ? "قيد" : "Entry",
  };

  const [customerRes, ledgerRes] = await Promise.all([
    supabase
      .from("customers")
      .select("id, name, phone, email, address, credit_limit, balance")
      .eq("id", customerId)
      .maybeSingle(),
    customerLedgerTable<CustomerLedgerRow>()
      .select(
        "id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key, currency_code, exchange_rate, original_amount",
      )
      .eq("customer_id", customerId)
      .order("occurred_at", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  const customer = customerRes.data;
  const entity: StatementEntity | null = customer
    ? {
        id: customer.id,
        type: "customer",
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        creditLimit: Number(customer.credit_limit ?? 0),
        cachedBalance: Number(customer.balance ?? 0),
      }
    : null;

  const rows = (ledgerRes.data ?? []) as CustomerLedgerRow[];
  const baseEntries = rows.map(toLedgerEntry);
  const entries = attachPaymentAllocations(
    await enrichReferences(baseEntries, fallbackLabel, lang),
  );

  return {
    entity,
    entries,
    cachedBalance: customer ? Number(customer.balance ?? 0) : null,
    hasLedgerData: rows.length > 0,
  };
}

/**
 * قراءة حركات عدة عملاء في نداء واحد — تُستخدم في كشف الديون وشاشات التجميع
 * بدل قراءة customers.balance المخزَّن.
 */
export async function loadAllCustomerLedgerEntries(): Promise<Map<string, LedgerEntry[]>> {
  const { data } = await customerLedgerTable<CustomerLedgerRow & { customer_id: string }>()
    .select(
      "id, customer_id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type",
    )
    .order("occurred_at", { ascending: true })
    .order("id", { ascending: true });

  const map = new Map<string, LedgerEntry[]>();
  for (const row of (data ?? []) as (CustomerLedgerRow & { customer_id: string })[]) {
    const key = row.customer_id;
    if (!key) continue;
    const entry = toLedgerEntry(row);
    entry.meta = { ...(entry.meta ?? {}), entityId: key };
    const list = map.get(key);
    if (list) list.push(entry);
    else map.set(key, [entry]);
  }
  return map;
}
