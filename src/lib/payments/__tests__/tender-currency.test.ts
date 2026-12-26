import { describe, expect, it } from "vitest";
import {
  resolveTenderCurrency,
  suggestTenderCurrency,
  tenderBaseAmount,
  tenderCurrencyBlockReason,
} from "../tender-currency";

describe("resolveTenderCurrency — عملة كل جزء دفع (E6)", () => {
  it("العملة الأساسية بسعر 1 دائماً حتى لو حمل السطر سعراً آخر", () => {
    expect(
      resolveTenderCurrency({ amount: "1500", currencyCode: "yer", exchangeRate: 3 }, "YER"),
    ).toEqual({
      ok: true,
      currencyCode: "YER",
      exchangeRate: 1,
      originalAmount: 1500,
      baseAmount: 1500,
      isForeign: false,
    });
  });

  it("العملة الأجنبية تُحوّل إلى الأساسية بالسعر المجمّد مع حفظ المبلغ الأصلي", () => {
    const resolved = resolveTenderCurrency(
      { amount: 100, currencyCode: "USD", exchangeRate: 530.5 },
      "YER",
    );
    expect(resolved).toMatchObject({
      ok: true,
      originalAmount: 100,
      baseAmount: 53050,
      isForeign: true,
    });
  });

  it("لا يفترض الأساسية عند غياب العملة", () => {
    expect(resolveTenderCurrency({ amount: 100, currencyCode: "" }, "YER")).toMatchObject({
      ok: false,
      issue: "missing_currency",
    });
  });

  it("لا يفترض سعر 1 لعملة أجنبية لم يصل سعرها", () => {
    expect(
      resolveTenderCurrency({ amount: 100, currencyCode: "USD", exchangeRate: null }, "YER"),
    ).toMatchObject({ ok: false, issue: "missing_rate" });
    expect(tenderBaseAmount({ amount: 100, currencyCode: "USD", exchangeRate: 0 }, "YER")).toBe(0);
  });
});

describe("suggestTenderCurrency", () => {
  it("البنك/المحفظة بعملته الثابتة، والصندوق بالأساسية", () => {
    expect(suggestTenderCurrency({ id: "b", currency_code: "usd" }, "YER")).toBe("USD");
    expect(suggestTenderCurrency({ id: "b", currency: "SAR" }, "YER")).toBe("SAR");
    expect(suggestTenderCurrency(null, "yer")).toBe("YER");
  });
});

describe("tenderCurrencyBlockReason — منع الإرسال", () => {
  it("يسمح بسطور مكتملة ويتجاهل الآجل والمبالغ الصفرية", () => {
    expect(
      tenderCurrencyBlockReason(
        [
          { amount: 100, currencyCode: "YER", isTender: true },
          { amount: 50, currencyCode: null, isTender: false },
          { amount: 0, currencyCode: null, isTender: true },
        ],
        "YER",
      ),
    ).toBeNull();
  });

  it("يمنع سطراً بلا عملة أو بلا سعر", () => {
    expect(
      tenderCurrencyBlockReason(
        [{ amount: 10, currencyCode: null, isTender: true, label: "نقدي" }],
        "YER",
      ),
    ).toContain("اختر عملة «نقدي»");
    expect(
      tenderCurrencyBlockReason(
        [{ amount: 10, currencyCode: "USD", isTender: true, label: "نقدي" }],
        "YER",
      ),
    ).toContain("لا يوجد سعر صرف");
  });

  it("يمنع عملة تخالف عملة الحساب البنكي الثابتة", () => {
    expect(
      tenderCurrencyBlockReason(
        [
          {
            amount: 10,
            currencyCode: "YER",
            isTender: true,
            label: "تحويل",
            fixedCurrencyVessel: { id: "bank", name_ar: "بنك الدولار", currency_code: "USD" },
          },
        ],
        "YER",
      ),
    ).toContain("«بنك الدولار» حسابه بعملة USD");
  });
});
