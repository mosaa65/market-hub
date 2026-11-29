import { describe, it, expect, vi, beforeEach } from "vitest";
import { realtimeManager } from "@/domains/realtime";

vi.mock("react", () => ({
  default: {
    useEffect: (cb: () => any) => {
      cb();
    },
    useRef: (init: any) => ({ current: init }),
    useCallback: (fn: any) => fn,
  },
  useEffect: (cb: () => any) => {
    cb();
  },
  useRef: (init: any) => ({ current: init }),
  useCallback: (fn: any) => fn,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({
    setQueryData: vi.fn(),
    invalidateQueries: vi.fn().mockResolvedValue(undefined),
  }),
}));

import { useExpenseRealtime } from "./expenses-realtime";

describe("Expenses Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("subscribes to expense_entries in invalidate mode via RealtimeManager", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    useExpenseRealtime(true);

    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    expect(subscribeSpy.mock.calls[0][0].table).toBe("expense_entries");
    expect(subscribeSpy.mock.calls[0][0].mode).toBe("invalidate");
  });
});
