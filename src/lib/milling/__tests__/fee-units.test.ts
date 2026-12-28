import { describe, expect, it } from "vitest";
import { distributeFeeAmount, equivalentFeeBags, feeBagFactor } from "../fee-units";

describe("أجور الطحن بكيس 50 كجم", () => {
  it("كيس 50 كجم يُحتسب كيساً كاملاً", () => {
    expect(equivalentFeeBags(50, 50)).toBe(50);
  });
  it("كيسان 25 كجم = كيس 50 واحد", () => {
    expect(feeBagFactor(25)).toBe(0.5);
    expect(equivalentFeeBags(50, 25)).toBe(25);
  });
  it("كيس 10 كجم = خُمس كيس", () => {
    expect(equivalentFeeBags(10, 10)).toBe(2);
  });
  it("صنف بلا سعة معروفة يبقى كيساً كاملاً", () => {
    expect(equivalentFeeBags(7, null)).toBe(7);
  });
  it("توزيع المبلغ على الأصناف يطابق الإجمالي", () => {
    // أجر كيس 50 = 1000: 10 أكياس 50 + 10 أكياس 25 + 10 أكياس 10 = 10 + 5 + 2 = 17 كيس ⇒ 17000
    const rows = distributeFeeAmount(
      [
        { key: "a", billable: equivalentFeeBags(10, 50) },
        { key: "b", billable: equivalentFeeBags(10, 25) },
        { key: "c", billable: equivalentFeeBags(10, 10) },
      ],
      17000,
    );
    expect(rows.map((r) => r.amount)).toEqual([10000, 5000, 2000]);
    const odd = distributeFeeAmount(
      [
        { key: "a", billable: 1 },
        { key: "b", billable: 1 },
        { key: "c", billable: 1 },
      ],
      100,
    );
    expect(odd.reduce((s, r) => s + r.amount, 0)).toBe(100);
  });
});
