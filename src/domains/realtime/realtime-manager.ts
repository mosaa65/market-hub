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
  /**
   * المفاتيح المعلّقة للإبطال: المفتاح النصي للتجميع فقط، والقيمة هي المصفوفة
   * الأصلية. لا نعيد بناء المفتاح من JSON لأن `undefined` يتحول إلى `null`
   * فلا يطابق مفتاحاً مثل `["inventory", undefined]` (عرض كل المستودعات).
   */
  pendingQueryKeys: Map<string, readonly unknown[]>;
  /** أقصر مهلة تجميع يطلبها المشتركون في هذه القناة. */
  debounceMs: number;
  /** مؤقت إعادة بناء القناة بعد إغلاق غير متوقع. */
  rebuildTimer: ReturnType<typeof setTimeout> | null;
}

/** المهلة الافتراضية لتجميع دفعات الأحداث قبل إعادة القراءة من الخادم. */
const DEFAULT_DEBOUNCE_MS = 300;
/** انتظار قبل إعادة بناء قناة أُغلقت وهي ما زالت مستخدمة. */
const REBUILD_DELAY_MS = 1_500;

export class RealtimeManager {
  private static instance: RealtimeManager | null = null;
  private queryClient: QueryClient | null = null;
  private channels = new Map<string, ManagedChannel>();
  private nextHandleId = 1;
  /**
   * عدّاد لاسم موضوع القناة في Supabase. `supabase.channel(name)` يعيد القناة
   * الموجودة بنفس الاسم، فلو أُعيد الاشتراك (تنقل بين الشاشات أو StrictMode)
   * قبل أن تكتمل مغادرة القناة القديمة لاستلمنا قناة تُغلق ولن تصلها أحداث.
   * اسم فريد لكل قناة يمنع ذلك.
   */
  private nextChannelSeq = 1;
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
      managed = {
        channelKey,
        channel: null as unknown as RealtimeChannel,
        refCount: 0,
        subscriptions: new Map(),
        debounceTimer: null,
        pendingQueryKeys: new Map(),
        debounceMs:
          config.debounceMs && config.debounceMs > 0 ? config.debounceMs : DEFAULT_DEBOUNCE_MS,
        rebuildTimer: null,
      };
      this.channels.set(channelKey, managed);

      realtimeStatusStore.updateChannel(channelKey, {
        channelKey,
        status: "connecting",
        refCount: 0,
        lastErrorCode: null,
      });

      managed.channel = this.openChannel(managed, schema, config.table, config.filter);
    } else if (config.debounceMs && config.debounceMs > 0) {
      managed.debounceMs = Math.min(managed.debounceMs, config.debounceMs);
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

  /**
   * يفتح قناة Supabase جديدة باسم موضوع فريد ويربطها بالقناة المُدارة.
   * إذا أُغلقت القناة وهي ما زالت مستخدمة (انقطاع الشبكة، انتهاء الجلسة،
   * رفض الانضمام) نعيد بناءها ونطابق البيانات حتى لا يتوقف التحديث اللحظي بصمت.
   */
  private openChannel(
    managed: ManagedChannel,
    schema: string,
    table: string,
    filter?: string,
  ): RealtimeChannel {
    const { channelKey } = managed;
    const channel = supabase.channel(`${channelKey}-${this.nextChannelSeq++}`);
    // يُربط قبل subscribe حتى تُقبل استدعاءات الحالة المتزامنة.
    managed.channel = channel;
    const isCurrent = () =>
      this.channels.get(channelKey) === managed && managed.channel === channel;

    channel.on(
      "postgres_changes",
      {
        event: "*",
        schema,
        table,
        ...(filter ? { filter } : {}),
      },
      (payload: RealtimePayload) => {
        if (!isCurrent()) return;
        this.handleEvent(channelKey, payload);
      },
    );

    let wasSubscribed = false;
    channel.subscribe((status) => {
      if (!isCurrent()) return;
      const now = new Date().toISOString();
      if (status === "SUBSCRIBED") {
        realtimeStatusStore.updateChannel(channelKey, {
          status: "subscribed",
          lastSubscribedAt: now,
          lastErrorCode: null,
        });
        // إعادة الاتصال بعد انقطاع: نطابق ما فات أثناء الانقطاع.
        if (wasSubscribed) void this.reconcileChannel(channelKey);
        wasSubscribed = true;
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        realtimeStatusStore.updateChannel(channelKey, {
          status: "error",
          lastErrorCode: status,
        });
        // Fallback on error: schedule full reconcile for active queries
        void this.reconcileChannel(channelKey);
      } else if (status === "CLOSED") {
        realtimeStatusStore.updateChannel(channelKey, {
          status: "closed",
        });
        this.scheduleRebuild(managed, schema, table, filter);
      }
    });

    return channel;
  }

  private scheduleRebuild(
    managed: ManagedChannel,
    schema: string,
    table: string,
    filter?: string,
  ): void {
    if (managed.rebuildTimer || managed.refCount <= 0) return;
    managed.rebuildTimer = setTimeout(() => {
      managed.rebuildTimer = null;
      if (this.channels.get(managed.channelKey) !== managed || managed.refCount <= 0) return;
      const stale = managed.channel;
      realtimeStatusStore.updateChannel(managed.channelKey, { status: "reconnecting" });
      managed.channel = this.openChannel(managed, schema, table, filter);
      void supabase.removeChannel(stale).catch(() => undefined);
      void this.reconcileChannel(managed.channelKey);
    }, REBUILD_DELAY_MS);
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
      if (managed.rebuildTimer) {
        clearTimeout(managed.rebuildTimer);
        managed.rebuildTimer = null;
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
          managed.pendingQueryKeys.set(JSON.stringify(queryKey), queryKey);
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

    // Coalesce bursts (a posted invoice writes many rows) into one refetch.
    const debounceMs = managed.debounceMs || DEFAULT_DEBOUNCE_MS;

    managed.debounceTimer = setTimeout(() => {
      managed.debounceTimer = null;
      const keysToReconcile = Array.from(managed.pendingQueryKeys.values());
      managed.pendingQueryKeys.clear();

      if (this.queryClient) {
        for (const queryKey of keysToReconcile) {
          void this.queryClient.invalidateQueries({
            queryKey,
            refetchType: "active",
          });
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
        if (managed.rebuildTimer) {
          clearTimeout(managed.rebuildTimer);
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
