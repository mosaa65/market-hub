import type { QueryClient } from "@tanstack/react-query";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { updateQueryListCache } from "@/lib/realtime";
import { clearSessionQueryCache } from "@/lib/query-keys";
import { realtimeStatusStore } from "./realtime-status";
import type {
  RealtimeSubscriptionConfig,
  RealtimeSubscriptionHandle,
  RealtimeScope,
  RealtimeStatusSummary,
  RealtimePayload,
} from "./realtime-types";

interface ManagedChannel {
  channelKey: string;
  channel: RealtimeChannel;
  refCount: number;
  subscriptions: Map<string, RealtimeSubscriptionConfig>;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  pendingQueryKeys: Set<string>;
}

export class RealtimeManager {
  private static instance: RealtimeManager | null = null;
  private queryClient: QueryClient | null = null;
  private channels = new Map<string, ManagedChannel>();
  private nextHandleId = 1;
  private isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  private listenersAttached = false;
  private lastVisibilityReconcileAt = 0;

  private constructor() {
    this.attachWindowListeners();
  }

  public static getInstance(): RealtimeManager {
    if (!RealtimeManager.instance) {
      RealtimeManager.instance = new RealtimeManager();
    }
    return RealtimeManager.instance;
  }

  public setQueryClient(client: QueryClient): void {
    this.queryClient = client;
  }

  public getQueryClient(): QueryClient | null {
    return this.queryClient;
  }

  public getDeterministicChannelKey(schema: string, table: string, filter?: string): string {
    const filterSuffix = filter ? `-${filter.replace(/[^a-zA-Z0-9_-]/g, "_")}` : "";
    return `rt-${schema}-${table}${filterSuffix}`;
  }

  public subscribe<T extends { id: string | number }>(
    config: RealtimeSubscriptionConfig<T>,
  ): RealtimeSubscriptionHandle {
    const schema = config.schema ?? "public";
    const channelKey = this.getDeterministicChannelKey(schema, config.table, config.filter);
    const handleId = `sub_${this.nextHandleId++}`;

    let managed = this.channels.get(channelKey);

    if (!managed) {
      const channel = supabase.channel(channelKey);
      managed = {
        channelKey,
        channel,
        refCount: 0,
        subscriptions: new Map(),
        debounceTimer: null,
        pendingQueryKeys: new Set(),
      };
      this.channels.set(channelKey, managed);

      realtimeStatusStore.updateChannel(channelKey, {
        channelKey,
        status: "connecting",
        refCount: 0,
        lastErrorCode: null,
      });

      channel.on(
        "postgres_changes",
        {
          event: "*",
          schema,
          table: config.table,
          ...(config.filter ? { filter: config.filter } : {}),
        },
        (payload: RealtimePayload) => {
          this.handleEvent(channelKey, payload);
        },
      );

      channel.subscribe((status) => {
        const now = new Date().toISOString();
        if (status === "SUBSCRIBED") {
          realtimeStatusStore.updateChannel(channelKey, {
            status: "subscribed",
            lastSubscribedAt: now,
            lastErrorCode: null,
          });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          realtimeStatusStore.updateChannel(channelKey, {
            status: "error",
            lastErrorCode: status,
          });
          // Fallback on error: schedule full reconcile for active queries
          this.reconcileChannel(channelKey);
        } else if (status === "CLOSED") {
          realtimeStatusStore.updateChannel(channelKey, {
            status: "closed",
          });
        }
      });
    }

    managed.refCount++;
    managed.subscriptions.set(handleId, config as RealtimeSubscriptionConfig);

    realtimeStatusStore.updateChannel(channelKey, {
      refCount: managed.refCount,
    });

    return {
      id: handleId,
      channelKey,
      unsubscribe: async () => {
        await this.unsubscribe(handleId, channelKey);
      },
    };
  }

  public async unsubscribe(handleId: string, channelKey: string): Promise<void> {
    const managed = this.channels.get(channelKey);
    if (!managed) return;

    managed.subscriptions.delete(handleId);
    managed.refCount = Math.max(0, managed.refCount - 1);

    realtimeStatusStore.updateChannel(channelKey, {
      refCount: managed.refCount,
    });

    if (managed.refCount === 0) {
      if (managed.debounceTimer) {
        clearTimeout(managed.debounceTimer);
        managed.debounceTimer = null;
      }
      this.channels.delete(channelKey);
      realtimeStatusStore.removeChannel(channelKey);
      await supabase.removeChannel(managed.channel);
    }
  }

