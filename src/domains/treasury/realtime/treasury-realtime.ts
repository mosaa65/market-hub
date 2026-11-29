import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { treasuryKeys, accountingKeys } from "@/lib/query-keys";

interface TreasuryRealtimeOptions {
  queryKey?: readonly unknown[];
}

/**
 * Centrally managed Treasury / Cashbox Realtime Subscription.
 * Vouchers and register changes strictly invalidate balances and ledgers.
 */
export function useTreasuryRealtime(options: TreasuryRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const keys: (readonly unknown[])[] = [
      treasuryKeys.all,
      accountingKeys.all,
    ];
    if (queryKey) keys.push(queryKey);

    const hVouchers = realtimeManager.subscribe({
      domain: "treasury",
      table: "treasury_vouchers",
      queryKeys: keys,
      mode: "invalidate",
      debounceMs: 250,
    });

    return () => {
      void hVouchers.unsubscribe();
    };
  }, [queryClient, queryKey ? JSON.stringify(queryKey) : null]);
}
