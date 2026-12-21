/**
 * Statement Adapter — المورد
 *
 * ⚠️ لا يوجد دفتر موردين في قاعدة البيانات (لا supplier_ledger ولا supplier_payments).
 * لذلك تُشتقّ الحركات من المستندات الموجودة فعليًا:
 *   purchase_invoices  → حركة توريد (credit) + سداد مرافق (debit = paid)
 *   purchase_returns   → حركة مرتجع (debit)
 *
 * القيد المعماري المعتمد (قرار المستخدم #2): نقبل هذا الاشتقاق مع وسم واضح
 * «سداد مرافق للفاتورة» لأن `purchase_invoices.paid` قيمة تراكمية بلا تاريخ سداد مستقل.
 *
 * قراءة فقط — صفر تغيير في قاعدة البيانات.
 */

import { supabase } from "@/integrations/supabase/client";
import { rawRest } from "../untyped";
import type { LedgerEntry, StatementEntity } from "../types";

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
  note: string | null;
  created_at: string;
}

/**
 * تحويل فاتورة توريد إلى حركة واحدة.
 * الرصيد المستحق للمورد = total - paid (لأن جزءًا قد يكون مدفوعًا مقدَّمًا).
 * ونُولّد سطر سداد منفصل بقيمة paid مع وسم صريح حتى لا يُفهم كتاريخ سداد حقيقي.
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
      meta: {
        entitySource: "purchase_invoices",
        status: row.status,
        paymentMethod: row.payment_method,
        note: row.note,
        itemCount: itemLines.length,
        // تفاصيل الفاتورة: ماذا اشترى وكم الكمية وسعر الوحدة
        items: itemLines,
      },
    });
  }

  // سداد مُدمج داخل الفاتورة — بلا تاريخ سداد مستقل في قاعدة البيانات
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

  // حالة نادرة: paid > total (دفعة مقدمة/إفراط) → نُظهر زيادة السداد كحركة مستقلة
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
      meta: { entitySource: "purchase_invoices.paid", derived: true, overpayment: true },
    });
  }

  return entries;
}

/** تحويل مرتجع مشتريات إلى حركة واحدة (تخفيض المستحق للمورد) */
function purchaseReturnToEntries(row: PurchaseReturnRow, lang: "ar" | "en" = "ar"): LedgerEntry {
  return {
    id: `pret:${row.id}`,
    occurredAt: row.created_at,
    kind: "return",
    debit: Number(row.total ?? 0),
    credit: 0,
    reference: row.return_number,
    description: row.note || (lang === "ar" ? "مرتجع مشتريات" : "Purchase return"),
    referenceId: row.id,
    referenceType: "purchase_return",
    meta: {
      entitySource: "purchase_returns",
      note: row.note,
      invoiceId: row.invoice_id,
    },
  };
}

/**
 * تنظيف بنود الفاتورة — يتخطى الصفوف بلا كمية/بلا منتج ويوحّد الشكل.
 * الغرض: عرض «ماذا اشترى وكم الكمية» داخل تفصيل القيد.
 */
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

/** أعمدة فاتورة الشراء كما يقرأها هذا المحوّل */
const PURCHASE_INVOICE_COLUMNS =
  "id,invoice_number,supplier_id,total,paid,status,payment_method,note,created_at";
const PURCHASE_RETURN_COLUMNS = "id,return_number,supplier_id,invoice_id,total,note,created_at";

/**
 * قراءة جدول مستندات للمورد بنفس طريقة كشف العملاء (عميل Supabase المباشر)،
 * مع الرجوع إلى الوسيط `raw-rest` فقط إن فشل الطلب المباشر.
 *
 * سابقًا كان الكشف يعتمد على `raw-rest` وحده؛ وأي بيئة لا تنشر هذه الدالة
 * (Docker/استضافة ذاتية) أو أي خطأ فيها كان يُسقط كشف المورد بالكامل.
 */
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

/** تقسيم قائمة المعرّفات حتى لا يتجاوز عنوان الطلب حدود الخادم. */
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
    ),
  ]);

  // بنود الفواتير — للتفصيل فقط، وفشلها لا يُسقط الكشف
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
  /** هل البيانات مُشتقّة (لا يوجد دفتر موردين)؟ */
  derived: boolean;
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

function supplierLedgerEntryKind(row: SupplierLedgerRow): LedgerEntry["kind"] {
  if (row.reference_type === "purchase_invoice" || row.entry_type === "PURCHASE_INVOICE") {
    return "sale";
  }
  if (
    row.reference_type === "supplier_payment" ||
    row.reference_type === "purchase_invoice_payment" ||
    row.entry_type === "PAYMENT"
  ) {
    return "payment";
  }
  if (row.reference_type === "purchase_return" || row.entry_type === "RETURN") {
    return "return";
  }
  return "adjustment";
}

