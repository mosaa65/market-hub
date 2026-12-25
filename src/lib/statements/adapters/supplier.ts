/**
 * Statement Adapter — المورد
 *
 * المصدر الأساسي المعتمد للحركات والأرصدة: public.supplier_ledger
 * المستندات (purchase_invoices, purchase_returns, supplier_payments) تُقرأ
 * لإثراء أرقام المراجع وتفصيل البنود وطرق الدفع فقط.
 *
 * قواعد الدقة:
 *   - كل استعلام مقيّد بمعرّف المورد المحدد فقط (مع التحقق من صيغة UUID).
 *   - خطأ suppliers أو supplier_ledger لا يتحول إلى كشف فارغ.
 *   - مرتجع المشتريات يؤثر على الذمة بالجزء المسوّى (`party_settled_amount`) فقط،
 *     وليس بكامل الإجمالي عند وجود رد نقدي (`cash_refund_amount`).
 */

import { supabase } from "@/integrations/supabase/client";
import { normalizeWalkInName, walkInKey } from "@/lib/parties/walk-in-names";
import { rawRest } from "../untyped";
import type { LedgerEntry, StatementEntity } from "../types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const WALKIN_SUPPLIER_PREFIX = "walkin:";

export function isWalkInSupplierId(supplierId: string): boolean {
  return supplierId.startsWith(WALKIN_SUPPLIER_PREFIX) && supplierId.length > WALKIN_SUPPLIER_PREFIX.length;
}

function assertSupplierUuid(supplierId: string): void {
  if (!UUID_PATTERN.test(supplierId) && !isWalkInSupplierId(supplierId)) {
    throw new Error(`Invalid supplier_id for supplier statement: ${supplierId}`);
  }
}

/** اتجاه المورد: credit = المستحق للمورد (علينا)، debit = ما سُدِّد/أُرجع */
const SUPPLIER_PAID_TAG_AR = "سداد مرافق للفاتورة";
const SUPPLIER_PAID_TAG_EN = "Payment bundled with invoice";

interface PurchaseInvoiceRow {
  id: string;
  invoice_number: string;
  supplier_id: string | null;
  total: number | null;
  paid: number | null;
  status: string | null;
  payment_method: string | null;
  note: string | null;
  created_at: string;
  walk_in_name?: string | null;
  /** بنود الفاتورة — اختيارية، تُجلب لتفصيل القيد فقط */
  purchase_invoice_items?: InvoiceItemRow[] | null;
}

/** بند فاتورة شراء — للتفصيل «ماذا اشترى وكم الكمية» */
interface InvoiceItemRow {
  id: string;
  quantity: number | null;
  unit_cost: number | null;
  tax: number | null;
  total: number | null;
  products: { name: string; name_ar: string | null; sku: string | null } | null;
}

/** صفوف بنود الفواتير مقسّمة على معرّف الفاتورة */
type InvoiceItemsMap = Map<string, InvoiceItemRow[]>;

interface PurchaseReturnRow {
  id: string;
  return_number: string;
  supplier_id: string | null;
  invoice_id: string | null;
  total: number | null;
  party_settled_amount?: number | null;
  cash_refund_amount?: number | null;
  note: string | null;
  created_at: string;
}

/**
 * تحويل فاتورة توريد إلى حركات مشتقة (مستخدمة كـ fallback تاريخي فقط).
 */