  private handleEvent(channelKey: string, payload: RealtimePayload): void {
    const managed = this.channels.get(channelKey);
    if (!managed || !this.queryClient) return;

    const now = new Date().toISOString();
    const client = this.queryClient;

    realtimeStatusStore.updateChannel(channelKey, {
      lastEventAt: now,
      eventsCount:
        (realtimeStatusStore.getSummary().channels.find((c) => c.channelKey === channelKey)
          ?.eventsCount ?? 0) + 1,
    });

    // Execute callbacks & update cache across active subscribers on this channel
    for (const sub of managed.subscriptions.values()) {
      if (payload.eventType === "INSERT" && sub.onInsert) {
        sub.onInsert(payload.new as any, client);
      } else if (payload.eventType === "UPDATE" && sub.onUpdate) {
        sub.onUpdate(payload.new as any, client);
      } else if (payload.eventType === "DELETE" && sub.onDelete) {
        sub.onDelete(payload.old as any, client);
      }

      // Query Keys invalidation or patch
      for (const queryKey of sub.queryKeys) {
        let patched = false;
        if (sub.mode === "patch") {
          let canPatch = true;
          if (sub.rowMapper) {
            const mapped = sub.rowMapper({
              eventType: payload.eventType as any,
              existing: undefined,
              incoming: (payload.new || payload.old) as any,
            });
            if (mapped === null) {
              canPatch = false;
            }
          }
          if (canPatch) {
            updateQueryListCache(client, queryKey, payload as any);
            patched = true;
          }
        }
        // Only invalidate when patch did not handle this event directly
        if (!patched) {
          managed.pendingQueryKeys.add(JSON.stringify(queryKey));
        }
      }
    }

    this.scheduleReconciliation(managed);
  }

  private scheduleReconciliation(managed: ManagedChannel): void {
    if (!this.queryClient) return;
    if (managed.debounceTimer) {
      clearTimeout(managed.debounceTimer);
    }

    // Default debounce 300ms for coalescing bursts
    const debounceMs = 300;

    managed.debounceTimer = setTimeout(() => {
      managed.debounceTimer = null;
      const keysToReconcile = Array.from(managed.pendingQueryKeys);
      managed.pendingQueryKeys.clear();

      if (this.queryClient) {
        for (const rawKey of keysToReconcile) {
          try {
            const queryKey = JSON.parse(rawKey);
            void this.queryClient.invalidateQueries({
              queryKey,
              refetchType: "active",
            });
          } catch {
            // ignore parse error
          }
        }
      }

      realtimeStatusStore.updateChannel(managed.channelKey, {
        lastReconcileAt: new Date().toISOString(),
        reconcileCount:
          (realtimeStatusStore
            .getSummary()
            .channels.find((c) => c.channelKey === managed.channelKey)?.reconcileCount ?? 0) + 1,
      });
    }, debounceMs);
  }

  public async reconcile(scope: RealtimeScope): Promise<void> {
    if (!this.queryClient) return;

    for (const managed of this.channels.values()) {
      for (const sub of managed.subscriptions.values()) {
        if (
          (!scope.domain || sub.domain === scope.domain) &&
          (!scope.table || sub.table === scope.table)
        ) {
          for (const key of sub.queryKeys) {
            void this.queryClient.invalidateQueries({
              queryKey: key,
              refetchType: "active",
            });
          }
        }
      }
    }
  }

  public async reconcileChannel(channelKey: string): Promise<void> {
    const managed = this.channels.get(channelKey);
    if (!managed || !this.queryClient) return;

    for (const sub of managed.subscriptions.values()) {
      for (const key of sub.queryKeys) {
        void this.queryClient.invalidateQueries({
          queryKey: key,
          refetchType: "active",
        });
      }
    }
  }

  public async reconcileAll(): Promise<void> {
    if (!this.queryClient) return;
    realtimeStatusStore.setSystemState("syncing");

    const promises: Promise<void>[] = [];
    for (const managed of this.channels.values()) {
      for (const sub of managed.subscriptions.values()) {
        for (const key of sub.queryKeys) {
          promises.push(
            this.queryClient.invalidateQueries({
              queryKey: key,
              refetchType: "active",
            }),
          );
        }
      }
    }

    await Promise.all(promises);
    realtimeStatusStore.setSystemState("live");
  }

  public async clearSession(): Promise<void> {
    // 1. Unsubscribe from all managed channels
    const keys = Array.from(this.channels.keys());
    for (const key of keys) {
      const managed = this.channels.get(key);
      if (managed) {
        if (managed.debounceTimer) {
          clearTimeout(managed.debounceTimer);
        }
        await supabase.removeChannel(managed.channel);
      }
    }
    this.channels.clear();
    realtimeStatusStore.clear();

    // 2. Clear query cache for security isolation between tenants/users
    if (this.queryClient) {
      clearSessionQueryCache(this.queryClient);
    }
  }

  public getStatus(): RealtimeStatusSummary {
    return realtimeStatusStore.getSummary();
  }

  private attachWindowListeners(): void {
    if (typeof window === "undefined" || this.listenersAttached) return;
    this.listenersAttached = true;

    window.addEventListener("online", () => {
      this.isOnline = true;
      realtimeStatusStore.setSystemState("syncing");
      void this.reconcileAll();
    });

    window.addEventListener("offline", () => {
      this.isOnline = false;
      realtimeStatusStore.setSystemState("server_unavailable");
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.isOnline) {
        const now = Date.now();
        // Throttle tab-return reconciliation to avoid refetch storms
        if (now - this.lastVisibilityReconcileAt < 60_000) return;
        this.lastVisibilityReconcileAt = now;
        void this.reconcileAll();
      }
    });
  }
}

export const realtimeManager = RealtimeManager.getInstance();
