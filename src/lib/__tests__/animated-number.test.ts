import { describe, expect, it } from "vitest";
import { formatNumericParts, parseNumericText } from "../animated-number";

describe("parseNumericText", () => {
  it("parses grouped decimals and keeps prefix/suffix", () => {
    const p = parseNumericText("12,500.75 ر.ي")!;
    expect(p.value).toBe(12500.75);
    expect(p.decimals).toBe(2);
    expect(formatNumericParts(p, p.value)).toBe("12,500.75 ر.ي");
    expect(formatNumericParts(p, 1234.5)).toBe("1,234.50 ر.ي");
  });

  it("handles Arabic-Indic digits, percent and negatives", () => {
    const p = parseNumericText("٣٤ فاتورة")!;
    expect(p.value).toBe(34);
    expect(formatNumericParts(p, 7)).toBe("٧ فاتورة");
    expect(parseNumericText("75%")!.value).toBe(75);
    const n = parseNumericText("-1,200")!;
    expect(n.value).toBe(-1200);
    expect(formatNumericParts(n, -50)).toBe("-50");
    expect(formatNumericParts(n, 0)).toBe("0");
  });

  it("refuses text that is not a single amount", () => {
    for (const t of ["", "—", "2026-12-01", "10:30", "3 / 5", "INV-0012", "0012", "v2", "نشط"]) {
      expect(parseNumericText(t)).toBeNull();
    }
  });
});
