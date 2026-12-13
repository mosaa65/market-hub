import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveInvoiceStatusBreakdown,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import type { RecordsViewMode } from "@/components/ui/records-view";
import type { FilterValues } from "@/components/ui/table-toolbar";
import { normalizeDigitsForSearch } from "@/lib/sales/sales-filters";

export interface LinkedInvoiceSnapshot {
  id: string;
  invoice_number: string;
  status: string;
  payment_status?: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  paid: number;
  payment_method: string;
  note?: string | null;
  created_at: string;
  warehouse_id?: string | null;
  cashbox_id?: string | null;
  bank_account_id?: string | null;
  revision_count?: number | null;
  last_edited_at?: string | null;
  last_edit_reason?: string | null;
}

export function normalizeLinkedInvoice<T>(raw: T | T[] | null | undefined): T | null {
  if (!raw) return null;
  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
}

export function resolveReturnLinkedBreakdown(params: {
  invoice: LinkedInvoiceSnapshot | null;
  returns: readonly LinkedReturnSummaryRow[];
}): InvoiceStatusBreakdown | null {
  const { invoice, returns } = params;
  if (!invoice) return null;
  return resolveInvoiceStatusBreakdown({
    status: invoice.status,
    payment_status: invoice.payment_status,
    total: invoice.total,
    paid: invoice.paid,
    returns,
  });
}

export interface UseReturnRegisterHighlightOptions<
  T extends { id: string; invoice_id?: string | null },
> {
  rows: readonly T[];
  allRows: readonly T[];
  searchReturnId?: string;
  searchInvoiceId?: string;
  searchHighlightId?: string;
  viewMode: RecordsViewMode;
  isLoading: boolean;
  onResetFilters?: () => void;
  onClearUrlParams?: () => void;
}

/**
 * Manages deep-link scroll + `.vortex-record-highlight` glow when navigating from an
 * invoice details sheet to the Returns Register (`?invoiceId=...&returnId=...`).
 */
