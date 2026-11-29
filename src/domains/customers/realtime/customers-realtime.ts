import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { customerKeys, supplierKeys, QUERY_KEYS } from "@/lib/query-keys";

interface CustomersRealtimeOptions {
  queryKey?: readonly unknown[];
}

export function useCustomersRealtime(options: CustomersRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keys: (readonly unknown[])[] = [
      customerKeys.all,
      customerKeys.list(),
      QUERY_KEYS.customers,
    ];
    if (queryKey) keys.push(queryKey);

    const hCustomers = realtimeManager.subscribe({
      domain: "customers",
      table: "customers",
      queryKeys: keys,
      mode: "patch",
      debounceMs: 150,
    });

    // Customer ledger movements -> invalidate customer queries to update balances
    const hLedger = realtimeManager.subscribe({
      domain: "customers",
      table: "customer_ledger",
      queryKeys: keys,
      mode: "invalidate",
      debounceMs: 300,
    });

    return () => {
      void hCustomers.unsubscribe();
      void hLedger.unsubscribe();
    };
  }, [queryClient, queryKey ? JSON.stringify(queryKey) : null]);
}

interface SuppliersRealtimeOptions {
  queryKey?: readonly unknown[];
}

export function useSuppliersRealtime(options: SuppliersRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keys: (readonly unknown[])[] = [
      supplierKeys.all,
      supplierKeys.list(),
      QUERY_KEYS.suppliers,
    ];
    if (queryKey) keys.push(queryKey);

    const hSuppliers = realtimeManager.subscribe({
      domain: "suppliers",
      table: "suppliers",
      queryKeys: keys,
      mode: "patch",
      debounceMs: 150,
    });

    return () => {
      void hSuppliers.unsubscribe();
    };
  }, [queryClient, queryKey ? JSON.stringify(queryKey) : null]);
}
