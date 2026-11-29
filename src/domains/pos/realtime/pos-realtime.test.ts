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

import { usePosRealtime, usePurchasePosRealtime } from "./pos-realtime";

describe("POS Realtime Contracts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should subscribe to products, customers, warehouses, inventory, settings in usePosRealtime", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    usePosRealtime({
      warehouseId: "wh-123",
    });

    // 5 channels expected: products, customers, warehouses, inventory, settings
    expect(subscribeSpy).toHaveBeenCalledTimes(5);
  });

  it("should subscribe to products, suppliers, warehouses, inventory in usePurchasePosRealtime", () => {
    const subscribeSpy = vi.spyOn(realtimeManager, "subscribe").mockReturnValue({
      id: "test_sub",
      channelKey: "test_key",
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    });

    usePurchasePosRealtime({
      warehouseId: "wh-456",
    });

    // 4 channels expected: products, suppliers, warehouses, inventory
    expect(subscribeSpy).toHaveBeenCalledTimes(4);
  });
});