export function useReturnRegisterHighlight<T extends { id: string; invoice_id?: string | null }>({
  rows,
  allRows,
  searchReturnId,
  searchInvoiceId,
  searchHighlightId,
  viewMode,
  isLoading,
  onResetFilters,
  onClearUrlParams,
}: UseReturnRegisterHighlightOptions<T>) {
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(() => new Set());
  const handledKeyRef = useRef<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const requestedKey = useMemo(() => {
    if (!searchReturnId && !searchInvoiceId && !searchHighlightId) return null;
    return `${searchReturnId ?? ""}|${searchInvoiceId ?? ""}|${searchHighlightId ?? ""}`;
  }, [searchReturnId, searchInvoiceId, searchHighlightId]);

  // Reset toolbar filters whenever a new deep link arrives so target records stay visible.
  const resetKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedKey || resetKeyRef.current === requestedKey) return;
    resetKeyRef.current = requestedKey;
    onResetFilters?.();
  }, [requestedKey, onResetFilters]);

  const triggerHighlight = useCallback((ids: string | readonly string[]) => {
    const idList = Array.isArray(ids) ? ids : [ids];
    const targetIds = new Set(idList.filter(Boolean));
    if (targetIds.size === 0) return;

    setHighlightedIds(targetIds);
    const firstId = Array.from(targetIds)[0];
    const scrollAttempt = () => {
      const el = document.querySelector(`[data-return-id="${firstId}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };

    requestAnimationFrame(() => {
      scrollAttempt();
      setTimeout(scrollAttempt, 140);
    });

    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setHighlightedIds(new Set());
    }, 4500);
  }, []);

  useEffect(() => {
    if (!requestedKey || isLoading || handledKeyRef.current === requestedKey) return;

    const targetIds = new Set<string>();
    const explicitReturnId = searchReturnId || searchHighlightId;
    if (explicitReturnId) {
      for (const r of rows) {
        if (r.id === explicitReturnId) targetIds.add(r.id);
      }
    } else if (searchInvoiceId) {
      for (const r of rows) {
        if (r.invoice_id === searchInvoiceId) targetIds.add(r.id);
      }
    }

    // Fallback check against unfiltered rows in case filters are still settling
    if (targetIds.size === 0 && allRows.length > 0) {
      if (explicitReturnId) {
        for (const r of allRows) {
          if (r.id === explicitReturnId) targetIds.add(r.id);
        }
      } else if (searchInvoiceId) {
        for (const r of allRows) {
          if (r.invoice_id === searchInvoiceId) targetIds.add(r.id);
        }
      }
      if (targetIds.size > 0) {
        onResetFilters?.();
      }
    }

    if (targetIds.size === 0) return;

    handledKeyRef.current = requestedKey;
    triggerHighlight(Array.from(targetIds));
    onClearUrlParams?.();
  }, [
    requestedKey,
    isLoading,
    rows,
    allRows,
    viewMode,
    searchReturnId,
    searchInvoiceId,
    searchHighlightId,
    onResetFilters,
    onClearUrlParams,
    triggerHighlight,
  ]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { highlightedIds, triggerHighlight };
}

/* ------------------------------------------------------------------ */
/*  Instant search + filter for both return registers                 */
/* ------------------------------------------------------------------ */

/**
 * The union of fields the two registers need to search and filter.
 *
 * `T` is the row type. The register passes the same accessors it already uses
 * for its columns, so no domain knowledge is duplicated here.
 */
export interface ReturnRegisterRowBase {
  id: string;
  invoice_id?: string | null;
  return_number: string;
  note?: string | null;
  created_at: string;
  refund_method?: string | null;
  total?: number | string | null;
  warehouse_id?: string | null;
}

export interface PrepareReturnsOptions<T extends ReturnRegisterRowBase> {
  breakdownOf: (row: T) => InvoiceStatusBreakdown | null;
  /** The party key the toolbar filters on (`customer_id` / `supplier_id`). */
  partyId: (row: T) => string | null | undefined;
  /** Extra text matched by search (linked invoice number, party name…). */
  searchExtras?: (row: T) => (string | null | undefined)[];
}

export interface PreparedReturn<T extends ReturnRegisterRowBase> {
  row: T;
  timeMs: number;
  total: number;
  /** Lower-cased, digit-normalized searchable text for the row. */
  haystack: string;
  /** `"standalone"` when no source invoice is linked. */
  documentStatus: string;
  paymentStatus: string;
  partyId: string;
}

/**
 * One pass over the rows: resolves the linked-invoice breakdown (the expensive
 * part) and builds the searchable text once.
 *
 * The registers used to call `rowBreakdown(r)` inside the filter, again inside
 * each column's `sortValue`, and again inside each cell — so every keystroke
 * re-ran the whole status resolution several times per row. Preparing here is
 * what makes search instant on both registers.
 */
export function prepareReturns<T extends ReturnRegisterRowBase>(
  rows: readonly T[],
  options: PrepareReturnsOptions<T>,
): PreparedReturn<T>[] {
  const prepared: PreparedReturn<T>[] = new Array(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const breakdown = options.breakdownOf(row);
    const extras = options.searchExtras ? options.searchExtras(row) : [];
    const haystack = [row.return_number, row.note ?? "", ...extras]
      .map((value) => normalizeDigitsForSearch(value ?? "").toLowerCase())
      .join("\u0001");
    prepared[i] = {
      row,
      timeMs: Date.parse(row.created_at) || 0,
      total: Number(row.total) || 0,
      haystack,
      documentStatus: breakdown?.documentStatus ?? "standalone",
      paymentStatus: breakdown?.paymentStatus ?? "standalone",
      partyId: options.partyId(row) ?? "",
    };
  }
  return prepared;
}

export interface ReturnRegisterFilterOptions {
  search: string;
  filters: FilterValues;
  partyFilterKey: string;
  sortKey: string;
  sort: { key: string; direction: "asc" | "desc" } | null;
}

/**
 * Synchronous filter + sort over the prepared rows. Runs in the same tick as
 * the keystroke — no debounce, no request, identical behaviour to the products
 * register.
 */
export function filterAndSortReturns<T extends ReturnRegisterRowBase>(
  prepared: readonly PreparedReturn<T>[],
  options: ReturnRegisterFilterOptions,
): T[] {
  const { search, filters, partyFilterKey, sortKey, sort } = options;
  const q = normalizeDigitsForSearch(search).trim().toLowerCase();
  const party = typeof filters[partyFilterKey] === "string" ? filters[partyFilterKey] : "";
  const warehouse = typeof filters.warehouse_id === "string" ? filters.warehouse_id : "";
  const refund = typeof filters.refund_method === "string" ? filters.refund_method : "";
  const documentStatus = typeof filters.document_status === "string" ? filters.document_status : "";
  const range =
    filters.created_at && typeof filters.created_at === "object" ? filters.created_at : null;

  let fromMs: number | null = null;
  let toMs: number | null = null;
  if (range?.from) {
    const [y, m, d] = range.from.split("-").map(Number);
    if (y && m && d) fromMs = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  }
  if (range?.to) {
    const [y, m, d] = range.to.split("-").map(Number);
    if (y && m && d) toMs = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  }

  const matched: PreparedReturn<T>[] = [];
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    if (party && p.partyId !== party) continue;
    if (warehouse && p.row.warehouse_id !== warehouse) continue;
    if (refund && (p.row.refund_method ?? "cash") !== refund) continue;
    if (documentStatus) {
      if (documentStatus === "standalone") {
        if (p.documentStatus !== "standalone") continue;
      } else if (p.documentStatus !== documentStatus) {
        continue;
      }
    }
    if (fromMs !== null && p.timeMs < fromMs) continue;
    if (toMs !== null && p.timeMs > toMs) continue;
    if (q && p.haystack.indexOf(q) === -1) continue;
    matched.push(p);
  }

  const dir = sort ? (sort.direction === "asc" ? 1 : -1) : 1;
  if (sort) {
    switch (sort.key) {
      case "number":
        matched.sort((a, b) => a.row.return_number.localeCompare(b.row.return_number) * dir);
        break;
      case "total":
        matched.sort((a, b) => (a.total - b.total) * dir);
        break;
      case "document_status":
        matched.sort((a, b) => a.documentStatus.localeCompare(b.documentStatus) * dir);
        break;
      case "payment_status":
        matched.sort((a, b) => a.paymentStatus.localeCompare(b.paymentStatus) * dir);
        break;
      case "date":
      default:
        matched.sort((a, b) => (a.timeMs - b.timeMs) * dir);
        break;
    }
  } else {
    switch (sortKey) {
      case "date_asc":
        matched.sort((a, b) => a.timeMs - b.timeMs);
        break;
      case "total_desc":
        matched.sort((a, b) => b.total - a.total);
        break;
      case "total_asc":
        matched.sort((a, b) => a.total - b.total);
        break;
      case "number_asc":
        matched.sort((a, b) => a.row.return_number.localeCompare(b.row.return_number));
        break;
      case "date_desc":
      default:
        matched.sort((a, b) => b.timeMs - a.timeMs);
        break;
    }
  }

  return matched.map((p) => p.row);
}
