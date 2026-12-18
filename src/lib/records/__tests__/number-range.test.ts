import { describe, expect, it } from "vitest";
import { matchesNumberRange, parseNumberRange } from "../number-range";

describe("number range index", () => {
  it("supports greater than", () => {
    const idx = parseNumberRange({ op: "gt", from: "1000000" });
    expect(matchesNumberRange(1_500_000, idx)).toBe(true);
    expect(matchesNumberRange(1_000_000, idx)).toBe(false);
  });
  it("supports less than", () => {
    const idx = parseNumberRange({ op: "lt", to: "500" });
    expect(matchesNumberRange(499, idx)).toBe(true);
    expect(matchesNumberRange(500, idx)).toBe(false);
  });
  it("supports between inclusive and swapped bounds", () => {
    const idx = parseNumberRange({ op: "between", from: "900", to: "100" });
    expect(matchesNumberRange(100, idx)).toBe(true);
    expect(matchesNumberRange(901, idx)).toBe(false);
  });
  it("ignores empty values", () => {
    expect(parseNumberRange({ op: "gt" })).toBeNull();
    expect(matchesNumberRange(5, null)).toBe(true);
  });
});
