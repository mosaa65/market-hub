import { describe, expect, it } from "vitest";
import {
  buildStagnantSignalAlerts,
  buildStockSignalAlerts,
  classifyStockRows,
  parseStockSignalsPayload,
} from "../stock-signals";

const opts = {
  isAr: true,
  formatNum: (n: number) => String(n),
  toDay: (v: string | null | undefined) => (v ? v.slice(0, 10) : undefined),
};

describe("parseStockSignalsPayload", () => {
  it("reads counts and lists from the RPC JSON", () => {
    const p = parseStockSignalsPayload({
      counts: { negative: 2, out: "3", low: 4, stagnant: 1, tracked: 50 },
      limit: 150,
      items: [{ id: "p1", qty: -1, kind: "negative" }],
      stagnant: [],
    });
    expect(p?.counts).toEqual({ negative: 2, out: 3, low: 4, stagnant: 1, tracked: 50 });
    expect(p?.items).toHaveLength(1);
  });

  it("rejects malformed payloads so the fallback runs", () => {
    expect(parseStockSignalsPayload(null)).toBeNull();
    expect(parseStockSignalsPayload({ counts: {} })).toBeNull();
  });
});

describe("buildStockSignalAlerts", () => {
  it("maps each kind with quantity, min stock and purchase links", () => {
    const alerts = buildStockSignalAlerts(
      [
        { id: "n", name_ar: "سكر", qty: -4, min_stock: 10, kind: "negative", last_activity: "2027-01-01T10:00:00Z" },
        { id: "o", name_ar: "أرز", qty: 0, min_stock: 5, kind: "out" },
        { id: "l", name_ar: "زيت", qty: 3, min_stock: 10, kind: "low", sku: "OIL" },
      ],
      opts,
    );
    expect(alerts.map((a) => a.id)).toEqual(["neg-n", "out-o", "low-l"]);
    expect(alerts[0]).toMatchObject({ kind: "negative", severity: "danger", quantity: -4, date: "2027-01-01" });
    expect(alerts[0].actionSearch).toEqual({ productId: "n" });
    expect(alerts[2]).toMatchObject({ severity: "warn", sku: "OIL", minStock: 10, actionUrl: "/inventory" });
  });

  it("builds stagnant alerts from server idle days", () => {
    const [a] = buildStagnantSignalAlerts([{ id: "s", name_ar: "قديم", qty: 7, idle_days: 120 }], opts);
    expect(a).toMatchObject({ id: "stagnant-s", kind: "stagnant", severity: "warn", days: 120 });
  });
});

describe("classifyStockRows (fallback)", () => {
  it("classifies, counts everything and caps each list", () => {
    const products = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name_ar: `p${i}`, min_stock: 10 }));
    const stock = new Map([
      ["p0", { qty: -2 }],
      ["p1", { qty: 0 }],
      ["p2", { qty: 4 }],
      ["p3", { qty: 2 }],
      ["p4", { qty: 50 }],
    ]);
    const { rows, counts } = classifyStockRows(products, stock, 1);
    // p5 has no inventory row → out of stock.
    expect(counts).toEqual({ negative: 1, out: 2, low: 2, tracked: 6 });
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.kind === "low")?.id).toBe("p3");
  });
});
