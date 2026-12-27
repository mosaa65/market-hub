import { describe, expect, it } from "vitest";
import {
  computeCurrencyBalances,
  currencyBalanceEntries,
  resolveMovementOriginal,
} from "../currency-balances";

const RATE = 500; // 1 USD = 500 YER

describe("computeCurrencyBalances — إشارة رصيد العملة (C3)", () => {
  it("وارد 1,000$ وصادر 400$ يعطي 600$ لا 1,400$", () => {
    const rows = computeCurrencyBalances(
      [
        {
          debit: 1000 * RATE,
          credit: 0,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 1000,
        },
        {
          debit: 0,
          credit: 400 * RATE,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 400,
        },
      ],
      "YER",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].currencyCode).toBe("USD");
    expect(rows[0].originalBalance).toBe(600);
    expect(rows[0].originalInflow).toBe(1000);
    expect(rows[0].originalOutflow).toBe(400);
    expect(rows[0].baseBalance).toBe(600 * RATE);
  });

  it("المبلغ الأصلي السالب المخزَّن لا يقلب الإشارة", () => {
    const [row] = computeCurrencyBalances(
      [
        {
          debit: 0,
          credit: 100 * RATE,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: -100,
        },
      ],
      "YER",
    );
    expect(row.originalBalance).toBe(-100);
  });

  it("لا يجمع مبالغ أصلية لعملتين مختلفتين", () => {
    const rows = computeCurrencyBalances(
      [
        {
          debit: 200 * RATE,
          credit: 0,
          currencyCode: "usd",
          exchangeRate: RATE,
          originalAmount: 200,
        },
        {
          debit: 300 * 140,
          credit: 0,
          currencyCode: "SAR",
          exchangeRate: 140,
          originalAmount: 300,
        },
        { debit: 5000, credit: 0, currencyCode: "YER", exchangeRate: 1, originalAmount: 5000 },
      ],
      "YER",
    );
    expect(rows.map((r) => [r.currencyCode, r.originalBalance])).toEqual([
      ["YER", 5000],
      ["SAR", 300],
      ["USD", 200],
    ]);
  });

  it("الحركة بلا عملة تُحسب على العملة الأساسية للشركة لا على YER ثابتة", () => {
    const rows = computeCurrencyBalances([{ debit: 50, credit: 0 }], "SAR");
    expect(rows).toEqual([
      expect.objectContaining({ currencyCode: "SAR", originalBalance: 50, baseBalance: 50 }),
    ]);
  });

  it("يشتق المبلغ الأصلي من السعر عند غيابه", () => {
    const [row] = computeCurrencyBalances(
      [{ debit: 250 * RATE, credit: 0, currencyCode: "USD", exchangeRate: RATE }],
      "YER",
    );
    expect(row.originalBalance).toBe(250);
  });

  it("عملة أجنبية بلا مبلغ أصلي ولا سعر تُحسب أساسية بدل اختراع مبلغ أجنبي", () => {
    const rows = computeCurrencyBalances(
      [{ debit: 1000, credit: 0, currencyCode: "USD", exchangeRate: null, originalAmount: null }],
      "YER",
    );
    expect(rows).toEqual([expect.objectContaining({ currencyCode: "YER", originalBalance: 1000 })]);
  });

  it("يُسقط العملات ذات الرصيد الصفري والحركات الصفرية", () => {
    const rows = computeCurrencyBalances(
      [
        {
          debit: 100 * RATE,
          credit: 0,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 100,
        },
        {
          debit: 0,
          credit: 100 * RATE,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 100,
        },
        { debit: 0, credit: 0, currencyCode: "SAR", originalAmount: 10 },
      ],
      "YER",
    );
    expect(rows).toEqual([]);
  });

  it("currencyBalanceEntries يعيد الشكل الذي تعرضه البطاقات", () => {
    const entries = currencyBalanceEntries(
      [
        {
          debit: 1000 * RATE,
          credit: 0,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 1000,
        },
        {
          debit: 0,
          credit: 400 * RATE,
          currencyCode: "USD",
          exchangeRate: RATE,
          originalAmount: 400,
        },
      ],
      "YER",
    );
    expect(entries).toEqual([["USD", 600]]);
  });
});

describe("resolveMovementOriginal", () => {
  it("يستخدم المبلغ الأصلي بقيمته المطلقة", () => {
    expect(
      resolveMovementOriginal(
        { debit: 0, credit: 500, currencyCode: "USD", originalAmount: -1 },
        "YER",
      ),
    ).toEqual({ currencyCode: "USD", originalAbs: 1 });
  });
});
