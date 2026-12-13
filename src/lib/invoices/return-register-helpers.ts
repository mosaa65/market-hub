import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  resolveInvoiceStatusBreakdown,
  type InvoiceStatusBreakdown,
  type LinkedReturnSummaryRow,
} from "@/lib/invoices/invoice-status";
import type { RecordsViewMode } from "@/components/ui/records-view";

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
