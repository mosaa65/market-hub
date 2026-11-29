import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { salesKeys, QUERY_KEYS } from "@/lib/query-keys";

interface SalesRealtimeOptions {
  queryKey?: readonly unknown[];
}

/**
 * Centrally managed Sales Realtime Subscription via RealtimeManager.
 * Invoices and their items/returns strictly invalidate the active sales list
 * and customer ledger rather than guessing complex tax/totals calculations locally.
 */
export function useSalesRealtime(options: SalesRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keysToInvalidate: (readonly unknown[])[] = [
      salesKeys.all,
      QUERY_KEYS.sales,
      QUERY_KEYS.invoices,
    ];
    if (queryKey) {
      keysToInvalidate.push(queryKey);
    }

    const hInvoices = realtimeManager.subscribe({
      domain: "sales",
      table: "sales_invoices",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 250,
    });

    const hReturns = realtimeManager.subscribe({
      domain: "sales",
      table: "sales_returns",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 250,
    });

    return () => {
      void hInvoices.unsubscribe();
      void hReturns.unsubscribe();
    };
  }, [queryClient, queryKey ? JSON.stringify(queryKey) : null]);
}
