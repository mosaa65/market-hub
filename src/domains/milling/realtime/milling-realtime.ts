import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { realtimeManager } from "@/domains/realtime";
import { millingKeys } from "@/lib/query-keys";
import { useMillingMode } from "@/lib/milling-mode";

interface MillingRealtimeOptions {
  queryKey?: readonly unknown[];
  onDocumentChange?: () => void;
}

/**
 * Centrally managed Milling Realtime Subscriptions via RealtimeManager.
 * Invalidate-only policy because documents and custody ledger calculate
 * balances and physical weight transformations on the PostgreSQL server.
 */
export function useMillingRealtime(options: MillingRealtimeOptions = {}): void {
  const queryClient = useQueryClient();
  const { isMillingActive } = useMillingMode();
  const { queryKey, onDocumentChange } = options;

  useEffect(() => {
    if (!isMillingActive) return;
    realtimeManager.setQueryClient(queryClient);

    const keys: (readonly unknown[])[] = [millingKeys.all, millingKeys.operations()];
    if (queryKey) keys.push(queryKey);

    const hDocs = realtimeManager.subscribe({
      domain: "milling",
      table: "milling_service_documents",
      queryKeys: keys,
      mode: "invalidate",
      debounceMs: 300,
      onInsert: () => onDocumentChange?.(),
      onUpdate: () => onDocumentChange?.(),
      onDelete: () => onDocumentChange?.(),
    });

    const hCustody = realtimeManager.subscribe({
      domain: "milling",
      table: "custody_ledger",
      queryKeys: keys,
      mode: "invalidate",
      debounceMs: 300,
      onInsert: () => onDocumentChange?.(),
      onUpdate: () => onDocumentChange?.(),
      onDelete: () => onDocumentChange?.(),
    });

    return () => {
      void hDocs.unsubscribe();
      void hCustody.unsubscribe();
    };
  }, [queryClient, isMillingActive, queryKey ? JSON.stringify(queryKey) : null]);
}
