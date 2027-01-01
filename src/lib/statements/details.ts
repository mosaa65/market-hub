/**
 * تفاصيل صفوف الكشف — طبقة إثراء للعرض فقط (emad-fi-98)
 * ---------------------------------------------------------------------------
 * الكشف كان يعرض: النوع، البيان، مدين، دائن، الرصيد. هذه الطبقة تجلب لكل حركة
 * ما يحمله مستندها الأصلي فعلياً في قاعدة البيانات، دون أي اختراع:
 *   - الفواتير: الإجمالي قبل الخصم، الخصم، الضريبة، المدفوع، المتبقي، المخزن،
 *     عدد الأصناف والكميات وأسماؤها، الملاحظة، المستخدم المنشئ.
 *   - السندات (قبض/صرف/استرداد): الصندوق/البنك/المحفظة، مرجع الدفع، الفاتورة
 *     المرتبطة، الملاحظة، المستخدم.
 *   - المرتجعات: الفاتورة الأصلية، المخزن، الأصناف، الملاحظة.
 *   - سندات الخزينة والتحويلات والمصروفات (كشف الصندوق): الطرف، الوجهة، الفئة.
 *
 * مبادئ:
 *   1) لا تمسّ الأرقام الدفترية إطلاقاً (مدين/دائن/رصيد) — معلومات إضافية فقط.
 *   2) كل استعلام مستقل؛ فشل أحدها (جدول/عمود غير موجود أو صلاحية) لا يكسر الكشف
 *      بل يُسجَّل تنبيه ويبقى العمود فارغاً «—».
 *   3) الاستعلامات بالمعرّفات الظاهرة في الكشف فقط، مقسّمة على دفعات.
 */

import { supabase } from "@/integrations/supabase/client";
import { resolveAtomicVesselPair } from "./adapters/invoice-cash-reconciliation";
import type { LedgerEntry, StatementEntityType } from "./types";

/** حالة سداد المستند */
export type SettlementStatus = "paid" | "partial" | "unpaid";

export interface StatementRowDetails {
  /** إجمالي المستند (الفاتورة/المرتجع/السند) */
  documentTotal: number | null;
  /** الإجمالي قبل الخصم والضريبة */
  subtotal: number | null;
  discount: number | null;
  tax: number | null;
  /** المدفوع من المستند والمتبقي عليه */
  paidAmount: number | null;
  remainingAmount: number | null;
  settlementStatus: SettlementStatus | null;
  /** عدد البنود وإجمالي الكميات وملخص بأسماء الأصناف */
  itemsCount: number | null;
  itemsQuantity: number | null;
  itemsSummary: string | null;
  warehouse: string | null;
  /** الصندوق أو الحساب البنكي أو المحفظة */
  treasury: string | null;
  /** الطرف المقابل (لكشف الصندوق) */
  counterparty: string | null;
  /** مرجع الدفع (رقم الحوالة/الشيك/العملية) */
  paymentReference: string | null;
  notes: string | null;
  createdBy: string | null;
  /** تاريخ الاستحقاق إن وُجد في المصدر */
  dueDate: string | null;
  /** عمر المستحق بالأيام (لمستند عليه متبقٍ) */
  ageDays: number | null;
  /** العملة الأصلية وسعر الصرف */
  currency: string | null;
  /** الفاتورة المرتبطة (للمرتجعات وسندات القبض والصرف المرتبطة بفاتورة) */
  linkedInvoiceId?: string | null;
  linkedInvoiceNumber?: string | null;
  linkedInvoiceType?: "sales" | "purchase" | null;
  /** حالة المستند الخام من قاعدة البيانات */
  documentStatus?: string | null;
  /** طريقة الدفع الخام من رأس المستند إن لم تكن مرفقة بالحركة */
  paymentMethod?: string | null;
}

export interface StatementDetailsResult {
  byEntryId: Record<string, StatementRowDetails>;
  warnings: string[];
}

type Row = Record<string, unknown>;

const CHUNK = 150;

