import { describe, it, expect, vi, beforeEach } from "vitest";
import { realtimeManager } from "@/domains/realtime";

vi.mock("react", () => ({
  default: {
    useEffect: (cb: () => any) => {
      cb();
    },
  },
  useEffect: (cb: () => any) => {
    cb();
  },
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    setQueryData: vi.fn(),
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { useInventoryRealtime } from "./inventory-realtime";

describe("Inventory Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("subscribes to inventory, products, and item_cost_layers with invalidate mode", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    useInventoryRealtime({ warehouseId: "wh-1" });

    // 3 channels expected: inventory, products, item_cost_layers
    expect(subscribeSpy).toHaveBeenCalledTimes(5);

    const calls = subscribeSpy.mock.calls;
    expect(calls[0][0].table).toBe("inventory");
    expect(calls[0][0].mode).toBe("invalidate");
    expect(calls[1][0].table).toBe("products");
    expect(calls[1][0].mode).toBe("invalidate");
    expect(calls[2][0].table).toBe("item_cost_layers");
    expect(calls[2][0].mode).toBe("invalidate");
    // كل مستند مرحَّل يكتب حركة مخزون: المحفّز الموثوق للكميات والتقييم.
    expect(calls[3][0].table).toBe("stock_movements");
    expect(calls[3][0].mode).toBe("invalidate");
    expect(calls[4][0].table).toBe("company_items");
    expect(calls[4][0].mode).toBe("invalidate");
  });
});
