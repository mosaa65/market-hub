import { describe, expect, it } from "vitest";
import { computeProfit, formatPct, profitTone } from "./profit";

describe("computeProfit", () => {
  it("computes profit, margin on sale and markup on cost", () => {
    const r = computeProfit(125, 100);
    expect(r.profit).toBe(25);
    expect(r.marginPct).toBeCloseTo(20);
    expect(r.markupPct).toBeCloseTo(25);
  });

  it("reports a loss with a negative margin", () => {
    const r = computeProfit(90, 100);
    expect(r.profit).toBe(-10);
    expect(profitTone(r.marginPct)).toBe("loss");
  });

  it("has no margin without revenue and no markup without cost", () => {
    expect(computeProfit(0, 10).marginPct).toBeNull();
    expect(computeProfit(50, 0).markupPct).toBeNull();
  });

  it("classifies thin and healthy margins", () => {
    expect(profitTone(5)).toBe("thin");
    expect(profitTone(20)).toBe("healthy");
    expect(profitTone(null)).toBe("none");
  });

  it("formats percentages with one decimal", () => {
    expect(formatPct(12.345)).toBe("12.3%");
    expect(formatPct(null)).toBe("—");
  });
});