function purchaseInvoiceToEntries(
  row: PurchaseInvoiceRow,
  lang: "ar" | "en" = "ar",
  items: InvoiceItemRow[] = [],
): LedgerEntry[] {
  const total = Number(row.total ?? 0);
  const paid = Number(row.paid ?? 0);
  const entries: LedgerEntry[] = [];
  const itemLines = normalizeInvoiceItems(items);

  if (total > 0) {
    entries.push({
      id: `pinv:${row.id}`,
      occurredAt: row.created_at,
      kind: "sale", // توريد
      debit: 0,
      credit: total,
      reference: row.invoice_number,
      description: row.note || (lang === "ar" ? "توريد بضاعة" : "Goods received"),
      referenceId: row.id,
      referenceType: "purchase_invoice",
      sourceKind: "derived",
      derivedFrom: "purchase_invoices",
      documentTotal: total,
      paidAmount: paid,
      remainingAmount: Math.max(0, total - paid),
      meta: {
        entitySource: "purchase_invoices",
        status: row.status,
        paymentMethod: row.payment_method,
        note: row.note,
        itemCount: itemLines.length,
        items: itemLines,
      },
    });
  }

  if (paid > 0 && paid <= total) {
    entries.push({
      id: `pinv-paid:${row.id}`,
      occurredAt: row.created_at,
      kind: "payment",
      debit: paid,
      credit: 0,
      reference: row.invoice_number,
      description: lang === "ar" ? SUPPLIER_PAID_TAG_AR : SUPPLIER_PAID_TAG_EN,
      referenceId: row.id,
      referenceType: "purchase_invoice",
      sourceKind: "derived",
      derivedFrom: "purchase_invoices.paid",
      meta: {
        entitySource: "purchase_invoices.paid",
        derived: true,
        paymentMethod: row.payment_method,
        bundledWithInvoice: true,
        itemCount: itemLines.length,
        items: itemLines,
      },
    });
  }

  if (paid > total && total >= 0) {
    const extra = Number((paid - total).toFixed(2));
    entries.push({
      id: `pinv-overpaid:${row.id}`,
      occurredAt: row.created_at,
      kind: "payment",
      debit: extra,
      credit: 0,
      reference: row.invoice_number,
      description:
        lang === "ar" ? "دفعة زائدة عن قيمة الفاتورة" : "Payment exceeding invoice value",
      referenceId: row.id,
      referenceType: "purchase_invoice",
      sourceKind: "derived",
      derivedFrom: "purchase_invoices.paid",
      meta: { entitySource: "purchase_invoices.paid", derived: true, overpayment: true },
    });
  }

  return entries;
}

/**
 * تحويل مرتجع مشتريات إلى حركة واحدة — يؤثر بالجزء المسوّى على حساب المورد فقط.
 * الرد النقدي (`cash_refund_amount`) يظهر في كشف الوعاء المالي لا في ذمة المورد.
 */
export function purchaseReturnToEntries(
  row: PurchaseReturnRow,
  lang: "ar" | "en" = "ar",
): LedgerEntry {
  const total = Number(row.total ?? 0);
  const settled = row.party_settled_amount != null ? Number(row.party_settled_amount) : total;
  const cashRefund = row.cash_refund_amount != null ? Number(row.cash_refund_amount) : 0;
  const isCashOnly = settled <= 0.004 && cashRefund > 0;

  return {
    id: `pret:${row.id}`,
    occurredAt: row.created_at,
    kind: "return",
    debit: isCashOnly ? 0 : Math.max(0, settled),
    credit: 0,
    reference: row.return_number,
    description: row.note || (lang === "ar" ? "مرتجع مشتريات" : "Purchase return"),
    referenceId: row.id,
    referenceType: "purchase_return",
    sourceKind: isCashOnly ? "informational" : "derived",
    derivedFrom: "purchase_returns",
    documentTotal: total,
    meta: {
      entitySource: "purchase_returns",
      note: row.note,
      invoiceId: row.invoice_id,
      partySettledAmount: settled,
      cashRefundAmount: cashRefund,
    },
  };
}

/** تنظيف بنود الفاتورة */
function normalizeInvoiceItems(items: InvoiceItemRow[] | null | undefined) {
  return (items ?? [])
    .filter((item) => item && Number(item.quantity ?? 0) > 0)
    .map((item) => ({
      id: item.id,
      name: item.products?.name ?? null,
      nameAr: item.products?.name_ar ?? null,
      sku: item.products?.sku ?? null,
      quantity: Number(item.quantity ?? 0),
      unitCost: Number(item.unit_cost ?? 0),
      total: Number(item.total ?? 0),
    }));
}