function str(value: unknown): string | null {
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function uniq(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))];
}

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** جلب صفوف جدول بالمعرّفات مع تحمّل الأخطاء. */
async function fetchByIds(
  table: string,
  column: string,
  ids: string[],
  select: string,
  warnings: string[],
  fallbackSelect?: string,
): Promise<Row[]> {
  if (!ids.length) return [];
  const client = supabase as unknown as {
    from: (t: string) => {
      select: (s: string) => {
        in: (
          c: string,
          v: string[],
        ) => Promise<{ data: Row[] | null; error: { message: string } | null }>;
      };
    };
  };
  const rows: Row[] = [];
  for (const part of chunks(ids)) {
    let res = await client.from(table).select(select).in(column, part);
    if (res.error && fallbackSelect) {
      res = await client.from(table).select(fallbackSelect).in(column, part);
    }
    if (res.error) {
      warnings.push(`تفاصيل «${table}» غير متاحة: ${res.error.message}`);
      return rows;
    }
    rows.push(...(res.data ?? []));
  }
  return rows;
}

function settlementOf(total: number | null, paid: number | null): SettlementStatus | null {
  if (total == null || total <= 0.004 || paid == null) return null;
  if (paid + 0.005 >= total) return "paid";
  if (paid > 0.004) return "partial";
  return "unpaid";
}

function daysBetween(fromIso: string, to = new Date()): number | null {
  const t = new Date(fromIso).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.floor((to.getTime() - t) / 86_400_000));
}

function emptyDetails(): StatementRowDetails {
  return {
    documentTotal: null,
    subtotal: null,
    discount: null,
    tax: null,
    paidAmount: null,
    remainingAmount: null,
    settlementStatus: null,
    itemsCount: null,
    itemsQuantity: null,
    itemsSummary: null,
    warehouse: null,
    treasury: null,
    counterparty: null,
    paymentReference: null,
    notes: null,
    createdBy: null,
    dueDate: null,
    ageDays: null,
    currency: null,
    linkedInvoiceId: null,
    linkedInvoiceNumber: null,
    linkedInvoiceType: null,
    documentStatus: null,
    paymentMethod: null,
  };
}

interface ItemsAgg {
  count: number;
  quantity: number;
  names: string[];
}

function aggregateItems(rows: Row[], key: string, lang: "ar" | "en"): Map<string, ItemsAgg> {
  const map = new Map<string, ItemsAgg>();
  for (const row of rows) {
    const id = str(row[key]);
    if (!id) continue;
    const agg = map.get(id) ?? { count: 0, quantity: 0, names: [] };
    agg.count += 1;
    agg.quantity += Number(row.quantity ?? 0) || 0;
    const product = (row.products ?? {}) as Row;
    const name =
      lang === "ar"
        ? str(product.name_ar) || str(product.name)
        : str(product.name) || str(product.name_ar);
    if (name && !agg.names.includes(name)) agg.names.push(name);
    map.set(id, agg);
  }
  return map;
}

/** «3 أصناف · 12 قطعة — زيت، سكر، أرز…» */
export function formatItemsSummary(agg: ItemsAgg | undefined, lang: "ar" | "en"): string | null {
  if (!agg || agg.count === 0) return null;
  const qty = Math.round(agg.quantity * 1000) / 1000;
  const head =
    lang === "ar"
      ? `${agg.count} ${agg.count === 1 ? "صنف" : "أصناف"} · كمية ${qty}`
      : `${agg.count} item${agg.count === 1 ? "" : "s"} · qty ${qty}`;
  if (!agg.names.length) return head;
  const shown = agg.names.slice(0, 3).join(lang === "ar" ? "، " : ", ");
  return `${head} — ${shown}${agg.names.length > 3 ? "…" : ""}`;
}

/** هل السطر نتيجة مستند بعينه؟ */
function docKey(entry: LedgerEntry): { type: string; id: string } | null {
  const type = entry.referenceType ?? null;
  const id = entry.referenceId ?? null;
  if (!type || !id) return null;
  return { type, id };
}

const INVOICE_TYPES: Record<string, "sales" | "purchase"> = {
  sales_invoice: "sales",
  sales_invoice_payment: "sales",
  purchase_invoice: "purchase",
  purchase_invoice_payment: "purchase",
};

/**
 * تحميل تفاصيل كل الحركات الظاهرة في الكشف.
 * يُستدعى بعد تحميل الكشف ولا يؤخره؛ الأعمدة الجديدة تمتلئ عند وصول النتيجة.
 */
