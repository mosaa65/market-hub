import { describe, it, expect } from "vitest";
import { formatAmountNumber, hasRealFraction } from "@/lib/format-preferences";
import { moneyCell } from "@/lib/format";
describe("precision", () => {
  it("formats", () => {
    expect(formatAmountNumber(2000)).toBe("2,000");
    expect(formatAmountNumber(2000.34568)).toBe("2,000.34568");
    expect(formatAmountNumber(12.5)).toBe("12.50");
    expect(formatAmountNumber(0.1 + 0.2)).toBe("0.30");
    expect(formatAmountNumber(0.000333333)).toBe("0.000333333");
    expect(formatAmountNumber(-1234.123456789)).toBe("-1,234.123456789");
    expect(formatAmountNumber("1500.000000000")).toBe("1,500");
    expect(hasRealFraction(5000)).toBe(false);
    expect(moneyCell(1234567.5)).toContain("1,234,567.50");
  });
});
