/**
 * تقارير الرقابة في الخادم (R7): السجل اليومي الموحد، وحالة الترحيل وسلامة القيد،
 * والخصومات الممنوحة. الجلب من المصادر المسطحة والحساب هنا.
 */
import { sortReportRows } from "./contract";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { applyDateFilter, applyOneOrMany, applyStatusFilter } from "./filters";
import { searchTerm, toNumber } from "./shared";
import {
  discountPercent,
  invoiceOperationType,
  type OperationRow,
  type OperationType,
  postingState,
  summarizeOperations,
  uniqueReturns,
} from "./calculations/control";
import { todayBusinessDate } from "./party-reports";

type AnyFilters = Record<string, any>;
type Sort = { field?: string; order?: "asc" | "desc" };

function matches(term: string, ...values: Array<string | null | undefined>) {
  if (!term) return true;
  const needle = term.toLowerCase();
  return values.some((value) => value && value.toLowerCase().includes(needle));
}

/** الفترة الافتراضية للسجل اليومي: اليوم. */
function withDefaultDay(filters: AnyFilters): AnyFilters {
  if (filters.startDate || filters.endDate) return filters;
  const today = todayBusinessDate();
  return { ...filters, startDate: today, endDate: today };
}

const byUser = (query: any, filters: AnyFilters) =>
  applyOneOrMany(query, "created_by", filters.userIds, filters.userId);

/**
 * السجل اليومي الموحد: فواتير البيع والشراء، المرتجعات، سندات القبض والصرف، والإلغاءات.
 * كل الحالات تظهر (السجل للرقابة)، والإلغاء لا يدخل في مجموع المبالغ.
 */
export async function computeOperationsLog(supabase: any, rawFilters: AnyFilters, sort: Sort = {}) {
  const filters = withDefaultDay(rawFilters);
  const wanted: Set<OperationType> | null = filters.operationTypes?.length
    ? new Set(filters.operationTypes)
    : filters.operationType
      ? new Set([filters.operationType])
      : null;
  const want = (...types: OperationType[]) => !wanted || types.some((type) => wanted.has(type));
  const empty = Promise.resolve([] as Record<string, any>[]);
  const dateOnly = (query: any) => {
    if (filters.startDate) query = query.gte("payment_date", filters.startDate);
    if (filters.endDate) query = query.lte("payment_date", filters.endDate);
    return byUser(query, filters);
  };

  const [sales, purchases, saleReturns, purchaseReturns, receipts, payments] = await Promise.all([
    want("sale", "cancellation")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "sales_invoice_register",
          columns: [
            "invoice_id",
            "invoice_number",
            "created_at",
            "status",
            "customer_name",
            "walk_in_name",
            "total",
            "created_by_name",
          ],
          key: "invoice_id",
          apply: (query) => byUser(applyDateFilter(query, filters), filters),
          context: "OperationsLog sales",
        })
      : empty,
    want("purchase", "cancellation")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "purchase_invoice_register",
          columns: [
            "invoice_id",
            "invoice_number",
            "created_at",
            "status",
            "supplier_name",
            "total",
            "created_by_name",
          ],
          key: "invoice_id",
          apply: (query) => byUser(applyDateFilter(query, filters), filters),
          context: "OperationsLog purchases",
        })
      : empty,
    want("sale_return")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "sales_return_register",
          columns: [
            "return_item_id",
            "return_id",
            "return_number",
            "created_at",
            "customer_name",
            "return_total",
            "created_by_name",
          ],
          key: "return_item_id",
          apply: (query) => byUser(applyDateFilter(query, filters), filters),
          context: "OperationsLog sales returns",
        })
      : empty,
    want("purchase_return")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "purchase_return_register",
          columns: [
            "return_item_id",
            "return_id",
            "return_number",
            "created_at",
            "supplier_name",
            "return_total",
            "created_by_name",
          ],
          key: "return_item_id",
          apply: (query) => byUser(applyDateFilter(query, filters), filters),
          context: "OperationsLog purchase returns",
        })
      : empty,
    want("receipt")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "customer_receipt_register",
          columns: [
            "payment_id",
            "receipt_number",
            "created_at",
            "transaction_type",
            "customer_name",
            "amount",
            "created_by_name",
          ],
          key: "payment_id",
          apply: dateOnly,
          context: "OperationsLog receipts",
        })
      : empty,
    want("supplier_payment")
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "supplier_payment_register",
          columns: [
            "payment_id",
            "voucher_number",
            "created_at",
            "supplier_name",
            "amount",
            "created_by_name",
          ],
          key: "payment_id",
          apply: dateOnly,
          context: "OperationsLog supplier payments",
        })
      : empty,
  ]);

  const rows: OperationRow[] = [];
  for (const row of sales)
    rows.push({
      id: `sale:${row.invoice_id}`,
      occurred_at: row.created_at,
      operation_type: invoiceOperationType("sale", row.status),
      document_number: row.invoice_number,
      party_name: row.customer_name ?? row.walk_in_name ?? null,
      amount: toNumber(row.total),
      user_name: row.created_by_name ?? null,
      status: row.status,
      route_id: row.invoice_id,
    });
  for (const row of purchases)
    rows.push({
      id: `purchase:${row.invoice_id}`,
      occurred_at: row.created_at,
      operation_type: invoiceOperationType("purchase", row.status),
      document_number: row.invoice_number,
      party_name: row.supplier_name ?? null,
      amount: toNumber(row.total),
      user_name: row.created_by_name ?? null,
      status: row.status,
      route_id: row.invoice_id,
    });
  for (const [list, type] of [
    [saleReturns, "sale_return"],
    [purchaseReturns, "purchase_return"],
  ] as const)
    for (const row of uniqueReturns(list as Array<Record<string, any> & { return_id: string }>))
      rows.push({
        id: `${type}:${row.return_id}`,
        occurred_at: row.created_at,
        operation_type: type,
        document_number: row.return_number,
        party_name: row.customer_name ?? row.supplier_name ?? null,
        amount: toNumber(row.return_total),
        user_name: row.created_by_name ?? null,
        status: null,
        route_id: row.return_id,
      });
  for (const row of receipts)
    rows.push({
      id: `receipt:${row.payment_id}`,
      occurred_at: row.created_at,
      operation_type: "receipt",
      document_number: row.receipt_number,
      party_name: row.customer_name ?? null,
      amount: (row.transaction_type === "refund" ? -1 : 1) * toNumber(row.amount),
      user_name: row.created_by_name ?? null,
      status: null,
      route_id: row.payment_id,
    });
  for (const row of payments)
    rows.push({
      id: `supplier_payment:${row.payment_id}`,
      occurred_at: row.created_at,
      operation_type: "supplier_payment",
      document_number: row.voucher_number,
      party_name: row.supplier_name ?? null,
      amount: toNumber(row.amount),
      user_name: row.created_by_name ?? null,
      status: null,
      route_id: row.payment_id,
    });

  const term = searchTerm(filters.search);
  const filtered = rows.filter(
    (row) =>
      (!wanted || wanted.has(row.operation_type)) &&
      matches(term, row.document_number, row.party_name, row.user_name),
  );
  const summary = summarizeOperations(filtered);
  return {
    rows: sortReportRows(filtered, sort.field ?? "occurred_at", sort.order ?? "desc"),
    metrics: {
      operationCount: filtered.length,
      totalAmount: summary.amount,
      salesCount: summary.counts.sale ?? 0,
      receiptCount: summary.counts.receipt ?? 0,
      cancellationCount: summary.counts.cancellation ?? 0,
    } as Record<string, number | null>,
    meta: { startDate: filters.startDate, endDate: filters.endDate },
  };
}

