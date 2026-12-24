import { describe, expect, it } from "vitest";
import {
  computeCurrencySettlement,
  documentTotalInBase,
  fromBase,
  paidInBase,
  toBase,
} from "../purchase-currency";

describe("purchase currency math", () => {
  it("converts both ways with 2dp rounding", () => {
    expect(toBase(100, 140)).toBe(14000);
    expect(fromBase(14000, 140)).toBe(100);
    expect(fromBase(1000, 0)).toBe(1000); // bad rate falls back to 1
  });

  it("totals foreign documents in base like the server (unit cost first)", () => {
    // 3 × 1.333 SAR @ 140.55 → unit 187.35 base → line 562.05
    expect(documentTotalInBase([{ quantity: 3, unitPrice: 1.333 }], 0, 140.55)).toBe(562.05);
    expect(documentTotalInBase([{ quantity: 2, unitPrice: 50 }], 10, 140)).toBe(12600);
  });

  it("snaps a full foreign payment to the exact base total (no phantom 0.01 due)", () => {
    const totalBase = 10000;
    const rate = 141.37;
    const fullInSar = fromBase(totalBase, rate); // 70.74
    expect(toBase(fullInSar, rate)).not.toBe(totalBase);
    expect(paidInBase(fullInSar, rate, totalBase)).toBe(totalBase);
    // a genuinely partial payment stays partial
    expect(paidInBase(50, rate, totalBase)).toBe(7068.5);
  });

  it("explains a base invoice paid partly in SAR", () => {
    const s = computeCurrencySettlement({
      baseCurrency: "YER",
      documentCurrency: "YER",
      documentRate: 1,
      totalBase: 100000,
      paidBase: 70000,
      legs: [
        {
          methodLabel: "نقدًا",
          currencyCode: "SAR",
          exchangeRate: 140,
          baseAmount: 70000,
          originalAmount: 500,
        },
      ],
    });
    expect(s.involvesForeign).toBe(true);
    expect(s.remainingBase).toBe(30000);
    expect(s.legs[0]).toMatchObject({ currency: "SAR", originalAmount: 500, baseAmount: 70000 });
    expect(s.byCurrency[0]).toMatchObject({
      currency: "SAR",
      paidOriginal: 500,
      remainingInCurrency: 214.29,
    });
  });

  it("expresses a USD document's remainder in USD and base", () => {
    const s = computeCurrencySettlement({
      baseCurrency: "YER",
      documentCurrency: "usd",
      documentRate: 530,
      totalBase: 53000,
      paidBase: 26500,
      legs: [{ methodLabel: "Cash", currencyCode: "USD", exchangeRate: 530, baseAmount: 26500 }],
    });
    expect(s.totalDocument).toBe(100);
    expect(s.remainingDocument).toBe(50);
    expect(s.legs[0].originalAmount).toBe(50);
  });

  it("does not flag pure base-currency invoices", () => {
    const s = computeCurrencySettlement({
      baseCurrency: "YER",
      totalBase: 500,
      paidBase: 500,
      legs: [{ methodLabel: "Cash", currencyCode: "YER", exchangeRate: 1, baseAmount: 500 }],
    });
    expect(s.involvesForeign).toBe(false);
    expect(s.remainingBase).toBe(0);
  });
});