export async function loadStatementRowDetails(
  entityType: StatementEntityType,
  entries: LedgerEntry[],
  lang: "ar" | "en" = "ar",
): Promise<StatementDetailsResult> {
  const warnings: string[] = [];
  const ids: Record<string, string[]> = {};
  for (const entry of entries) {
    const key = docKey(entry);
    if (!key) continue;
    (ids[key.type] ??= []).push(key.id);
  }
  const salesInvoiceIds = uniq([
    ...(ids.sales_invoice ?? []),
    ...(ids.sales_invoice_payment ?? []),
  ]);
  const purchaseInvoiceIds = uniq([
    ...(ids.purchase_invoice ?? []),
    ...(ids.purchase_invoice_payment ?? []),
  ]);

  // 1) رؤوس المستندات (select * يتحمّل اختلاف الأعمدة بين نسخ قاعدة البيانات)
  const [
    salesReturns,
    purchaseReturns,
    customerPayments,
    supplierPayments,
    supplierRefunds,
    treasuryVouchers,
    treasuryTransfers,
    expensePayments,
    legacyExpenses,
    ownerDrawings,
  ] = await Promise.all([
    fetchByIds("sales_returns", "id", uniq(ids.sales_return ?? []), "*", warnings),
    fetchByIds("purchase_returns", "id", uniq(ids.purchase_return ?? []), "*", warnings),
    fetchByIds("customer_payments", "id", uniq(ids.customer_payment ?? []), "*", warnings),
    fetchByIds("supplier_payments", "id", uniq(ids.supplier_payment ?? []), "*", warnings),
    fetchByIds("supplier_refunds", "id", uniq(ids.supplier_refund ?? []), "*", warnings),
    fetchByIds("treasury_vouchers", "id", uniq(ids.treasury_voucher ?? []), "*", warnings),
    fetchByIds("treasury_transfers", "id", uniq(ids.treasury_transfer ?? []), "*", warnings),
    fetchByIds("expense_payments", "id", uniq(ids.expense_payment ?? []), "*", warnings),
    fetchByIds("expenses", "id", uniq(ids.expense ?? []), "*", warnings),
    fetchByIds("owner_drawings", "id", uniq(ids.owner_drawing ?? []), "*", warnings),
  ]);

  // الفواتير المرتبطة بالسندات والمرتجعات تُجلب أيضاً لعرض رقمها
  const linkedSales = uniq([
    ...salesReturns.map((r) => str(r.invoice_id) ?? str(r.sales_invoice_id)),
    ...customerPayments.map((r) => str(r.invoice_id)),
  ]);
  const linkedPurchases = uniq([
    ...purchaseReturns.map((r) => str(r.invoice_id) ?? str(r.purchase_invoice_id)),
    ...supplierPayments.map((r) => str(r.invoice_id) ?? str(r.purchase_invoice_id)),
  ]);
  const allSales = uniq([...salesInvoiceIds, ...linkedSales]);
  const allPurchases = uniq([...purchaseInvoiceIds, ...linkedPurchases]);

  const [salesInvoices, purchaseInvoices, salesItems, purchaseItems, srItems, prItems] =
    await Promise.all([
      fetchByIds("sales_invoices", "id", allSales, "*", warnings),
      fetchByIds("purchase_invoices", "id", allPurchases, "*", warnings),
      fetchByIds(
        "sales_invoice_items",
        "invoice_id",
        salesInvoiceIds,
        "invoice_id, quantity, products(name, name_ar)",
        warnings,
        "invoice_id, quantity",
      ),
      fetchByIds(
        "purchase_invoice_items",
        "invoice_id",
        purchaseInvoiceIds,
        "invoice_id, quantity, products(name, name_ar)",
        warnings,
        "invoice_id, quantity",
      ),
      fetchByIds(
        "sales_return_items",
        "return_id",
        uniq(ids.sales_return ?? []),
        "return_id, quantity, products(name, name_ar)",
        warnings,
        "return_id, quantity",
      ),
      fetchByIds(
        "purchase_return_items",
        "return_id",
        uniq(ids.purchase_return ?? []),
        "return_id, quantity, products(name, name_ar)",
        warnings,
        "return_id, quantity",
      ),
    ]);

  const allHeaders = [
    ...salesInvoices,
    ...purchaseInvoices,
    ...salesReturns,
    ...purchaseReturns,
    ...customerPayments,
    ...supplierPayments,
    ...supplierRefunds,
    ...treasuryVouchers,
    ...treasuryTransfers,
    ...expensePayments,
    ...legacyExpenses,
    ...ownerDrawings,
  ];

  // 2) القواميس: المخازن، الصناديق، الحسابات البنكية/المحافظ، المستخدمون
  const cashboxIds = uniq([
    ...allHeaders.flatMap((r) => [str(r.cashbox_id), str(r.from_cashbox_id), str(r.to_cashbox_id)]),
    ...entries.map((e) => e.cashboxId ?? null),
  ]);
  const bankIds = uniq([
    ...allHeaders.flatMap((r) => [
      str(r.bank_account_id),
      str(r.from_bank_account_id),
      str(r.to_bank_account_id),
    ]),
    ...entries.flatMap((e) => [e.bankAccountId ?? null, e.walletId ?? null]),
  ]);
  const [warehouses, cashboxes, banks, profiles] = await Promise.all([
    fetchByIds(
      "warehouses",
      "id",
      uniq(allHeaders.map((r) => str(r.warehouse_id))),
      "id, name, name_ar",
      warnings,
    ),
    fetchByIds("cashboxes", "id", cashboxIds, "id, name_ar, name_en", warnings),
    fetchByIds(
      "company_bank_accounts",
      "id",
      bankIds,
      "id, name_ar, name_en, kind, bank_name",
      warnings,
    ),
    fetchByIds(
      "profiles",
      "id",
      uniq(allHeaders.map((r) => str(r.created_by))),
      "id, full_name",
      warnings,
    ),
  ]);

  const nameOf = (row: Row | undefined) =>
    row
      ? lang === "ar"
        ? str(row.name_ar) || str(row.name) || str(row.name_en)
        : str(row.name_en) || str(row.name) || str(row.name_ar)
      : null;
  const byId = (rows: Row[]) => new Map(rows.map((r) => [String(r.id), r]));
  const warehouseById = byId(warehouses);
  const cashboxById = byId(cashboxes);
  const bankById = byId(banks);
  const profileById = byId(profiles);
  const salesById = byId(salesInvoices);
  const purchasesById = byId(purchaseInvoices);
  const headerMaps: Record<string, Map<string, Row>> = {
    sales_return: byId(salesReturns),
    purchase_return: byId(purchaseReturns),
    customer_payment: byId(customerPayments),
    supplier_payment: byId(supplierPayments),
    supplier_refund: byId(supplierRefunds),
    treasury_voucher: byId(treasuryVouchers),
    treasury_transfer: byId(treasuryTransfers),
    expense_payment: byId(expensePayments),
    expense: byId(legacyExpenses),
    owner_drawing: byId(ownerDrawings),
  };
  const salesItemsAgg = aggregateItems(salesItems, "invoice_id", lang);
  const purchaseItemsAgg = aggregateItems(purchaseItems, "invoice_id", lang);
  const srItemsAgg = aggregateItems(srItems, "return_id", lang);
  const prItemsAgg = aggregateItems(prItems, "return_id", lang);

  const treasuryName = (cashboxId: string | null, bankId: string | null): string | null => {
    if (cashboxId) return nameOf(cashboxById.get(cashboxId)) ?? null;
    if (bankId) {
      const bank = bankById.get(bankId);
      if (!bank) return null;
      const base = nameOf(bank);
      const kind = str(bank.kind);
      const tag =
        kind === "WALLET"
          ? lang === "ar"
            ? "محفظة"
            : "Wallet"
          : kind === "POS_TERMINAL"
            ? lang === "ar"
              ? "نقاط بيع"
              : "POS"
            : lang === "ar"
              ? "بنك"
              : "Bank";
      return base ? `${base} (${tag})` : null;
    }
    return null;
  };

  const now = new Date();
  const byEntryId: Record<string, StatementRowDetails> = {};

  for (const entry of entries) {
    const d = emptyDetails();
    const key = docKey(entry);
    let header: Row | undefined;
    let invoice: Row | undefined;

    if (key && INVOICE_TYPES[key.type]) {
      invoice =
        INVOICE_TYPES[key.type] === "sales" ? salesById.get(key.id) : purchasesById.get(key.id);
      header = invoice;
      const agg =
        INVOICE_TYPES[key.type] === "sales"
          ? salesItemsAgg.get(key.id)
          : purchaseItemsAgg.get(key.id);
      if (agg) {
        d.itemsCount = agg.count;
        d.itemsQuantity = Math.round(agg.quantity * 1000) / 1000;
        d.itemsSummary = formatItemsSummary(agg, lang);
      }
      if (invoice) {
        d.subtotal = num(invoice.subtotal);
        d.discount = num(invoice.discount ?? invoice.discount_amount);
        d.tax = num(invoice.tax ?? invoice.tax_amount);
        d.dueDate = str(invoice.due_date);
      }
    } else if (key) {
      header = headerMaps[key.type]?.get(key.id);
      if (header) {
        if (key.type === "sales_return" || key.type === "purchase_return") {
          const agg = (key.type === "sales_return" ? srItemsAgg : prItemsAgg).get(key.id);
          if (agg) {
            d.itemsCount = agg.count;
            d.itemsQuantity = Math.round(agg.quantity * 1000) / 1000;
            d.itemsSummary = formatItemsSummary(agg, lang);
          }
          d.subtotal = num(header.subtotal);
          d.discount = num(header.discount);
          d.tax = num(header.tax);
          d.documentTotal = num(header.total);
        } else {
          d.documentTotal = num(header.amount ?? header.total);
        }
        if (key.type === "treasury_transfer") {
          const from = treasuryName(str(header.from_cashbox_id), str(header.from_bank_account_id));
          const to = treasuryName(str(header.to_cashbox_id), str(header.to_bank_account_id));
          if (from || to) d.counterparty = `${from ?? "—"} ← ${to ?? "—"}`;
        }
        if (key.type === "treasury_voucher") {
          d.counterparty =
            str(header.party_name) ?? str(header.payee_name) ?? str(header.payer_name);
        }
      }
    }

    // قيم موجودة أصلاً على الحركة تتقدّم على ما جُلب (هي مصدر الحقيقة للكشف)
    d.documentTotal = entry.documentTotal ?? d.documentTotal ?? num(invoice?.total);
    d.paidAmount = entry.paidAmount ?? num(invoice?.paid);
    d.remainingAmount =
      entry.remainingAmount ??
      (d.documentTotal != null && d.paidAmount != null
        ? Math.round(Math.max(0, d.documentTotal - d.paidAmount) * 100) / 100
        : null);
    if (key && INVOICE_TYPES[key.type] && !key.type.endsWith("_payment")) {
      d.settlementStatus = settlementOf(d.documentTotal, d.paidAmount);
      if ((d.remainingAmount ?? 0) > 0.004) {
        d.ageDays = daysBetween(d.dueDate ?? entry.occurredAt, now);
      }
    }

    // إسناد ذرّي للوعاء: لا نخلط أبداً بنك سطر التقسيم بصندوق رأس الفاتورة
    const { cashboxId, bankAccountId: bankId } = resolveAtomicVesselPair(entry, header);
    d.treasury = treasuryName(cashboxId, bankId);
    d.warehouse = nameOf(warehouseById.get(str(header?.warehouse_id) ?? ""));
    d.paymentReference =
      str(header?.payment_reference) ??
      str(header?.reference_no) ??
      str(header?.transaction_reference) ??
      str(header?.reference) ??
      str(header?.cheque_number);
    d.notes = str(header?.note) ?? str(header?.notes) ?? str(header?.description);
    if (d.notes && d.notes === str(entry.description)) d.notes = null;
    d.createdBy = str(profileById.get(str(header?.created_by) ?? "")?.full_name);
    d.counterparty =
      d.counterparty ?? (entityType === "cash" ? str(entry.meta?.counterparty) : null);
    d.documentStatus = str(header?.status) ?? str(entry.status) ?? str(entry.meta?.status);
    d.paymentMethod =
      str(entry.meta?.paymentMethod) ??
      str(header?.payment_method) ??
      str(header?.refund_method);
    if (key && header && !INVOICE_TYPES[key.type]) {
      if (key.type === "sales_return" || key.type === "customer_payment") {
        const lid = str(header.invoice_id) ?? str(header.sales_invoice_id);
        if (lid) {
          d.linkedInvoiceId = lid;
          d.linkedInvoiceType = "sales";
          d.linkedInvoiceNumber = str(salesById.get(lid)?.invoice_number);
        }
      } else if (key.type === "purchase_return" || key.type === "supplier_payment") {
        const lid = str(header.invoice_id) ?? str(header.purchase_invoice_id);
        if (lid) {
          d.linkedInvoiceId = lid;
          d.linkedInvoiceType = "purchase";
          d.linkedInvoiceNumber = str(purchasesById.get(lid)?.invoice_number);
        }
      }
    }
    const currency = str(entry.currencyCode);
    const rate = Number(entry.exchangeRate ?? 0);
    d.currency = currency ? (rate && rate !== 1 ? `${currency} @ ${rate}` : currency) : null;

    byEntryId[entry.id] = d;
  }

  return { byEntryId, warnings: uniq(warnings) };
}
