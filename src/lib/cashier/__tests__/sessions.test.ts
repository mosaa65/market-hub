import { describe, expect, it } from "vitest";
import {
  buildClosingCounts,
  buildOpeningFloats,
  normalizeSession,
  sessionCurrencies,
  summarizeVariances,
  varianceKind,
} from "../sessions";

describe("E8 cashier session rules", () => {
  it("builds opening floats per unique currency", () => {
    const res = buildOpeningFloats([
      { currencyCode: "yer", amount: "50000" },
      { currencyCode: "USD", amount: 100 },
    ]);
    expect(res).toEqual({
      ok: true,
      floats: [
        { currencyCode: "YER", amount: 50000 },
        { currencyCode: "USD", amount: 100 },
      ],
    });
  });

  it("rejects duplicate or missing currencies in the float", () => {
    expect(
      buildOpeningFloats([
        { currencyCode: "USD", amount: 1 },
        { currencyCode: "usd", amount: 2 },
      ]).ok,
    ).toBe(false);
    expect(buildOpeningFloats([{ currencyCode: null, amount: 1 }]).ok).toBe(false);
    expect(buildOpeningFloats([]).ok).toBe(false);
  });

  it("accepts a zero float (empty cashbox)", () => {
    expect(buildOpeningFloats([{ currencyCode: "YER", amount: "" }])).toEqual({
      ok: true,
      floats: [{ currencyCode: "YER", amount: 0 }],
    });
  });

  it("requires an explicit count for every session currency — blank is not zero", () => {
    const res = buildClosingCounts(
      ["YER", "USD"],
      [
        { currencyCode: "YER", amount: 1000 },
        { currencyCode: "USD", amount: "" },
      ],
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/USD/);
    const ok = buildClosingCounts(
      ["YER", "USD"],
      [
        { currencyCode: "YER", amount: 1000 },
        { currencyCode: "USD", amount: 0 },
      ],
    );
    expect(ok).toEqual({
      ok: true,
      counts: [
        { currencyCode: "YER", countedQty: 1000 },
        { currencyCode: "USD", countedQty: 0 },
      ],
    });
  });

  it("classifies variances per currency without summing currencies", () => {
    expect(varianceKind(-0.001)).toBe("balanced");
    expect(varianceKind(-5)).toBe("shortage");
    expect(varianceKind(3)).toBe("overage");
    const summary = summarizeVariances([
      { currency_code: "YER", expected: 100, counted: 90, variance: -10 },
      { currency_code: "USD", expected: 10, counted: 12, variance: 2 },
      { currency_code: "SAR", expected: 5, counted: 5, variance: 0 },
    ]);
    expect(summary).toEqual({ balanced: false, shortages: ["YER"], overages: ["USD"] });
  });

  it("normalizes numeric strings from the database and orders base currency first", () => {
    const s = normalizeSession({
      id: "s1",
      status: "OPEN",
      lines: [
        { currency_code: "USD", opening_float: "100.5", counted_qty: null },
        { currency_code: "YER ", opening_float: "2000", counted_qty: "1999" },
      ],
      variances: [],
    });
    expect(s.lines[0].opening_float).toBe(100.5);
    expect(s.lines[1]).toEqual({ currency_code: "YER", opening_float: 2000, counted_qty: 1999 });
    expect(sessionCurrencies(s, "YER")).toEqual(["YER", "USD"]);
  });
});
