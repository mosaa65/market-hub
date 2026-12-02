import type { QueryClient } from "@tanstack/react-query";
import type { RealtimePostgresChangesPayload } from "@supabase/supabase-js";

export type RealtimeChannelStatus =
  "connecting" | "subscribed" | "reconnecting" | "error" | "closed";

export type RealtimeSystemState =
  "live" | "syncing" | "reconnecting" | "server_unavailable" | "stale" | "read_only";

export type RealtimePayload<T = any> =
  T extends Record<string, any>
    ? RealtimePostgresChangesPayload<T>
    : RealtimePostgresChangesPayload<any>;

export interface RealtimeSubscriptionConfig<T extends { id: string | number } = any> {
  domain: string;
  table: string;
  schema?: string;
  filter?: string;
  queryKeys: readonly (readonly unknown[])[];
  mode?: "patch" | "invalidate";
  debounceMs?: number;
  rowMapper?: (params: {
    eventType: "INSERT" | "UPDATE" | "DELETE";
    existing: T | undefined;
    incoming: Partial<T>;
  }) => T | null;
  onInsert?: (newItem: T, queryClient: QueryClient) => void;
  onUpdate?: (updatedItem: T, queryClient: QueryClient) => void;
  onDelete?: (oldItem: Partial<T>, queryClient: QueryClient) => void;
}

export interface RealtimeSubscriptionHandle {
  id: string;
  channelKey: string;
  unsubscribe: () => Promise<void>;
}

export interface RealtimeChannelDiagnostic {
  channelKey: string;
  status: RealtimeChannelStatus;
  refCount: number;
  lastSubscribedAt: string | null;
  lastEventAt: string | null;
  lastReconcileAt: string | null;
  reconcileCount: number;
  eventsCount: number;
  lastErrorCode: string | null;
}

export interface RealtimeStatusSummary {
  systemState: RealtimeSystemState;
  activeChannelsCount: number;
  totalSubscriptionsCount: number;
  channels: RealtimeChannelDiagnostic[];
}

export interface RealtimeScope {
  domain?: string;
  table?: string;
}
