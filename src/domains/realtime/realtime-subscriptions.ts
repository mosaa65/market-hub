import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "./realtime-manager";
import type { RealtimeSubscriptionConfig } from "./realtime-types";

/**
 * Universal declarative hook for subscribing to Realtime updates via RealtimeManager.
 * Automatically manages subscription lifecycle, reference counts, and query invalidation.
 */
export function useRealtimeSubscription<T extends { id: string | number }>(
  config: RealtimeSubscriptionConfig<T> | null,
): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!config) return;

    realtimeManager.setQueryClient(queryClient);
    const handle = realtimeManager.subscribe<T>(config);

    return () => {
      void handle.unsubscribe();
    };
  }, [
    queryClient,
    config?.domain,
    config?.table,
    config?.schema,
    config?.filter,
    config?.mode,
    config?.debounceMs,
    // JSON representation of query keys to detect structural changes
    config ? JSON.stringify(config.queryKeys) : null,
  ]);
}