export function supplierLedgerRowToEntry(
  row: SupplierLedgerRow,
  reference: string | null = null,
  meta: Record<string, unknown> = {},
): LedgerEntry {
  return {
    id: `ledger:${row.id}`,
    occurredAt: row.occurred_at,
    kind: supplierLedgerEntryKind(row),
    debit: Number(row.debit ?? 0),
    credit: Number(row.credit ?? 0),
    reference,
    description: row.note,
    referenceId: row.reference_id,
    referenceType: row.reference_type,
    currencyCode: row.currency_code?.trim().toUpperCase() || null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    originalAmount: row.original_amount != null ? Number(row.original_amount) : null,
    meta: {
      ...meta,
      sourceKey: row.source_key,
      ledgerId: row.id,
      entitySource: "supplier_ledger",
    },
  };
}

export async function loadSupplierStatement(
  supplierId: string,
  lang: "ar" | "en" = "ar",
): Promise<SupplierStatementData> {
  const supplierRes = await supabase
    .from("suppliers")
    .select("id, name, phone, email, address, balance")
    .eq("id", supplierId)
    .maybeSingle();

  const [invoiceRows, returnRows, itemsByInvoice, ledgerRes, paymentsRes] = await Promise.all([
    // المستندات تُستخدم لأرقام المراجع وتفصيل البنود فقط؛ دفتر المورد هو
    // مصدر الحقيقة، فلا نُسقط الكشف كله إن تعذّرت قراءتها.
    fetchSupplierDocuments(supplierId).catch(
      () => [[], [], new Map()] as [PurchaseInvoiceRow[], PurchaseReturnRow[], InvoiceItemsMap],
    ),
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
      .select("id, voucher_number, payment_method")
      .eq("supplier_id", supplierId),
  ]).then(
    async ([documents, ledger, payments]) =>
      [documents[0], documents[1], documents[2], ledger, payments] as const,
  );

  if (ledgerRes.error) {
    const code = (ledgerRes.error as { code?: string }).code;
    if (code === "42501") {
      throw new Error(
        lang === "ar"
          ? "لا توجد صلاحية قراءة على دفتر الموردين (supplier_ledger). طبّق ترحيل 20261226000001 على قاعدة البيانات."
          : "No read permission on supplier_ledger. Apply migration 20261226000001.",
      );
    }
    throw ledgerRes.error;
  }
  // سندات الصرف تُستخدم لرقم السند وطريقة الدفع فقط — فشلها لا يُسقط الكشف.

  const supplier = supplierRes.data;
  const entity: StatementEntity | null = supplier
    ? {
        id: supplier.id,
        type: "supplier",
        name: supplier.name,
        phone: supplier.phone,
        email: supplier.email,
        address: supplier.address,
        creditLimit: null,
        cachedBalance: Number(supplier.balance ?? 0),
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
      }>
    ).map((row) => [row.id, row]),
  );
  const entries = ((ledgerRes.data ?? []) as SupplierLedgerRow[]).map((row) => {
    let reference: string | null = null;
    const meta: Record<string, unknown> = {};

    if (row.reference_type === "purchase_invoice" && row.reference_id) {
      const invoice = invoiceById.get(row.reference_id);
      reference = invoice?.invoice_number ?? null;
      meta.paymentMethod = invoice?.payment_method ?? undefined;
      meta.items = itemsByInvoice.get(row.reference_id) ?? [];
    } else if (row.reference_type === "purchase_return" && row.reference_id) {
      reference = returnById.get(row.reference_id)?.return_number ?? null;
    } else if (
      (row.reference_type === "supplier_payment" ||
        row.reference_type === "purchase_invoice_payment") &&
      row.reference_id
    ) {
      const payment = paymentById.get(row.reference_id);
      if (payment) {
        reference = payment.voucher_number;
        meta.paymentMethod = payment.payment_method ?? undefined;
      } else {
        const invoice = invoiceById.get(row.reference_id);
        reference = invoice?.invoice_number ?? null;
        meta.paymentMethod = invoice?.payment_method ?? undefined;
      }
    }

    return supplierLedgerRowToEntry(row, reference, meta);
  });

  return {
    entity,
    entries,
    cachedBalance: supplier ? Number(supplier.balance ?? 0) : null,
    derived: false,
  };
}

/** قراءة حركات كل الموردين — لكشف الديون الدائنة */
export async function loadAllSupplierEntries(
  lang: "ar" | "en" = "ar",
): Promise<Map<string, LedgerEntry[]>> {
  const [invoiceRows, returnRows, itemsByInvoice] = await fetchSupplierDocuments();

  const map = new Map<string, LedgerEntry[]>();
  const push = (supplierId: string, entry: LedgerEntry) => {
    entry.meta = { ...(entry.meta ?? {}), entityId: supplierId };
    const list = map.get(supplierId);
    if (list) list.push(entry);
    else map.set(supplierId, [entry]);
  };

  for (const row of invoiceRows) {
    if (!row.supplier_id) continue;
    for (const entry of purchaseInvoiceToEntries(row, lang, itemsByInvoice.get(row.id) ?? [])) {
      push(row.supplier_id, entry);
    }
  }
  for (const row of returnRows) {
    if (!row.supplier_id) continue;
    push(row.supplier_id, purchaseReturnToEntries(row, lang));
  }

  return map;
}
