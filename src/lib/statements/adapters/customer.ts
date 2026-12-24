/**
 * Statement Adapter — العميل
 *
 * المصدر الأساسي للذمم: public.customer_ledger
 * كل استعلام مقيّد بمعرّف العميل المحدد فقط، ولا تُحوَّل أخطاء المصادر
 * الأساسية إلى كشف فارغ.
 *
 * الفصل المعتمد:
 *   - القيود الدفترية (sourceKind = "ledger"): مصدر الرصيد والمجاميع والمطابقة.
 *   - الفواتير النقدية المسددة بلا قيد دفتر (sourceKind = "informational"):
 *     تُعرض في سجل التعاملات كمرجع مستندي معلوماتي فقط ولا تغيّر ذمة العميل.
 *   - أنواع الدفتر غير المعروفة (sourceKind = "unclassified"): لا تُسقط بصمت.
 */

import { supabase } from "@/integrations/supabase/client";
import { normalizeWalkInName, walkInKey } from "@/lib/parties/walk-in-names";
import type { LedgerEntry, StatementEntity, StatementSourceKind } from "../types";
import { customerLedgerTable } from "../untyped";
import { formatAmountNumber } from "@/lib/format-preferences";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WALKIN_CUSTOMER_PREFIX = "walkin:";

export function isWalkInCustomerId(customerId: string): boolean {
  return customerId.startsWith(WALKIN_CUSTOMER_PREFIX) && customerId.length > WALKIN_CUSTOMER_PREFIX.length;
}

function assertCustomerUuid(customerId: string): void {
  if (!UUID_PATTERN.test(customerId) && !isWalkInCustomerId(customerId)) {
    throw new Error(`Invalid customer_id for customer statement: ${customerId}`);
  }
}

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
 * أي نوع غير معروف يُعلَّم sourceKind = "unclassified" ليظهر في التنبيهات بدل إسقاطه بصمت.
 */
const ENTRY_TYPE_MAP: Record<string, LedgerEntry["kind"]> = {
  sale: "sale",
  payment: "payment",
  return: "return",
  adjustment: "adjustment",
  credit: "adjustment",
  opening: "adjustment",
  opening_balance: "adjustment",
  advance_settlement: "adjustment",
};

function mapLedgerEntryType(entryType: string): {
  kind: LedgerEntry["kind"];
  sourceKind: StatementSourceKind;
  unclassifiedType?: string;
} {
  const normalized = String(entryType ?? "")
    .trim()
    .toLowerCase();
  const mapped = ENTRY_TYPE_MAP[normalized];
  if (mapped) {
    return { kind: mapped, sourceKind: "ledger" };
  }
  return {
    kind: "adjustment",
    sourceKind: "unclassified",
    unclassifiedType: entryType || "(empty)",
  };
}

/** تحويل صف دفتر خام إلى حركة موحّدة (بلا أي حساب أرصدة) */
function toLedgerEntry(row: CustomerLedgerRow): LedgerEntry {
  const mapped = mapLedgerEntryType(row.entry_type);
  return {
    id: `ledger:${row.id}`,
    occurredAt: row.occurred_at,
    kind: mapped.kind,
    debit: Number(row.debit ?? 0),
    credit: Number(row.credit ?? 0),
    reference: null, // يُملأ في مرحلة الإثراء
    description: row.note,
    referenceId: row.reference_id,
    referenceType: row.reference_type,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    sourceKind: mapped.sourceKind,
    sourceKey: row.source_key,
    meta: {
      sourceKey: row.source_key,
      ledgerId: row.id,
      entitySource: "customer_ledger",
      rawEntryType: row.entry_type,
      ...(mapped.unclassifiedType ? { unclassifiedEntryType: mapped.unclassifiedType } : {}),
    },
  };
}

interface CustomerInvoiceRow {
  id: string;
  invoice_number: string | null;
  created_at: string;
  total: number | null;
  paid: number | null;
  status: string | null;
  payment_method: string | null;
  walk_in_name?: string | null;
  customer_payment_splits?: Array<{ method?: string; amount?: number }> | null;
}

/**
 * جلب مراجع الحركات (فواتير، سندات، مرتجعات) مع فحص أخطاء الإثراء
 * دون إسقاط أرقام الدفتر عند تعذّر مصدر إثراء اختياري.
 */
