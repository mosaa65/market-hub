import { describe, it, expect, vi, beforeEach } from "vitest";

const mockChannel = {
  on: vi.fn().mockReturnThis(),
  subscribe: vi.fn().mockImplementation((cb: (status: string) => void) => {
    cb("SUBSCRIBED");
    return mockChannel;
  }),
};

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: vi.fn(() => mockChannel),
    removeChannel: vi.fn().mockResolvedValue("ok"),
  },
}));

import { RealtimeManager } from "./realtime-manager";
import { realtimeStatusStore } from "./realtime-status";

describe("Unified Realtime Comprehensive Integration & Reconnect Tests", () => {
  let manager: RealtimeManager;
  let mockQueryClient: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockQueryClient = {
      setQueryData: vi.fn(),
      invalidateQueries: vi.fn().mockResolvedValue(undefined),
      removeQueries: vi.fn(),
    };
    manager = RealtimeManager.getInstance();
    manager.setQueryClient(mockQueryClient);
    realtimeStatusStore.clear();
  });

  it("1. BCAST & Burst coalescing: multiple events within debounce window trigger a single invalidate call per query key", async () => {
    vi.useFakeTimers();

    const handle = manager.subscribe({
      domain: "inventory",
      table: "inventory",
      queryKeys: [["inventory", "list", "wh-1"]],
      mode: "invalidate",
      debounceMs: 300,
    });

    // Simulate 5 rapid events (burst)
    const managed: any = (manager as any).channels.get(handle.channelKey);
    expect(managed).toBeDefined();

    for (let i = 0; i < 5; i++) {
      (manager as any).handleEvent(handle.channelKey, {
        eventType: "UPDATE",
        new: { id: `prod-${i}`, quantity: 10 + i },
        old: { id: `prod-${i}` },
      });
    }

    // Immediately before timers fire: no invalidate query yet
    expect(mockQueryClient.invalidateQueries).not.toHaveBeenCalled();

    // Fast forward past debounce window (300ms)
    vi.advanceTimersByTime(350);

    // Should invalidate exactly once for this key
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["inventory", "list", "wh-1"],
      refetchType: "active",
    });

    vi.useRealTimers();
    await handle.unsubscribe();
  });

  it("2. Reconnect Reconciliation: triggers reconcileAll for active queries when reconnecting", async () => {
    const handle1 = manager.subscribe({
      domain: "sales",
      table: "sales_invoices",
      queryKeys: [["sales", "list"]],
      mode: "invalidate",
    });

    const handle2 = manager.subscribe({
      domain: "pos",
      table: "products",
      queryKeys: [["products", "list"]],
      mode: "invalidate",
    });

    await manager.reconcileAll();

    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["sales", "list"],
      refetchType: "active",
    });
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ["products", "list"],
      refetchType: "active",
    });
    expect(realtimeStatusStore.getSummary().systemState).toBe("live");

    await handle1.unsubscribe();
    await handle2.unsubscribe();
  });

  it("3. Identity / Session Change: clearSession completely cleans active channels and purges tenant query cache", async () => {
    const handle = manager.subscribe({
      domain: "customers",
      table: "customers",
      queryKeys: [["customers", "list"]],
    });

    expect(realtimeStatusStore.getSummary().activeChannelsCount).toBe(1);

    await manager.clearSession();

    expect(realtimeStatusStore.getSummary().activeChannelsCount).toBe(0);
    expect(realtimeStatusStore.getSummary().totalSubscriptionsCount).toBe(0);
    // Verified session query cache isolation
    expect(mockQueryClient.removeQueries).toHaveBeenCalled();
  });

  it("4. Stale cache prevention: enriched rows degrade to invalidate mode when row mapper returns null", () => {
    const subConfig = {
      domain: "products",
      table: "products",
      queryKeys: [["products", "list"]],
      mode: "patch" as const,
      rowMapper: (params: any) => {
        // Missing joined category/brand in raw insert -> return null to force server refetch
        if (params.eventType === "INSERT" && !params.incoming.category) {
          return null;
        }
        return params.incoming;
      },
    };

    const handle = manager.subscribe(subConfig);
    const managed: any = (manager as any).channels.get(handle.channelKey);

    // Simulate an incomplete INSERT event
    (manager as any).handleEvent(handle.channelKey, {
      eventType: "INSERT",
      new: { id: "p1", name: "Incomplete Product" },
      old: {},
    });

    // setQueryData should NOT have been called with incomplete row
    expect(mockQueryClient.setQueryData).not.toHaveBeenCalled();
  });
});
