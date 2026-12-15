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

    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    const config = subscribeSpy.mock.calls[0][0];
    expect(config.table).toBe("stock_movements");
    expect(config.domain).toBe("inventory");
    expect(config.mode).toBe("invalidate");
    expect(config.queryKeys).toContainEqual(QUERY_KEYS.settlements);
  });
});
