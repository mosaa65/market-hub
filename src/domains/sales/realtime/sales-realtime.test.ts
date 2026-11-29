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

import { useSalesRealtime } from "./sales-realtime";

describe("Sales Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("subscribes to sales_invoices and sales_returns with invalidate mode", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    useSalesRealtime();

    expect(subscribeSpy).toHaveBeenCalledTimes(2);
    expect(subscribeSpy.mock.calls[0][0].table).toBe("sales_invoices");
    expect(subscribeSpy.mock.calls[0][0].mode).toBe("invalidate");
    expect(subscribeSpy.mock.calls[1][0].table).toBe("sales_returns");
    expect(subscribeSpy.mock.calls[1][0].mode).toBe("invalidate");
  });
});