/**
 * حالة الترحيل المحاسبي لفواتير البيع والشراء: الحالة وسلامة القيد تُحسبان هنا من
 * مدين القيد ودائنه الخام. ربط فاتورة البيع بقيدها (ومنه مستندات الطحن) من
 * `invoice_ledger_status`، وأرقام القيد من `journal_entries`.
 */
export async function computePostingStatus(supabase: any, filters: AnyFilters, sort: Sort = {}) {
  const includeSales = filters.documentType !== "purchase";
  const includePurchases = filters.documentType !== "sale";
  const term = searchTerm(filters.search);
  const scope = (query: any) => {
    query = applyDateFilter(query, filters);
    query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
    return filters.status || filters.statuses?.length ? applyStatusFilter(query, filters) : query;
  };

  const [sales, purchases] = await Promise.all([
    includeSales
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "sales_invoice_register",
          columns: [
            "invoice_id",
            "invoice_number",
            "created_at",
            "status",
            "customer_name",
            "walk_in_name",
            "total",
          ],
          key: "invoice_id",
          apply: (query) =>
            applyOneOrMany(scope(query), "customer_id", filters.customerIds, filters.customerId),
          context: "PostingStatus sales",
        })
      : Promise.resolve([] as Record<string, any>[]),
    includePurchases
      ? fetchRowsKeyset<Record<string, any>>(supabase, {
          source: "purchase_invoice_register",
          columns: [
            "invoice_id",
            "invoice_number",
            "created_at",
            "status",
            "supplier_name",
            "total",
            "journal_entry_id",
            "journal_entry_number",
            "journal_total_debit",
            "journal_total_credit",
          ],
          key: "invoice_id",
          apply: (query) =>
            applyOneOrMany(scope(query), "supplier_id", filters.supplierIds, filters.supplierId),
          context: "PostingStatus purchases",
        })
      : Promise.resolve([] as Record<string, any>[]),
  ]);

  const links = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "invoice_ledger_status",
    columns: ["invoice_id", "journal_entry_id", "entry_number", "integrity"],
    idColumn: "invoice_id",
    ids: sales.map((row) => row.invoice_id),
    context: "PostingStatus links",
  });
  const linkOf = new Map(links.map((row) => [row.invoice_id, row]));
  const entries = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "journal_entries",
    columns: ["id", "entry_number", "total_debit", "total_credit"],
    idColumn: "id",
    ids: links.map((row) => row.journal_entry_id),
    context: "PostingStatus entries",
  });
  const entryById = new Map(entries.map((row) => [row.id, row]));

  const rows: Record<string, any>[] = [];
  const push = (
    kind: "sale" | "purchase",
    row: Record<string, any>,
    party: string | null,
    entry: Record<string, any> | null,
  ) => {
    const state = postingState(row, entry);
    if (filters.postingState && filters.postingState !== state) return;
    if (filters.problemsOnly && (state === "posted" || state === "never_posts")) return;
    if (!matches(term, row.invoice_number, party, entry?.entry_number)) return;
    const debit = entry && !entry.amountsHidden ? toNumber(entry.total_debit) : null;
    const credit = entry && !entry.amountsHidden ? toNumber(entry.total_credit) : null;
    rows.push({
      id: `${kind}:${row.invoice_id}`,
      document_type: kind,
      // رابط الصف يفتح فاتورة البيع من `invoice_id`؛ فاتورة الشراء لها مفتاحها حتى لا تُفتح كبيع.
      invoice_id: kind === "sale" ? row.invoice_id : null,
      purchase_invoice_id: kind === "purchase" ? row.invoice_id : null,
      invoice_number: row.invoice_number,
      created_at: row.created_at,
      party_name: party,
      status: row.status,
      total: toNumber(row.total),
      posting_state: state,
      entry_number: entry?.entry_number ?? null,
      total_debit: debit,
      total_credit: credit,
      entry_difference:
        debit === null || credit === null ? null : Math.round((debit - credit) * 100) / 100,
    });
  };
  for (const row of sales) {
    const link = linkOf.get(row.invoice_id);
    let entry: Record<string, any> | null = null;
    if (link?.journal_entry_id) {
      // إن لم تسمح الصلاحيات بقراءة القيد نفسه يبقى الربط والسلامة من العرض.
      entry = entryById.get(link.journal_entry_id) ?? {
        entry_number: link.entry_number,
        total_debit: link.integrity === "UNBALANCED" ? null : 0,
        total_credit: link.integrity === "UNBALANCED" ? 1 : 0,
        amountsHidden: true,
      };
    }
    push("sale", row, row.customer_name ?? row.walk_in_name ?? null, entry);
  }
  for (const row of purchases)
    push(
      "purchase",
      row,
      row.supplier_name ?? null,
      row.journal_entry_id
        ? {
            entry_number: row.journal_entry_number,
            total_debit: row.journal_total_debit,
            total_credit: row.journal_total_credit,
          }
        : null,
    );

  const count = (state: string) => rows.filter((row) => row.posting_state === state).length;
  return {
    rows: sortReportRows(rows, sort.field ?? "created_at", sort.order ?? "desc"),
    metrics: {
      postedCount: count("posted"),
      notPostedCount: count("not_posted"),
      unbalancedCount: count("unbalanced"),
      neverPostsCount: count("never_posts"),
    } as Record<string, number | null>,
  };
}

