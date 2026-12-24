import { describe, it, expect, vi, beforeEach } from "vitest";
import { realtimeManager } from "@/domains/realtime";
import { QUERY_KEYS } from "@/lib/query-keys";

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

import { useStockMovementsRealtime } from "./stock-movements-realtime";

describe("Stock movements realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("subscribes to stock_movements in invalidate mode for the settlements list", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    useStockMovementsRealtime({ queryKey: QUERY_KEYS.settlements });

    // stock_movements + products + warehouses (names shown on each row)
    expect(subscribeSpy).toHaveBeenCalledTimes(3);
    const tables = subscribeSpy.mock.calls.map((call) => call[0].table);
    expect(tables).toEqual(["stock_movements", "products", "warehouses"]);
    for (const call of subscribeSpy.mock.calls) {
      expect(call[0].mode).toBe("invalidate");
      expect(call[0].queryKeys).toContainEqual(QUERY_KEYS.settlements);
    }
    const config = subscribeSpy.mock.calls[0][0];
    expect(config.table).toBe("stock_movements");
    expect(config.domain).toBe("inventory");
    expect(config.mode).toBe("invalidate");
    expect(config.queryKeys).toContainEqual(QUERY_KEYS.settlements);
  });
});
