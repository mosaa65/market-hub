import type { DataTableSort } from "@/components/ui/data-table";
import type { FilterValues } from "@/components/ui/table-toolbar";
import {
  resolveInvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import { isSplitPaymentValue, paymentMethodLabel } from "@/lib/payments/payment-methods";

export type SalesStatusTab =
  "all" | "cash" | "paid" | "partial" | "unpaid" | "partial_return" | "returned" | "cancelled";

export type SalesDisplayStatus = "draft" | "cancelled" | "returned" | "paid" | "partial" | "unpaid";

export type SalesStatusFilter = SalesDisplayStatus | "partial_return";

export interface SalesSummaryRow {
  id: string;
  status: string | null;
  payment_status?: string | null;
  total: number | string | null;
  paid: number | string | null;
  customer_id: string | null;
  sales_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
}

export interface SalesFilterableInvoice {
  id: string;
  invoice_number: string;
  status: string;
  payment_status?: string | null;
  total: number | string;
  paid: number | string;
  payment_method: string;
  note: string | null;
  created_at: string;
  customer_id: string | null;
  warehouse_id: string | null;
  sales_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
  customers?: {
    id?: string;
    name: string;
    phone?: string | null;
    is_system?: boolean | null;
  } | null;
}

export interface SalesMetricsSummary {
  totalRevenue: number;
  totalPaid: number;
  totalPending: number;
  totalReturns: number;
  totalCount: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  cancelledCount: number;
  partialReturnCount: number;
  returnedCount: number;
  draftCount: number;
  cashCount: number;
  avgTicket: number;
}

export interface SalesSummaryPartitions {
  metrics: SalesMetricsSummary;
  partialIds: string[];
  paidIds: string[];
  unpaidIds: string[];
  partialReturnIds: string[];
  returnedIds: string[];
}

const VALID_DISPLAY_STATUSES = new Set<string>([
  "draft",
  "cancelled",
  "returned",
  "partial_return",
  "paid",
  "partial",
  "unpaid",
]);

export function isSalesDisplayStatus(value: string): value is SalesStatusFilter {
  return VALID_DISPLAY_STATUSES.has(value);
}

/**
 * Resolves the effective display/filter status for a sales invoice.
 * Delegates to the unified `resolveInvoiceStatusBreakdown` so payment status
 * and return status never contradict each other.
 */
export function resolveSalesDisplayStatus(inv: {
  status?: string | null;
  payment_status?: string | null;
  total?: number | string | null;
  paid?: number | string | null;
  sales_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
}): SalesDisplayStatus {
  const breakdown = resolveInvoiceStatusBreakdown({
    status: inv.status,
    payment_status: inv.payment_status,
    total: inv.total,
    paid: inv.paid,
    returns: inv.sales_returns,
  });
  return breakdown.legacyDisplayStatus;
}

export function resolveSalesStatusBreakdown(inv: {
  status?: string | null;
  payment_status?: string | null;
  total?: number | string | null;
  paid?: number | string | null;
  sales_returns?: readonly LinkedReturnSummaryRow[] | LinkedReturnSummaryRow | null;
}) {
  return resolveInvoiceStatusBreakdown({
    status: inv.status,
    payment_status: inv.payment_status,
    total: inv.total,
    paid: inv.paid,
    returns: inv.sales_returns,
  });
}

export function isCashPartyInvoice(
  inv: { customer_id?: string | null; customers?: { is_system?: boolean | null } | null },
  cashCustomerIds?: ReadonlySet<string>,
): boolean {
  if (inv.customers) {
    return Boolean(inv.customers.is_system);
  }
  if (!inv.customer_id) return true;
  return Boolean(cashCustomerIds?.has(inv.customer_id));
}

export function parseLocalDateStart(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
}

export function parseLocalDateEnd(ymd: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999);
}

const ARABIC_INDIC_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

export function normalizeDigitsForSearch(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
}

/**
 * Strips PostgREST `.or()` structural characters (`,`, `(`, `)`) and SQL wildcard
 * noise so user input can never break or inject filter clauses.
 */
