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

import { useMillingRealtime } from "./milling-realtime";

describe("Milling Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("subscribes to milling_service_documents and custody_ledger in invalidate mode", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    useMillingRealtime();

    expect(subscribeSpy).toHaveBeenCalledTimes(2);
    expect(subscribeSpy.mock.calls[0][0].table).toBe("milling_service_documents");
    expect(subscribeSpy.mock.calls[0][0].mode).toBe("invalidate");
    expect(subscribeSpy.mock.calls[1][0].table).toBe("custody_ledger");
    expect(subscribeSpy.mock.calls[1][0].mode).toBe("invalidate");
  });
});
