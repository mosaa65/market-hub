import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { accountingKeys } from "@/lib/query-keys";

interface JournalRealtimeOptions {
  dateRange?: string;
  queryKey?: readonly unknown[];
}

/**
 * Centrally managed Accounting / Journal Realtime Subscription.
 * STRICT FINANCIAL RULE:
 * Never patch rows or balances directly from Realtime payloads.
 * New journal entries, posted vouchers, and general ledger transactions
 * MUST trigger an invalidate/refetch to fetch the audited server state.
 */
export function useJournalRealtime(options: JournalRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { dateRange, queryKey } = options;

  useEffect(() => {
    realtimeManager.setQueryClient(queryClient);

    const targetKeys: (readonly unknown[])[] = [accountingKeys.all];
    if (queryKey) {
      targetKeys.push(queryKey);
    }
    if (dateRange) {
      targetKeys.push(accountingKeys.entries(dateRange));
    }

    const hJournal = realtimeManager.subscribe({
      domain: "accounting",
      table: "journal_entries",
      queryKeys: targetKeys,
      mode: "invalidate",
      debounceMs: 300,
    });

    return () => {
      void hJournal.unsubscribe();
    };
  }, [queryClient, dateRange, queryKey ? JSON.stringify(queryKey) : null]);
}
