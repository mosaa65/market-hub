import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { expenseKeys } from "@/lib/query-keys";
import { useRealtimeSubscription } from "@/domains/realtime";

/**
 * Centrally managed Expenses Realtime Contract.
 * Strict rules:
 * 1. Mode is "invalidate" - no raw row patching for complex financial workflows
 *    (approvals, settlements, reversals, allocations).
 * 2. Deduplicated channel managed by RealtimeManager with reference counting.
 * 3. Coalesced debounce to avoid refetch storms.
 */
export function useExpenseRealtime(enabled = true) {
  const queryClient = useQueryClient();
  const lastFlush = useRef<number>(Date.now());

  useRealtimeSubscription(
    enabled
      ? {
          domain: "expenses",
          table: "expense_entries",
          queryKeys: [expenseKeys.all],
          mode: "invalidate",
          debounceMs: 400,
          onInsert: () => {
            lastFlush.current = Date.now();
          },
          onUpdate: () => {
            lastFlush.current = Date.now();
          },
          onDelete: () => {
            lastFlush.current = Date.now();
          },
        }
      : null,
  );

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: expenseKeys.all });
  }, [queryClient]);

  return { refresh, lastFlushedAt: lastFlush };
}
