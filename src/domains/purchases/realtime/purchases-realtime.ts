import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { purchaseKeys, supplierKeys } from "@/lib/query-keys";

interface PurchasesRealtimeOptions {
  queryKey?: readonly unknown[];
}

/**
 * Centrally managed Purchases Realtime Subscription via RealtimeManager.
 * Invoices and their items/returns strictly invalidate purchases and supplier balance.
 */
export function usePurchasesRealtime(options: PurchasesRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keysToInvalidate: (readonly unknown[])[] = [
      purchaseKeys.all,
      supplierKeys.all,
    ];
    if (queryKey) {
      keysToInvalidate.push(queryKey);
    }

    const hInvoices = realtimeManager.subscribe({
      domain: "purchases",
      table: "purchase_invoices",
      queryKeys: keysToInvalidate,
      mode: "invalidate",
      debounceMs: 250,
    });

    const hReturns = realtimeManager.subscribe({
      domain: "purchases",
      table: "purchase_returns",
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
