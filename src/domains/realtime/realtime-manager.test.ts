import { describe, it, expect, vi, beforeEach } from "vitest";
import { RealtimeManager } from "./realtime-manager";
import { realtimeStatusStore } from "./realtime-status";

// Mock supabase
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

describe("RealtimeManager", () => {
  let manager: RealtimeManager;
  const mockQueryClient: any = {
    setQueryData: vi.fn(),
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
    removeQueries: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    manager = RealtimeManager.getInstance();
    manager.setQueryClient(mockQueryClient);
    realtimeStatusStore.clear();
  });

  it("should create deterministic channel keys", () => {
    const key1 = manager.getDeterministicChannelKey("public", "products", undefined);
    const key2 = manager.getDeterministicChannelKey("public", "products", "warehouse_id=eq.123");
    expect(key1).toBe("rt-public-products");
    expect(key2).toBe("rt-public-products-warehouse_id_eq_123");
  });

  it("should maintain reference counts for shared subscriptions", async () => {
    const subConfig = {
      domain: "products",
      table: "products",
      queryKeys: [["products", "list"]],
      mode: "patch" as const,
    };

    const handle1 = manager.subscribe(subConfig);
    const status1 = realtimeStatusStore.getSummary();
    expect(status1.activeChannelsCount).toBe(1);
    expect(status1.totalSubscriptionsCount).toBe(1);

    const handle2 = manager.subscribe(subConfig);
    const status2 = realtimeStatusStore.getSummary();
    expect(status2.activeChannelsCount).toBe(1);
    expect(status2.totalSubscriptionsCount).toBe(2);

    await handle1.unsubscribe();
    const status3 = realtimeStatusStore.getSummary();
    expect(status3.activeChannelsCount).toBe(1);
    expect(status3.totalSubscriptionsCount).toBe(1);

    await handle2.unsubscribe();
    const status4 = realtimeStatusStore.getSummary();
    expect(status4.activeChannelsCount).toBe(0);
    expect(status4.totalSubscriptionsCount).toBe(0);
  });

  it("should clear session and unsubscribe all channels on clearSession", async () => {
    manager.subscribe({
      domain: "sales",
      table: "sales_invoices",
      queryKeys: [["sales", "list"]],
    });
    manager.subscribe({
      domain: "inventory",
      table: "inventory",
      queryKeys: [["inventory", "list"]],
    });

    expect(realtimeStatusStore.getSummary().activeChannelsCount).toBe(2);

    await manager.clearSession();

    expect(realtimeStatusStore.getSummary().activeChannelsCount).toBe(0);
    expect(realtimeStatusStore.getSummary().systemState).toBe("live");
  });

  it("opens a fresh Supabase channel on resubscribe so a leaving channel is never reused", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const config = { domain: "inventory", table: "stock_movements", queryKeys: [["settlements"]] };
    const first = manager.subscribe(config);
    await first.unsubscribe();
    const second = manager.subscribe(config);
    const topics = (supabase.channel as any).mock.calls.map((call: unknown[]) => call[0]);
    expect(topics).toHaveLength(2);
    expect(topics[0]).not.toBe(topics[1]);
    expect(first.channelKey).toBe(second.channelKey);
    await second.unsubscribe();
  });

  it("invalidates the original key so undefined segments still match", async () => {
    vi.useFakeTimers();
    const key = ["inventory", undefined];
    const handle = manager.subscribe({
      domain: "inventory",
      table: "inventory",
      queryKeys: [key],
      mode: "invalidate",
    });
    (manager as any).handleEvent(handle.channelKey, {
      eventType: "UPDATE",
      new: { id: 1 },
      old: {},
    });
    vi.advanceTimersByTime(400);
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: key,
      refetchType: "active",
    });
    expect(mockQueryClient.invalidateQueries.mock.calls[0][0].queryKey[1]).toBeUndefined();
    vi.useRealTimers();
    await handle.unsubscribe();
  });
});
