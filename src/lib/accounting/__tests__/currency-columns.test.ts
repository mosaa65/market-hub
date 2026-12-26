import { describe, expect, it } from "vitest";
import { aggregateForeignBalances, lineForeignCurrency } from "../currency-columns";

describe("lineForeignCurrency", () => {
  it("يعيد null للعملة الأساسية أو السطر بلا عملة", () => {
    expect(lineForeignCurrency({ currency_code: "yer", debit: 10 }, "YER")).toBeNull();
    expect(lineForeignCurrency({ currency_code: null, debit: 10 }, "YER")).toBeNull();
  });
  it("يعيد المبلغ الأصلي غير الموقَّع والسعر للعملة الأجنبية", () => {
    expect(
      lineForeignCurrency(
        {
          currency_code: "USD",
          original_debit: 0,
          original_credit: "100",
          exchange_rate: "530",
          credit: 53000,
        },
        "YER",
      ),
    ).toEqual({ currencyCode: "USD", originalAmount: 100, exchangeRate: 530 });
  });
  it("السعر غير الصالح يصبح null", () => {
    expect(
      lineForeignCurrency({ currency_code: "USD", original_debit: 5, exchange_rate: 0 }, "YER")
        ?.exchangeRate,
    ).toBeNull();
  });
});

describe("aggregateForeignBalances", () => {
  it("يجمع لكل حساب وعملة دون خلط العملات ويتجاهل الأساسية", () => {
    const map = aggregateForeignBalances(
      [
        { a: "1101", currency_code: "USD", original_debit: 100, debit: 53000 },
        { a: "1101", currency_code: "USD", original_credit: 40, credit: 21200 },
        { a: "1101", currency_code: "SAR", original_debit: 10, debit: 1400 },
        { a: "1101", currency_code: "YER", original_debit: 999, debit: 999 },
        { a: "1111", currency_code: "USD", original_debit: 5, debit: 2650 },
      ],
      "YER",
      (l) => l.a,
    );
    expect(map.get("1101")).toEqual([
      { currencyCode: "SAR", originalBalance: 10, baseBalance: 1400 },
      { currencyCode: "USD", originalBalance: 60, baseBalance: 31800 },
    ]);
    expect(map.get("1111")?.[0].originalBalance).toBe(5);
  });
  it("يسقط الحساب الذي تصفّر رصيده الأجنبي", () => {
    const map = aggregateForeignBalances(
      [
        { a: "x", currency_code: "USD", original_debit: 10, debit: 5300 },
        { a: "x", currency_code: "USD", original_credit: 10, credit: 5300 },
      ],
      "YER",
      (l) => l.a,
    );
    expect(map.has("x")).toBe(false);
  });
});