async function enrichReferences(
  customerId: string,
  entries: LedgerEntry[],
  fallbackLabel: { receipt: string; entry: string },
  lang: "ar" | "en" = "ar",
): Promise<{
  entries: LedgerEntry[];
  warnings: string[];
  partialData: boolean;
}> {
  const warnings: string[] = [];
  let partialData = false;

  const paymentIds = Array.from(
    new Set(
      entries
        .filter((e) => e.referenceType === "customer_payment" && e.referenceId)
        .map((e) => e.referenceId as string),
    ),
  );
  const returnIds = Array.from(
    new Set(
      entries
        .filter((e) => e.referenceType === "sales_return" && e.referenceId)
        .map((e) => e.referenceId as string),
    ),
  );

  const invoiceById = new Map<string, CustomerInvoiceRow>();
  const invoiceTenderById = new Map<string, string>();
  const methodByPaymentId = new Map<string, string>();
  const invoiceNumberByPaymentId = new Map<string, string>();
  const returnById = new Map<
    string,
    {
      return_number: string | null;
      refund_method: string | null;
      total: number | null;
      party_settled_amount?: number | null;
      cash_refund_amount?: number | null;
    }
  >();

  // جلب فواتير هذا العميل لإثراء المراجع فقط — لا تُدرج فواتير بلا قيد ذمة في الكشف.
  const invoicesRes = await supabase
    .from("sales_invoices")
    .select("id, invoice_number, created_at, total, paid, status, payment_method, walk_in_name")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: true });

  const [paymentsRes, returnsRes] = await Promise.all([
    paymentIds.length > 0
      ? supabase
          .from("customer_payments")
          .select(
            "id, payment_method, invoice_id, cashbox_id, bank_account_id, sales_invoices(invoice_number)",
          )
          .eq("customer_id", customerId)
          .in("id", paymentIds)
      : Promise.resolve({ data: [], error: null }),
    returnIds.length > 0
      ? (supabase as any)
          .from("sales_returns")
          .select(
            "id, return_number, refund_method, total, party_settled_amount, cash_refund_amount",
          )
          .eq("customer_id", customerId)
          .in("id", returnIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (invoicesRes.error) {
    partialData = true;
    warnings.push(
      lang === "ar"
        ? `تعذّر إثراء مراجع فواتير البيع (${invoicesRes.error.message})؛ الأرقام الدفترية سليمة.`
        : `Could not enrich sales invoice references (${invoicesRes.error.message}); ledger amounts remain intact.`,
    );
  } else {
    for (const row of (invoicesRes.data ?? []) as unknown as CustomerInvoiceRow[]) {
      invoiceById.set(row.id, row);
    }
  }

  if (paymentsRes.error) {
    partialData = true;
    warnings.push(
      lang === "ar"
        ? `تعذّر إثراء مراجع سندات القبض (${paymentsRes.error.message}).`
        : `Could not enrich customer payment references (${paymentsRes.error.message}).`,
    );
  } else {
    for (const row of (paymentsRes.data ?? []) as any[]) {
      methodByPaymentId.set(row.id, row.payment_method);
      const invNo = row.sales_invoices?.invoice_number;
      if (invNo) invoiceNumberByPaymentId.set(row.id, invNo);
    }
  }

  if (returnsRes.error) {
    partialData = true;
    warnings.push(
      lang === "ar"
        ? `تعذّر إثراء مراجع مرتجعات البيع (${returnsRes.error.message}).`
        : `Could not enrich sales return references (${returnsRes.error.message}).`,
    );
  } else {
    for (const row of (returnsRes.data ?? []) as any[]) {
      returnById.set(row.id, row);
    }
  }

  const invoicedInLedger = new Set<string>();
  const enrichedEntries = entries.map((entry) => {
    let reference = entry.reference;
    let paymentMethod = entry.meta?.paymentMethod as string | undefined;
    const paymentBreakdown = entry.meta?.paymentBreakdown as string | undefined;
    let documentTotal = entry.documentTotal ?? null;
    let paidAmount = entry.paidAmount ?? null;
    let remainingAmount = entry.remainingAmount ?? null;
    let status = entry.status ?? null;
    const extraMeta: Record<string, unknown> = {};

    if (entry.referenceType === "sales_invoice" && entry.referenceId) {
      invoicedInLedger.add(entry.referenceId);
      const inv = invoiceById.get(entry.referenceId);
      if (inv) {
        reference = inv.invoice_number ?? null;
        paymentMethod = inv.payment_method ?? paymentMethod;
        const tot = Number(inv.total ?? 0);
        const pd = Number(inv.paid ?? 0);
        documentTotal = Math.round(tot * 100) / 100;
        paidAmount = Math.round(pd * 100) / 100;
        remainingAmount = Math.round(Math.max(0, tot - pd) * 100) / 100;
        status = inv.status ?? null;
      }
    } else if (entry.referenceType === "customer_payment" && entry.referenceId) {
      reference = invoiceNumberByPaymentId.get(entry.referenceId) ?? fallbackLabel.receipt;
      paymentMethod = methodByPaymentId.get(entry.referenceId) ?? paymentMethod;
    } else if (entry.referenceType === "sales_return" && entry.referenceId) {
      const ret = returnById.get(entry.referenceId);
      if (ret) {
        reference = ret.return_number ?? null;
        paymentMethod = ret.refund_method ?? paymentMethod;
        documentTotal = ret.total != null ? Number(ret.total) : null;
        extraMeta.partySettledAmount =
          ret.party_settled_amount != null ? Number(ret.party_settled_amount) : null;
        extraMeta.cashRefundAmount =
          ret.cash_refund_amount != null ? Number(ret.cash_refund_amount) : null;
      }
    } else if (entry.referenceType === "opening_balance") {
      reference = entry.description ?? (lang === "ar" ? "رصيد افتتاحي" : "Opening balance");
    }

    if (entry.sourceKind === "unclassified") {
      warnings.push(
        lang === "ar"
          ? `قيد غير مصنف النوع (${String(entry.meta?.rawEntryType ?? "—")}) في دفتر العميل.`
          : `Unclassified entry type (${String(entry.meta?.rawEntryType ?? "—")}) in customer ledger.`,
      );
    }

    return {
      ...entry,
      reference,
      documentTotal,
      paidAmount,
      remainingAmount,
      status,
      meta: { ...(entry.meta ?? {}), paymentMethod, paymentBreakdown, ...extraMeta },
    };
  });

  // كل فاتورة بلا قيد ذمة (نقدية مسددة فورًا أو مشتقة) تظهر في سجل الكشف كمعلومة
  // مستندية بمبلغها الكامل، ويستبعدها المحرك من المجاميع والرصيد تلقائيًا.
  const informationalEntries: LedgerEntry[] = [];
  if (!invoicesRes.error) {
    for (const inv of invoiceById.values()) {
      if (invoicedInLedger.has(inv.id)) continue;
      if (inv.status === "cancelled" || inv.status === "draft") continue;
      const tot = Number(inv.total ?? 0);
      const pd = Number(inv.paid ?? 0);
      if (tot <= 0) continue;
      const isFullySettled = pd + 0.005 >= tot;
      const walkInName = normalizeWalkInName(inv.walk_in_name) || null;
      informationalEntries.push({
        id: `info-sinv:${inv.id}`,
        occurredAt: inv.created_at,
        kind: "sale",
        debit: Math.round(tot * 100) / 100,
        credit: Math.round(Math.min(pd, tot) * 100) / 100,
        reference: inv.invoice_number ?? null,
        description:
          lang === "ar"
            ? `فاتورة بيع${isFullySettled ? " نقدية مسددة" : " بلا قيد ذمة"} (معلوماتية)${walkInName ? ` — ${walkInName}` : ""}`
            : `Sales invoice${isFullySettled ? " (settled cash)" : " (no receivable entry)"} (informational)${walkInName ? ` — ${walkInName}` : ""}`,
        referenceId: inv.id,
        referenceType: "sales_invoice",
        sourceKind: "informational",
        derivedFrom: "sales_invoices",
        status: inv.status,
        documentTotal: Math.round(tot * 100) / 100,
        paidAmount: Math.round(pd * 100) / 100,
        remainingAmount: Math.round(Math.max(0, tot - pd) * 100) / 100,
        meta: {
          entitySource: "sales_invoices",
          informational: true,
          paymentMethod: inv.payment_method,
          walkInName,
        },
      });
    }
  }

  return { entries: [...enrichedEntries, ...informationalEntries], warnings, partialData };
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
  /** هل تعذّر مصدر إثراء اختياري مع سلامة الدفتر؟ */
  partialData?: boolean;
  /** تنبيهات الإثراء والقيود غير المصنفة */
  warnings?: string[];
}

/**
 * قراءة كامل كشف العميل: بيانات الجهة + الحركات + الرصيد المخزَّن.
 * ملاحظة: أي خطأ في customers أو customer_ledger يُرمى صراحةً ولا يُخفى ككشف فارغ.
 */
export async function loadCustomerStatement(
  customerId: string,
  lang: "ar" | "en" = "ar",
): Promise<CustomerStatementData> {
  assertCustomerUuid(customerId);

  if (isWalkInCustomerId(customerId)) {
    const walkInName = normalizeWalkInName(customerId.slice(WALKIN_CUSTOMER_PREFIX.length));
    const targetKey = walkInKey(walkInName);
    const { data, error } = await (supabase as any)
      .from("sales_invoices")
      .select("id, invoice_number, created_at, total, paid, status, payment_method, walk_in_name")
      .not("walk_in_name", "is", null)
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(
        lang === "ar"
          ? `تعذّر تحميل فواتير العميل العابر: ${error.message}`
          : `Failed to load walk-in customer invoices: ${error.message}`,
      );
    }

    const matchingInvoices = ((data ?? []) as CustomerInvoiceRow[]).filter(
      (inv) =>
        inv.status !== "cancelled" &&
        inv.status !== "draft" &&
        walkInKey(normalizeWalkInName(inv.walk_in_name)) === targetKey,
    );

    const entries: LedgerEntry[] = matchingInvoices
      .filter((inv) => Number(inv.total ?? 0) > 0)
      .map((inv) => {
        const tot = Number(inv.total ?? 0);
        const pd = Number(inv.paid ?? 0);
        const isFullySettled = pd + 0.005 >= tot;
        return {
          id: `info-sinv:${inv.id}`,
          occurredAt: inv.created_at,
          kind: "sale",
          debit: Math.round(tot * 100) / 100,
          credit: Math.round(Math.min(pd, tot) * 100) / 100,
          reference: inv.invoice_number ?? null,
          description:
            lang === "ar"
              ? `${isFullySettled ? "فاتورة نقدية" : "فاتورة بيع"} — ${walkInName}`
              : `${isFullySettled ? "Cash invoice" : "Sales invoice"} — ${walkInName}`,
          referenceId: inv.id,
          referenceType: "sales_invoice",
          sourceKind: "informational",
          derivedFrom: "sales_invoices",
          status: inv.status,
          documentTotal: Math.round(tot * 100) / 100,
          paidAmount: Math.round(pd * 100) / 100,
          remainingAmount: Math.round(Math.max(0, tot - pd) * 100) / 100,
          meta: {
            entitySource: "sales_invoices",
            informational: true,
            paymentMethod: inv.payment_method,
            walkInName,
          },
        };
      });

    return {
      entity: {
        id: customerId,
        type: "customer",
        name: walkInName,
        phone: null,
        email: null,
        address: null,
        creditLimit: null,
        cachedBalance: 0,
      },
      entries,
      cachedBalance: 0,
      hasLedgerData: false,
      partialData: false,
      warnings: [],
    };
  }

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

  if (customerRes.error) {
    throw new Error(
      lang === "ar"
        ? `تعذّر تحميل بيانات العميل: ${customerRes.error.message}`
        : `Failed to load customer: ${customerRes.error.message}`,
    );
  }
  if (ledgerRes.error) {
    throw new Error(
      lang === "ar"
        ? `تعذّر تحميل دفتر العميل: ${ledgerRes.error.message}`
        : `Failed to load customer ledger: ${ledgerRes.error.message}`,
    );
  }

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
  const enriched = await enrichReferences(customerId, baseEntries, fallbackLabel, lang);
  const ledgerWithAllocations = attachPaymentAllocations(enriched.entries);

  return {
    entity,
    entries: ledgerWithAllocations,
    cachedBalance: customer ? Number(customer.balance ?? 0) : null,
    hasLedgerData: rows.length > 0,
    partialData: enriched.partialData,
    warnings: enriched.warnings,
  };
}

/**
 * قراءة حركات عدة عملاء في نداء واحد — تُستخدم في كشف الديون وشاشات التجميع
 * بدل قراءة customers.balance المخزَّن.
 */
export async function loadAllCustomerLedgerEntries(): Promise<Map<string, LedgerEntry[]>> {
  const { data, error } = await customerLedgerTable<CustomerLedgerRow & { customer_id: string }>()
    .select(
      "id, customer_id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key",
    )
    .order("occurred_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw new Error(error.message);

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
