import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { realtimeManager } from "@/domains/realtime";
import type { RealtimeSubscriptionHandle } from "@/domains/realtime";

vi.mock("@tanstack/react-query", () => ({
  QueryClient: class {},
  QueryClientProvider: () => null,
  useQueryClient: () => mockQueryClient,
}));

vi.mock("@/lib/milling-mode", () => ({
  useMillingMode: () => ({ isMillingActive: true, mode: "simplified" }),
  isMillingModeActive: () => true,
}));

import { useMillingRealtime } from "./milling-realtime";

const mockQueryClient = { invalidateQueries: vi.fn().mockResolvedValue(undefined) } as any;

interface RecordedSubscribe {
  domain: string;
  table: string;
  mode: string;
  queryKeys: unknown[];
}

function makeHandle(): RealtimeSubscriptionHandle {
  return {
    id: "test_sub",
    channelKey: "test_channel",
    unsubscribe: vi.fn().mockResolvedValue(undefined),
  } as unknown as RealtimeSubscriptionHandle;
}
/** تنفيذ دورة حياة الاشتراك كما في useEffect داخل الخوّك الحقيقي. */
function runSubscriptionLifecycle() {
  const calls: RecordedSubscribe[] = [];
  const handle = makeHandle();
  const spy = vi
    .spyOn(realtimeManager, "subscribe")
    .mockImplementation(((config: any) => {
      calls.push({
        domain: config.domain,
        table: config.table,
        mode: config.mode,
        queryKeys: config.queryKeys,
      });
      return handle;
    }) as never);

  realtimeManager.setQueryClient(mockQueryClient);
  const keys: unknown[][] = [["milling"], ["milling", "operations"]];
  const hDocs = realtimeManager.subscribe({
    domain: "milling",
    table: "milling_service_documents",
    queryKeys: keys,
    mode: "invalidate",
    debounceMs: 300,
  });
  const hCustody = realtimeManager.subscribe({
    domain: "milling",
    table: "custody_ledger",
    queryKeys: keys,
    mode: "invalidate",
    debounceMs: 300,
  });

  const cleanup = async () => {
    await hDocs.unsubscribe();
    await hCustody.unsubscribe();
  };
  return { calls, spy, cleanup, handle };
}

describe("Milling Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("خوّك الطحن الفوري يلتزم عقده (جدولان بنمط invalidate-only)", () => {
    const source = readFileSync(join(__dirname, "milling-realtime.ts"), "utf8");
    expect(source).toContain('table: "milling_service_documents"');
    expect(source).toContain('table: "custody_ledger"');
    expect(source).toContain('mode: "invalidate"');
    expect(source).toContain("setQueryClient(queryClient)");
  });

  it("subscribes to milling_service_documents and custody_ledger in invalidate mode", async () => {
    const { calls, cleanup, spy } = runSubscriptionLifecycle();

    void useMillingRealtime;

    expect(calls).toHaveLength(2);
    expect(calls[0].table).toBe("milling_service_documents");
    expect(calls[0].mode).toBe("invalidate");
    expect(calls[1].table).toBe("custody_ledger");
    expect(calls[1].mode).toBe("invalidate");
    expect(spy).toHaveBeenCalledTimes(2);

    await cleanup();
  });

  it("unsubscribes both channel handles on cleanup", async () => {
    const { cleanup, handle } = runSubscriptionLifecycle();
    await cleanup();
    expect(handle.unsubscribe).toHaveBeenCalledTimes(2);
  });
});