/** الخصومات الممنوحة على فواتير البيع المؤكدة والمكتملة (خصم رأس الفاتورة). */
export async function computeDiscountsReport(supabase: any, filters: AnyFilters, sort: Sort = {}) {
  const headers = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "sales_invoice_register",
    columns: [
      "invoice_id",
      "invoice_number",
      "created_at",
      "status",
      "customer_id",
      "customer_name",
      "walk_in_name",
      "created_by",
      "created_by_name",
      "subtotal",
      "discount",
      "total",
      "warehouse_id",
    ],
    key: "invoice_id",
    apply: (query) => {
      query = applyDateFilter(query, filters);
      query = applyOneOrMany(query, "customer_id", filters.customerIds, filters.customerId);
      query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
      query = byUser(query, filters);
      return applyStatusFilter(query, filters).gt("discount", 0);
    },
    context: "Discounts",
  });
  const term = searchTerm(filters.search);
  const minPercent = filters.minDiscountPercent ?? 0;
  const rows: Record<string, any>[] = [];
  let discount = 0;
  let subtotal = 0;
  for (const row of headers) {
    const percent = discountPercent(row.discount, row.subtotal);
    if (minPercent && (percent ?? 0) < minPercent) continue;
    const party = row.customer_name ?? row.walk_in_name ?? null;
    if (!matches(term, row.invoice_number, party, row.created_by_name)) continue;
    discount += toNumber(row.discount);
    subtotal += toNumber(row.subtotal);
    rows.push({
      id: row.invoice_id,
      invoice_id: row.invoice_id,
      invoice_number: row.invoice_number,
      created_at: row.created_at,
      customer_name: party,
      user_name: row.created_by_name ?? null,
      subtotal: toNumber(row.subtotal),
      discount: toNumber(row.discount),
      discount_percent: percent,
      total: toNumber(row.total),
    });
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "discount", sort.order ?? "desc"),
    metrics: {
      discountedInvoices: rows.length,
      totalDiscount: Math.round(discount * 100) / 100,
      averageDiscountPercent: discountPercent(discount, subtotal),
    } as Record<string, number | null>,
  };
}
