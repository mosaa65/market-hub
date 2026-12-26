import type { DataTableSort } from "@/components/ui/data-table";
import type { FilterValues } from "@/components/ui/table-toolbar";
import {
  resolveInvoiceStatusBreakdown,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import {
  normalizeDigitsForSearch,
  parseLocalDateEnd,
  parseLocalDateStart,
} from "@/lib/sales/sales-filters";

export type PurchaseStatusTab =
  "all" | "paid" | "partial" | "unpaid" | "partial_return" | "returned" | "cancelled";

export type PurchaseStatusFilter =
  "paid" | "partial" | "unpaid" | "partial_return" | "returned" | "cancelled" | "draft";

export interface PurchaseFilterableInvoice {
  id: string;
  invoice_number: string;
  status: string;
  total: number | string;
  paid: number | string;
  payment_method: string;
  created_at: string;
  note?: string | null;
  supplier_id?: string | null;
  /** اسم المورد العابر المكتوب على فاتورة الشراء النقدي. */
  walk_in_name?: string | null;
  purchase_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  suppliers?: { name: string; phone?: string | null } | null;
}

export interface PurchaseMetricsSummary {
  totalCount: number;
  totalValue: number;
  totalPaid: number;
  totalPending: number;
  totalReturns: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  partialReturnCount: number;
  returnedCount: number;
  cancelledCount: number;
  draftCount: number;
  avgTicket: number;
}

export function resolvePurchaseStatusBreakdown(inv: {
  status?: string | null;
  total?: number | string | null;
  paid?: number | string | null;
  purchase_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
}): InvoiceStatusBreakdown {
  return resolveInvoiceStatusBreakdown({
    status: inv.status,
    total: inv.total,
    paid: inv.paid,
    returns: inv.purchase_returns,
  });
}

const VALID_PURCHASE_STATUS_FILTERS = new Set<string>([
  "paid",
  "partial",
  "unpaid",
  "partial_return",
  "returned",
  "cancelled",
  "draft",
]);

export function getEffectivePurchaseStatus(
  statusTab: PurchaseStatusTab,
  toolbarStatus?: unknown,
): PurchaseStatusFilter | undefined {
  if (typeof toolbarStatus === "string" && VALID_PURCHASE_STATUS_FILTERS.has(toolbarStatus)) {
    return toolbarStatus as PurchaseStatusFilter;
  }
  if (statusTab !== "all") {
    return statusTab;
  }
  return undefined;
}

export function nextPurchaseFiltersOnTabChange(prevFilters: FilterValues): FilterValues {
  if (!prevFilters.status) return prevFilters;
  const next = { ...prevFilters };
  delete next.status;
  return next;
}

export function nextPurchaseTabOnFiltersChange(
  prevTab: PurchaseStatusTab,
  nextFilters: FilterValues,
): PurchaseStatusTab {
  const nextStatus = typeof nextFilters.status === "string" ? nextFilters.status : "";
  if (
    nextStatus === "paid" ||
    nextStatus === "partial" ||
    nextStatus === "unpaid" ||
    nextStatus === "partial_return" ||
    nextStatus === "returned" ||
    nextStatus === "cancelled"
  ) {
    return nextStatus;
  }
  if (nextStatus === "draft") return "all";
  if (prevTab !== "all") return "all";
  return prevTab;
}

export function computePurchaseSummary(
  rows: readonly PurchaseFilterableInvoice[],
): PurchaseMetricsSummary {
  let totalValue = 0;
  let totalPaid = 0;
  let totalPending = 0;
  let totalReturns = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let partialReturnCount = 0;
  let returnedCount = 0;
  let cancelledCount = 0;
  let draftCount = 0;
  let activeCount = 0;

  for (const r of rows) {
    const breakdown = resolvePurchaseStatusBreakdown(r);
    const { documentStatus, paymentStatus } = breakdown;
    const tot = Number(r.total) || 0;
    const pd = Number(r.paid) || 0;

    if (documentStatus !== "cancelled" && documentStatus !== "draft") {
      totalValue += tot;
      totalPaid += pd;
      totalReturns += breakdown.returnsTotal;
      if (documentStatus !== "fully_returned") {
        totalPending += breakdown.financials.remainingDue;
      }
      activeCount++;
    }

    if (documentStatus === "partial_return") partialReturnCount++;
    else if (documentStatus === "fully_returned") returnedCount++;

    if (paymentStatus === "paid") paidCount++;
    else if (paymentStatus === "partial") partialCount++;
    else if (paymentStatus === "unpaid") unpaidCount++;
    else if (documentStatus === "cancelled") cancelledCount++;
    else if (documentStatus === "draft") draftCount++;
  }

  return {
    totalCount: rows.length,
    totalValue,
    totalPaid,
    totalPending,
    totalReturns,
    paidCount,
    partialCount,
    unpaidCount,
    partialReturnCount,
    returnedCount,
    cancelledCount,
    draftCount,
    avgTicket: activeCount > 0 ? totalValue / activeCount : 0,
  };
}

export interface PreparedPurchaseInvoice<T extends PurchaseFilterableInvoice> {
  row: T;
  breakdown: InvoiceStatusBreakdown;
  timeMs: number;
  total: number;
  paid: number;
  supplierName: string;
  /** Lower-cased, digit-normalized searchable text. */
  searchNumber: string;
  searchSupplier: string;
  searchPhone: string;
  searchNote: string;
}

/**
 * Resolves every derived value of a purchase invoice exactly once.
 *
 * Mirrors `prepareSalesInvoices`: the screen used to call
 * `resolvePurchaseStatusBreakdown` in each column's `sortValue`, then again in
 * each cell, then a third time in `computePurchaseSummary` — thousands of
 * redundant breakdowns per render on a 200-row list.
 */
export function preparePurchaseInvoices<T extends PurchaseFilterableInvoice>(
  rows: readonly T[],
): PreparedPurchaseInvoice<T>[] {
  const prepared: PreparedPurchaseInvoice<T>[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    prepared[i] = {
      row: r,
      breakdown: resolvePurchaseStatusBreakdown(r),
      timeMs: Date.parse(r.created_at) || 0,
      total: Number(r.total) || 0,
      paid: Number(r.paid) || 0,
      supplierName: r.suppliers?.name ?? "—",
      searchNumber: (r.invoice_number ?? "").toLowerCase(),
      searchSupplier: `${r.walk_in_name?.trim() ?? ""} ${r.suppliers?.name ?? ""}`
        .trim()
        .toLowerCase(),
      searchPhone: normalizeDigitsForSearch(r.suppliers?.phone ?? "").toLowerCase(),
      searchNote: (r.note ?? "").toLowerCase(),
    };
  }
  return prepared;
}

export function filterAndSortPurchaseInvoices<T extends PurchaseFilterableInvoice>(
  rows: readonly T[] | readonly PreparedPurchaseInvoice<T>[],
  options: {
    statusTab: PurchaseStatusTab;
    filters: FilterValues;
    search: string;
    sortKey: string;
    sort: DataTableSort | null;
  },
): T[] {
  const { statusTab, filters, search, sortKey, sort } = options;
  const effectiveStatus = getEffectivePurchaseStatus(statusTab, filters.status);
  const activePm = typeof filters.payment_method === "string" ? filters.payment_method : "";
  const activeSupplier = typeof filters.supplier_id === "string" ? filters.supplier_id : "";

  const dateRange =
    filters.created_at && typeof filters.created_at === "object" ? filters.created_at : null;
  const fromMs = dateRange?.from ? (parseLocalDateStart(dateRange.from)?.getTime() ?? null) : null;
  const toMs = dateRange?.to ? (parseLocalDateEnd(dateRange.to)?.getTime() ?? null) : null;
  const q = normalizeDigitsForSearch(search).toLowerCase().trim();

  const source: readonly PreparedPurchaseInvoice<T>[] =
    rows.length === 0
      ? []
      : "breakdown" in (rows[0] as object)
        ? (rows as readonly PreparedPurchaseInvoice<T>[])
        : preparePurchaseInvoices(rows as readonly T[]);

  const matched: PreparedPurchaseInvoice<T>[] = [];

  for (let i = 0; i < source.length; i++) {
    const p = source[i];
    const breakdown = p.breakdown;

    if (effectiveStatus) {
      if (effectiveStatus === "partial_return") {
        if (breakdown.documentStatus !== "partial_return") continue;
      } else if (effectiveStatus === "returned") {
        if (breakdown.documentStatus !== "fully_returned") continue;
      } else if (breakdown.legacyDisplayStatus !== effectiveStatus) {
        continue;
      }
    }

    if (activePm && p.row.payment_method !== activePm) continue;
    if (activeSupplier && p.row.supplier_id !== activeSupplier) continue;
    if (fromMs !== null && p.timeMs < fromMs) continue;
    if (toMs !== null && p.timeMs > toMs) continue;

    if (q) {
      if (
        !p.searchNumber.includes(q) &&
        !p.searchSupplier.includes(q) &&
        !p.searchPhone.includes(q) &&
        !p.searchNote.includes(q)
      ) {
        continue;
      }
    }

    matched.push(p);
  }

  matched.sort((a, b) => {
    if (sort) {
      const dir = sort.direction === "asc" ? 1 : -1;
      switch (sort.key) {
        case "invoice_number":
          return a.row.invoice_number.localeCompare(b.row.invoice_number) * dir;
        case "supplier":
          return a.supplierName.localeCompare(b.supplierName, "ar") * dir;
        case "payment_method":
          return (a.row.payment_method ?? "").localeCompare(b.row.payment_method ?? "") * dir;
        case "document_status":
          return a.breakdown.documentStatus.localeCompare(b.breakdown.documentStatus) * dir;
        case "payment_status":
        case "status":
          return a.breakdown.paymentStatus.localeCompare(b.breakdown.paymentStatus) * dir;
        case "total":
          return (a.total - b.total) * dir;
        case "paid":
          return (a.paid - b.paid) * dir;
        case "created_at":
        default:
          return (a.timeMs - b.timeMs) * dir;
      }
    }

    switch (sortKey) {
      case "date_asc":
        return a.timeMs - b.timeMs;
      case "total_desc":
        return b.total - a.total || b.timeMs - a.timeMs;
      case "total_asc":
        return a.total - b.total || b.timeMs - a.timeMs;
      case "date_desc":
      default:
        return b.timeMs - a.timeMs;
    }
  });

  return matched.map((p) => p.row);
}