/** تصنيف بنود كل فاتورة على معرّفها */
function groupItemsByInvoice(rows: Record<string, unknown>[]): InvoiceItemsMap {
  const map: InvoiceItemsMap = new Map();
  for (const row of rows as unknown as (InvoiceItemRow & { invoice_id: string })[]) {
    if (!row?.invoice_id) continue;
    const list = map.get(row.invoice_id);
    if (list) list.push(row);
    else map.set(row.invoice_id, [row]);
  }
  return map;
}

const PURCHASE_INVOICE_COLUMNS =
  "id,invoice_number,supplier_id,total,paid,status,payment_method,note,created_at,walk_in_name";
const PURCHASE_RETURN_COLUMNS =
  "id,return_number,supplier_id,invoice_id,total,party_settled_amount,cash_refund_amount,note,created_at";
const PURCHASE_RETURN_COLUMNS_LEGACY =
  "id,return_number,supplier_id,invoice_id,total,note,created_at";

async function readSupplierTable<T>(
  table: "purchase_invoices" | "purchase_returns" | "purchase_invoice_items",
  columns: string,
  filter: { column: string; eq?: string; in?: string[] },
  orderBy?: string,
): Promise<T[]> {
  try {
    let query = (supabase as any).from(table).select(columns);
    if (filter.eq) query = query.eq(filter.column, filter.eq);
    if (filter.in) query = query.in(filter.column, filter.in);
    if (orderBy) query = query.order(orderBy, { ascending: true });
    const { data, error } = await query;
    if (error) throw error;
    return (data ?? []) as T[];
  } catch (directError) {
    const parts = [`select=${columns}`];
    if (filter.eq) parts.push(`${filter.column}=eq.${encodeURIComponent(filter.eq)}`);
    if (filter.in) parts.push(`${filter.column}=in.(${filter.in.join(",")})`);
    if (orderBy) parts.push(`order=${orderBy}.asc`);
    try {
      return await rawRest<T>(table, { columns, query: parts.join("&") });
    } catch {
      throw directError;
    }
  }
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function fetchSupplierDocuments(
  supplierId?: string,
): Promise<[PurchaseInvoiceRow[], PurchaseReturnRow[], InvoiceItemsMap]> {
  const filter = supplierId ? { column: "supplier_id", eq: supplierId } : { column: "supplier_id" };
  const [invoices, returns] = await Promise.all([
    readSupplierTable<PurchaseInvoiceRow>(
      "purchase_invoices",
      PURCHASE_INVOICE_COLUMNS,
      filter,
      "created_at",
    ),
    readSupplierTable<PurchaseReturnRow>(
      "purchase_returns",
      PURCHASE_RETURN_COLUMNS,
      filter,
      "created_at",
    ).catch(() =>
      readSupplierTable<PurchaseReturnRow>(
        "purchase_returns",
        PURCHASE_RETURN_COLUMNS_LEGACY,
        filter,
        "created_at",
      ),
    ),
  ]);

  let items: InvoiceItemsMap = new Map();
  try {
    const invoiceIds = invoices.map((row) => row.id).filter(Boolean);
    if (invoiceIds.length > 0) {
      const itemsColumns = "id,invoice_id,quantity,unit_cost,tax,total,products(name,name_ar,sku)";
      const batches = await Promise.all(
        chunk(invoiceIds, 150).map((ids) =>
          readSupplierTable<Record<string, unknown>>("purchase_invoice_items", itemsColumns, {
            column: "invoice_id",
            in: ids,
          }),
        ),
      );
      items = groupItemsByInvoice(batches.flat());
    }
  } catch {
    items = new Map();
  }

  return [invoices, returns, items];
}

export interface SupplierStatementData {
  entity: StatementEntity | null;
  entries: LedgerEntry[];
  cachedBalance: number | null;
  /** هل البيانات مُشتقّة بدل دفتر الموردين؟ */
  derived: boolean;
  /** هل تعذّر مصدر إثراء اختياري مع سلامة الدفتر؟ */
  partialData?: boolean;
  /** تنبيهات الإثراء أو القيود غير المصنفة */
  warnings?: string[];
}

interface SupplierLedgerRow {
  id: string;
  entry_type: string;
  debit: number | string | null;
  credit: number | string | null;
  occurred_at: string;
  note: string | null;
  reference_id: string | null;
  reference_type: string | null;
  source_key: string | null;
  /** بند 14.6: العملة الأصلية للحركة وسعرها وقيمتها بالأصلية. */
  currency_code?: string | null;
  exchange_rate?: number | string | null;
  original_amount?: number | string | null;
}

function supplierLedgerEntryKind(row: SupplierLedgerRow): {
  kind: LedgerEntry["kind"];
  sourceKind: LedgerEntry["sourceKind"];
} {
  const entryType = String(row.entry_type ?? "")
    .trim()
    .toUpperCase();
  const refType = String(row.reference_type ?? "")
    .trim()
    .toLowerCase();

  if (refType === "purchase_invoice" || entryType === "PURCHASE_INVOICE") {
    return { kind: "sale", sourceKind: "ledger" };
  }
  if (
    refType === "supplier_payment" ||
    refType === "supplier_refund" ||
    refType === "purchase_invoice_payment" ||
    entryType === "PAYMENT" ||
    entryType === "ADVANCE"
  ) {
    return { kind: "payment", sourceKind: "ledger" };
  }
  if (refType === "purchase_return" || entryType === "RETURN" || entryType === "PURCHASE_RETURN") {
    return { kind: "return", sourceKind: "ledger" };
  }
  if (
    refType === "opening_balance" ||
    entryType === "OPENING_BALANCE" ||
    entryType === "ADJUSTMENT" ||
    entryType === "REVERSAL" ||
    entryType === "ADVANCE_SETTLEMENT"
  ) {
    return { kind: "adjustment", sourceKind: "ledger" };
  }
  return { kind: "adjustment", sourceKind: "unclassified" };
}

export function supplierLedgerRowToEntry(
  row: SupplierLedgerRow,
  reference: string | null = null,
  meta: Record<string, unknown> = {},
): LedgerEntry {
  const { kind, sourceKind } = supplierLedgerEntryKind(row);
  return {
    id: `ledger:${row.id}`,
    occurredAt: row.occurred_at,
    kind,
    debit: Number(row.debit ?? 0),
    credit: Number(row.credit ?? 0),
    reference,
    description: row.note,
    referenceId: row.reference_id,
    referenceType: row.reference_type,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    sourceKind,
    sourceKey: row.source_key,
    meta: {
      ...meta,
      sourceKey: row.source_key,
      ledgerId: row.id,
      entitySource: "supplier_ledger",
      rawEntryType: row.entry_type,
    },
  };
}

export async function loadSupplierStatement(
  supplierId: string,
  lang: "ar" | "en" = "ar",
): Promise<SupplierStatementData> {
  assertSupplierUuid(supplierId);

  if (isWalkInSupplierId(supplierId)) {
    const walkInName = normalizeWalkInName(supplierId.slice(WALKIN_SUPPLIER_PREFIX.length));
    const targetKey = walkInKey(walkInName);
    const { data, error } = await (supabase as any)
      .from("purchase_invoices")
      .select(PURCHASE_INVOICE_COLUMNS)
      .not("walk_in_name", "is", null)
      .order("created_at", { ascending: true });

    if (error) {
      throw new Error(
        lang === "ar"
          ? `تعذّر تحميل فواتير المورد العابر: ${error.message}`
          : `Failed to load walk-in supplier invoices: ${error.message}`,
      );
    }

    const matching = ((data ?? []) as PurchaseInvoiceRow[]).filter(
      (inv) =>
        inv.status !== "cancelled" &&
        inv.status !== "draft" &&
        walkInKey(normalizeWalkInName(inv.walk_in_name)) === targetKey,
    );

    const entries: LedgerEntry[] = matching
      .filter((inv) => Number(inv.total ?? 0) > 0)
      .map((inv) => {
        const total = Number(inv.total ?? 0);
        const paid = Number(inv.paid ?? 0);
        return {
          id: `info-pinv:${inv.id}`,
          occurredAt: inv.created_at,
          kind: "sale",
          debit: Math.round(Math.min(paid, total) * 100) / 100,
          credit: Math.round(total * 100) / 100,
          reference: inv.invoice_number,
          description:
            lang === "ar"
              ? `فاتورة مشتريات نقدية — ${walkInName}`
              : `Cash purchase invoice — ${walkInName}`,
          referenceId: inv.id,
          referenceType: "purchase_invoice",
          sourceKind: "informational",
          derivedFrom: "purchase_invoices",
          status: inv.status,
          documentTotal: total,
          paidAmount: paid,
          remainingAmount: Math.max(0, total - paid),
          meta: {
            entitySource: "purchase_invoices",
            informational: true,
            paymentMethod: inv.payment_method,
            walkInName,
          },
        };
      });

    return {
      entity: {
        id: supplierId,
        type: "supplier",
        name: walkInName,
        phone: null,
        email: null,
        address: null,
        creditLimit: null,
        cachedBalance: 0,
      },
      entries,
      cachedBalance: 0,
      derived: false,
      partialData: false,
      warnings: [],
    };
  }

  const warnings: string[] = [];
  let partialData = false;

  const [supplierRes, documentsResult, ledgerRes, paymentsRes, refundsRes] = await Promise.all([
    supabase
      .from("suppliers")
      .select("id, name, phone, email, address, balance")
      .eq("id", supplierId)
      .maybeSingle(),
    fetchSupplierDocuments(supplierId)
      .then((docs) => ({ ok: true as const, docs }))
      .catch((err) => ({ ok: false as const, err })),
    (supabase as any)
      .from("supplier_ledger")
      .select(
        "id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key, currency_code, exchange_rate, original_amount",
      )
      .eq("supplier_id", supplierId)
      .order("occurred_at", { ascending: true })
      .order("id", { ascending: true }),
    (supabase as any)
      .from("supplier_payments")
      .select("id, voucher_number, payment_method, cashbox_id, bank_account_id")
      .eq("supplier_id", supplierId),
    (supabase as any)
      .from("supplier_refunds")
      .select("id, voucher_number, payment_method, cashbox_id, bank_account_id")
      .eq("supplier_id", supplierId),
  ]);

  if (supplierRes.error) {
    throw new Error(
      lang === "ar"
        ? `تعذّر تحميل بيانات المورد: ${supplierRes.error.message}`
        : `Failed to load supplier: ${supplierRes.error.message}`,
    );
  }

  if (ledgerRes.error) {
    const code = (ledgerRes.error as { code?: string }).code;
    if (code === "42501") {
      throw new Error(
        lang === "ar"
          ? "لا توجد صلاحية قراءة على دفتر الموردين (supplier_ledger). طبّق ترحيل 20261226000001 على قاعدة البيانات."
          : "No read permission on supplier_ledger. Apply migration 20261226000001.",
      );
    }
    throw new Error(
      lang === "ar"
        ? `تعذّر تحميل دفتر المورد: ${ledgerRes.error.message}`
        : `Failed to load supplier ledger: ${ledgerRes.error.message}`,
    );
  }

  let invoiceRows: PurchaseInvoiceRow[] = [];
  let returnRows: PurchaseReturnRow[] = [];
  let itemsByInvoice: InvoiceItemsMap = new Map();
  if (documentsResult.ok) {
    [invoiceRows, returnRows, itemsByInvoice] = documentsResult.docs;
  } else {
    partialData = true;
    warnings.push(
      lang === "ar"
        ? "تعذّر إثراء أرقام فواتير ومرتجعات المورد؛ الأرقام الدفترية سليمة."
        : "Could not enrich supplier invoice/return references; ledger amounts remain intact.",
    );
  }

  if (paymentsRes.error) {
    partialData = true;
    warnings.push(
      lang === "ar"
        ? `تعذّر إثراء أرقام سندات صرف المورد (${paymentsRes.error.message}).`
        : `Could not enrich supplier payment vouchers (${paymentsRes.error.message}).`,
    );
  }

  const supplier = supplierRes.data;
  /*
   * اتجاه الإشارة: suppliers.balance مخزَّن باتجاه المورد (له = دائن − مدين، موجب
   * عندما ندين له)، بينما محرك الكشف يحسب رصيد الدفتر دائماً مدين − دائن. بدون
   * هذا التحويل يظهر كل مورد سليم كأنه «تعاكس إشارة» بفرق ضعف رصيده.
   */
  const cachedLedgerBalance = supplier ? -Number(supplier.balance ?? 0) : null;
  const entity: StatementEntity | null = supplier
    ? {
        id: supplier.id,
        type: "supplier",
        name: supplier.name,
        phone: supplier.phone,
        email: supplier.email,
        address: supplier.address,
        creditLimit: null,
        cachedBalance: cachedLedgerBalance,
      }
    : null;

  const invoiceById = new Map(invoiceRows.map((row) => [row.id, row]));
  const returnById = new Map(returnRows.map((row) => [row.id, row]));
  const paymentById = new Map(
    (
      (paymentsRes.error ? [] : (paymentsRes.data ?? [])) as Array<{
        id: string;
        voucher_number: string | null;
        payment_method: string | null;
        cashbox_id?: string | null;
        bank_account_id?: string | null;
      }>
    ).map((row) => [row.id, row]),
  );

  // سندات قبض استرداد الدفعات المقدمة (قد لا يوجد الجدول قبل تطبيق ترحيله).
  const refundById = new Map(
    (
      (refundsRes.error ? [] : (refundsRes.data ?? [])) as Array<{
        id: string;
        voucher_number: string | null;
        payment_method: string | null;
        cashbox_id?: string | null;
        bank_account_id?: string | null;
      }>
    ).map((row) => [row.id, row]),
  );

  const ledgerRows = (ledgerRes.data ?? []) as SupplierLedgerRow[];
  const entries = ledgerRows.map((row) => {
    let reference: string | null = null;
    const meta: Record<string, unknown> = {};
    let documentTotal: number | null = null;
    let paidAmount: number | null = null;
    let remainingAmount: number | null = null;
    let cashboxId: string | null = null;
    let bankAccountId: string | null = null;

    if (row.reference_type === "purchase_invoice" && row.reference_id) {
      const invoice = invoiceById.get(row.reference_id);
      reference = invoice?.invoice_number ?? null;
      meta.paymentMethod = invoice?.payment_method ?? undefined;
      meta.items = itemsByInvoice.get(row.reference_id) ?? [];
      if (invoice) {
        const tot = Number(invoice.total ?? 0);
        const pd = Number(invoice.paid ?? 0);
        documentTotal = Math.round(tot * 100) / 100;
        paidAmount = Math.round(pd * 100) / 100;
        remainingAmount = Math.round(Math.max(0, tot - pd) * 100) / 100;
      }
    } else if (row.reference_type === "purchase_return" && row.reference_id) {
      const ret = returnById.get(row.reference_id);
      reference = ret?.return_number ?? null;
      if (ret) {
        documentTotal = ret.total != null ? Number(ret.total) : null;
        meta.partySettledAmount =
          ret.party_settled_amount != null
            ? Number(ret.party_settled_amount)
            : Number(ret.total ?? 0);
        meta.cashRefundAmount = ret.cash_refund_amount != null ? Number(ret.cash_refund_amount) : 0;
      }
    } else if (row.reference_type === "supplier_payment" && row.reference_id) {
      const payment = paymentById.get(row.reference_id);
      if (payment) {
        reference = payment.voucher_number;
        meta.paymentMethod = payment.payment_method ?? undefined;
        cashboxId = payment.cashbox_id ?? null;
        bankAccountId = payment.bank_account_id ?? null;
      }
    } else if (row.reference_type === "supplier_refund" && row.reference_id) {
      const refund = refundById.get(row.reference_id);
      meta.isSupplierRefund = true;
      if (refund) {
        reference = refund.voucher_number;
        meta.paymentMethod = refund.payment_method ?? undefined;
        cashboxId = refund.cashbox_id ?? null;
        bankAccountId = refund.bank_account_id ?? null;
      }
    } else if (row.reference_type === "purchase_invoice_payment" && row.reference_id) {
      const invoice = invoiceById.get(row.reference_id);
      reference = invoice?.invoice_number ?? null;
      meta.paymentMethod = invoice?.payment_method ?? undefined;
      meta.bundledWithInvoice = true;
    } else if (row.reference_type === "opening_balance") {
      reference = row.note ?? (lang === "ar" ? "رصيد افتتاحي" : "Opening balance");
    }

    const mapped = supplierLedgerRowToEntry(row, reference, meta);
    if (mapped.sourceKind === "unclassified") {
      warnings.push(
        lang === "ar"
          ? `قيد غير مصنف النوع (${row.entry_type}) في دفتر المورد.`
          : `Unclassified entry type (${row.entry_type}) in supplier ledger.`,
      );
    }
    return {
      ...mapped,
      documentTotal,
      paidAmount,
      remainingAmount,
      cashboxId,
      bankAccountId,
    };
  });
  // every purchase invoice with no independent receivable entry shows as informational
  const informationalInvoices: LedgerEntry[] = [];
  const referencedInvoiceIds = new Set(
    ledgerRows.map((row) => row.reference_id).filter((id): id is string => Boolean(id)),
  );
  for (const invoice of invoiceRows) {
    if (referencedInvoiceIds.has(invoice.id)) continue;
    if (invoice.status === "cancelled" || invoice.status === "draft") continue;
    const total = Number(invoice.total ?? 0);
    if (!(total > 0)) continue;
    const paid = Number(invoice.paid ?? 0);
    const walkInName = normalizeWalkInName(invoice.walk_in_name) || null;
    informationalInvoices.push({
      id: `info-pinv:${invoice.id}`,
      occurredAt: invoice.created_at,
      kind: "sale",
      debit: Math.round(Math.min(paid, total) * 100) / 100,
      credit: Math.round(total * 100) / 100,
      reference: invoice.invoice_number,
      description:
        lang === "ar"
          ? `فاتورة مشتريات نقدية${walkInName ? ` — ${walkInName}` : ""}`
          : `Cash purchase invoice${walkInName ? ` — ${walkInName}` : ""}`,
      referenceId: invoice.id,
      referenceType: "purchase_invoice",
      sourceKind: "informational",
      derivedFrom: "purchase_invoices",
      status: invoice.status,
      documentTotal: total,
      paidAmount: paid,
      remainingAmount: Math.max(0, total - paid),
      meta: {
        entitySource: "purchase_invoices",
        informational: true,
        paymentMethod: invoice.payment_method,
        walkInName,
      },
    });
  }

  return {
    entity,
    entries: [...entries, ...informationalInvoices],
    cachedBalance: cachedLedgerBalance,
    derived: false,
    partialData,
    warnings,
  };
}
/**
 * قراءة حركات كل الموردين من `supplier_ledger` (مصدر الحقيقة الموحّد) — لكشف الديون الدائنة.
 */
export async function loadAllSupplierEntries(
  _lang: "ar" | "en" = "ar",
): Promise<Map<string, LedgerEntry[]>> {
  const { data, error } = await (supabase as any)
    .from("supplier_ledger")
    .select(
      "id, supplier_id, entry_type, debit, credit, occurred_at, note, reference_id, reference_type, source_key",
    )
    .order("occurred_at", { ascending: true })
    .order("id", { ascending: true });

  if (!error && Array.isArray(data)) {
    const map = new Map<string, LedgerEntry[]>();
    for (const row of data as (SupplierLedgerRow & { supplier_id: string })[]) {
      const key = row.supplier_id;
      if (!key) continue;
      const entry = supplierLedgerRowToEntry(row, null, { entityId: key });
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }

  // لا نُخفي أخطاء الصلاحيات أو قاعدة البيانات كقائمة فارغة
  if (error) {
    throw new Error(error.message);
  }
  return new Map();
}