export function sanitizePostgrestSearch(raw: string): string {
  return normalizeDigitsForSearch(raw)
    .replace(/[,()*%]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function getEffectiveSalesStatus(
  statusTab: SalesStatusTab,
  toolbarStatus?: unknown,
): SalesStatusFilter | undefined {
  if (typeof toolbarStatus === "string" && isSalesDisplayStatus(toolbarStatus)) {
    return toolbarStatus;
  }
  if (
    statusTab === "paid" ||
    statusTab === "partial" ||
    statusTab === "unpaid" ||
    statusTab === "partial_return" ||
    statusTab === "returned" ||
    statusTab === "cancelled"
  ) {
    return statusTab;
  }
  return undefined;
}

export function nextFiltersOnStatusTabChange(prevFilters: FilterValues): FilterValues {
  if (!prevFilters.status) return prevFilters;
  const next = { ...prevFilters };
  delete next.status;
  return next;
}

export function nextStatusTabOnFiltersChange(
  prevTab: SalesStatusTab,
  nextFilters: FilterValues,
): SalesStatusTab {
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
  if (nextStatus === "draft") {
    return "all";
  }
  if (prevTab !== "all" && prevTab !== "cash") {
    return "all";
  }
  return prevTab;
}

export function countActiveToolbarFilters(values: FilterValues): number {
  let count = 0;
  for (const val of Object.values(values)) {
    if (val == null) continue;
    if (typeof val === "string") {
      if (val !== "") count++;
    } else if (val.from || val.to) {
      count++;
    }
  }
  return count;
}

export function computeSalesSummaryAndPartitions(
  rows: readonly SalesSummaryRow[],
  cashCustomerIds?: ReadonlySet<string>,
): SalesSummaryPartitions {
  let totalRevenue = 0;
  let totalPaid = 0;
  let totalPending = 0;
  let totalReturns = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let cancelledCount = 0;
  let partialReturnCount = 0;
  let returnedCount = 0;
  let draftCount = 0;
  let cashCount = 0;
  let activeCount = 0;

  const partialIds: string[] = [];
  const paidIds: string[] = [];
  const unpaidIds: string[] = [];
  const partialReturnIds: string[] = [];
  const returnedIds: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const tot = Number(r.total) || 0;
    const pd = Number(r.paid) || 0;
    const breakdown = resolveInvoiceStatusBreakdown({
      status: r.status,
      payment_status: r.payment_status,
      total: r.total,
      paid: r.paid,
      returns: r.sales_returns,
    });
    const { documentStatus, paymentStatus } = breakdown;

    if (documentStatus !== "cancelled" && documentStatus !== "draft") {
      totalRevenue += tot;
      totalPaid += pd;
      totalReturns += breakdown.returnsTotal;
      if (documentStatus !== "fully_returned") {
        totalPending += breakdown.financials.remainingDue;
      }
      activeCount++;
    }

    if (documentStatus === "partial_return") {
      partialReturnCount++;
      partialReturnIds.push(r.id);
    } else if (documentStatus === "fully_returned") {
      returnedCount++;
      returnedIds.push(r.id);
    }

    if (paymentStatus === "paid") {
      paidCount++;
      paidIds.push(r.id);
    } else if (paymentStatus === "partial") {
      partialCount++;
      partialIds.push(r.id);
    } else if (paymentStatus === "unpaid") {
      unpaidCount++;
      unpaidIds.push(r.id);
    } else if (documentStatus === "cancelled") {
      cancelledCount++;
    } else if (documentStatus === "draft") {
      draftCount++;
    }

    if (!r.customer_id || cashCustomerIds?.has(r.customer_id)) {
      cashCount++;
    }
  }

  return {
    metrics: {
      totalRevenue,
      totalPaid,
      totalPending,
      totalReturns,
      totalCount: rows.length,
      paidCount,
      partialCount,
      unpaidCount,
      cancelledCount,
      partialReturnCount,
      returnedCount,
      draftCount,
      cashCount,
      avgTicket: activeCount > 0 ? totalRevenue / activeCount : 0,
    },
    partialIds,
    paidIds,
    unpaidIds,
    partialReturnIds,
    returnedIds,
  };
}

export interface FilterAndSortSalesOptions {
  statusTab: SalesStatusTab;
  filters: FilterValues;
  search: string;
  sortKey: string;
  sort: DataTableSort | null;
  customerId?: string;
  lang?: "ar" | "en";
  cashCustomerIds?: ReadonlySet<string>;
  walkInFallbackLabel?: string;
}

/**
 * Single-pass filtering + precomputed-key sorting (`Schwartzian transform`)
 * so `new Date()`, `paymentMethodLabel()`, and party names are never recomputed
 * inside O(N log N) comparator calls.
 */
export function filterAndSortSalesInvoices<T extends SalesFilterableInvoice>(
  rows: readonly T[],
  options: FilterAndSortSalesOptions,
): T[] {
  const {
    statusTab,
    filters,
    search,
    sortKey,
    sort,
    customerId,
    lang = "ar",
    cashCustomerIds,
    walkInFallbackLabel = lang === "ar" ? "عميل نقدي" : "Walk-in",
  } = options;

  const effectiveStatus = getEffectiveSalesStatus(statusTab, filters.status);
  const requireCashParty = statusTab === "cash";
  const activePm = typeof filters.payment_method === "string" ? filters.payment_method : "";
  const activeWh = typeof filters.warehouse_id === "string" ? filters.warehouse_id : "";

  const dateRange =
    filters.created_at && typeof filters.created_at === "object" ? filters.created_at : null;
  const fromMs = dateRange?.from ? (parseLocalDateStart(dateRange.from)?.getTime() ?? null) : null;
  const toMs = dateRange?.to ? (parseLocalDateEnd(dateRange.to)?.getTime() ?? null) : null;

  const q = normalizeDigitsForSearch(search).toLowerCase().trim();

  interface PreparedItem {
    row: T;
    timeMs: number;
    total: number;
    paid: number;
    remaining: number;
    isCash: boolean;
    partyName: string;
    displayStatus: SalesDisplayStatus;
    documentStatus: string;
    paymentStatus: string;
    pmText: string;
  }

  const prepared: PreparedItem[] = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];

    if (customerId && r.customer_id !== customerId) continue;

    const isCash = isCashPartyInvoice(r, cashCustomerIds);
    if (requireCashParty && !isCash) continue;

    const breakdown = resolveInvoiceStatusBreakdown({
      status: r.status,
      payment_status: r.payment_status,
      total: r.total,
      paid: r.paid,
      returns: r.sales_returns,
    });
    const displayStatus = breakdown.legacyDisplayStatus;

    if (effectiveStatus) {
      if (effectiveStatus === "partial_return") {
        if (breakdown.documentStatus !== "partial_return") continue;
      } else if (effectiveStatus === "returned") {
        if (breakdown.documentStatus !== "fully_returned") continue;
      } else if (displayStatus !== effectiveStatus) {
        continue;
      }
    }

    if (activeWh && r.warehouse_id !== activeWh) continue;

    if (activePm) {
      const split = isSplitPaymentValue(r.payment_method, r.note);
      if (activePm === "split") {
        if (!split) continue;
      } else if (split || r.payment_method !== activePm) {
        continue;
      }
    }

    const timeMs = Date.parse(r.created_at) || 0;
    if (fromMs !== null && timeMs < fromMs) continue;
    if (toMs !== null && timeMs > toMs) continue;

    const partyName = r.customers?.name ?? walkInFallbackLabel;

    if (q) {
      const invNum = r.invoice_number.toLowerCase();
      const custName = partyName.toLowerCase();
      const custPhone = normalizeDigitsForSearch(r.customers?.phone ?? "").toLowerCase();
      const note = (r.note ?? "").toLowerCase();
      if (
        !invNum.includes(q) &&
        !custName.includes(q) &&
        !custPhone.includes(q) &&
        !note.includes(q)
      ) {
        continue;
      }
    }

    const total = Number(r.total) || 0;
    const paid = Number(r.paid) || 0;
    prepared.push({
      row: r,
      timeMs,
      total,
      paid,
      remaining: breakdown.financials.remainingDue,
      isCash,
      partyName,
      displayStatus,
      documentStatus: breakdown.documentStatus,
      paymentStatus: breakdown.paymentStatus,
      pmText:
        sort?.key === "payment_method"
          ? paymentMethodLabel(
              isSplitPaymentValue(r.payment_method, r.note) ? "split" : r.payment_method,
              lang,
            )
          : "",
    });
  }

  if (prepared.length <= 1) {
    return prepared.map((p) => p.row);
  }

  if (sort) {
    const dir = sort.direction === "asc" ? 1 : -1;
    prepared.sort((a, b) => {
      switch (sort.key) {
        case "invoice_number":
          return a.row.invoice_number.localeCompare(b.row.invoice_number) * dir;
        case "customer":
          return a.partyName.localeCompare(b.partyName, "ar") * dir;
        case "payment_method":
          return a.pmText.localeCompare(b.pmText, "ar") * dir;
        case "document_status":
          return a.documentStatus.localeCompare(b.documentStatus) * dir;
        case "payment_status":
          return a.paymentStatus.localeCompare(b.paymentStatus) * dir;
        case "status":
          return a.displayStatus.localeCompare(b.displayStatus) * dir;
        case "created_at":
          return (a.timeMs - b.timeMs) * dir;
        case "total":
          return (a.total - b.total) * dir;
        case "paid":
          return (a.paid - b.paid) * dir;
        default:
          return 0;
      }
    });
  } else {
    switch (sortKey) {
      case "cash_first":
        prepared.sort((a, b) => Number(b.isCash) - Number(a.isCash) || b.timeMs - a.timeMs);
        break;
      case "date_desc":
        prepared.sort((a, b) => b.timeMs - a.timeMs);
        break;
      case "date_asc":
        prepared.sort((a, b) => a.timeMs - b.timeMs);
        break;
      case "total_desc":
        prepared.sort((a, b) => b.total - a.total || b.timeMs - a.timeMs);
        break;
      case "total_asc":
        prepared.sort((a, b) => a.total - b.total || b.timeMs - a.timeMs);
        break;
      case "remaining_desc":
        prepared.sort((a, b) => b.remaining - a.remaining || b.timeMs - a.timeMs);
        break;
      case "number_asc":
        prepared.sort((a, b) => a.row.invoice_number.localeCompare(b.row.invoice_number));
        break;
      default:
        break;
    }
  }

  return prepared.map((p) => p.row);
}
