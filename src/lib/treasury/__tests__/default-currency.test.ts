import { describe, expect, it } from "vitest";
import {
  fillCurrencyField,
  fillInvoicePaymentCurrencies,
  fillTenderCurrencies,
  fillTransferCurrencies,
} from "@/lib/api/default-currency";

describe("default currency for cash movements", () => {
  it("fills an empty voucher currency with the base currency at rate 1", () => {
    expect(
      fillCurrencyField({ amount: 100, currencyCode: null, exchangeRate: null }, "YER"),
    ).toEqual({
      amount: 100,
      currencyCode: "YER",
      exchangeRate: 1,
    });
    expect(fillCurrencyField({ amount: 100 }, "YER")).toMatchObject({
      currencyCode: "YER",
      exchangeRate: 1,
    });
    expect(fillCurrencyField({ amount: 100, currencyCode: "  " }, "YER").currencyCode).toBe("YER");
  });

  it("never overrides a currency the user picked", () => {
    const dto = { amount: 100, currencyCode: "SAR", exchangeRate: 140 };
    expect(fillCurrencyField(dto, "YER")).toBe(dto);
  });

  it("fills split tenders without a currency and keeps chosen ones", () => {
    const out = fillTenderCurrencies(
      [
        { amount: 50, currencyCode: null, originalAmount: 10 },
        { amount: 70, currencyCode: "USD", exchangeRate: 530, originalAmount: 0.13 },
      ],
      "YER",
    );
    expect(out?.[0]).toMatchObject({ currencyCode: "YER", exchangeRate: 1, originalAmount: 50 });
    expect(out?.[1]).toMatchObject({ currencyCode: "USD", exchangeRate: 530 });
  });

  it("fills direct sale payment currency only when asked and paid into a vessel", () => {
    const sale = { paid: 100, cashboxId: "c1", paymentMethod: "cash", paymentCurrencyCode: null };
    expect(fillInvoicePaymentCurrencies(sale, "YER", { fillDirect: true })).toMatchObject({
      paymentCurrencyCode: "YER",
      paymentExchangeRate: 1,
    });
    expect(fillInvoicePaymentCurrencies(sale, "YER").paymentCurrencyCode).toBeNull();
    expect(
      fillInvoicePaymentCurrencies({ ...sale, paid: 0 }, "YER", { fillDirect: true })
        .paymentCurrencyCode,
    ).toBeNull();
  });

  it("fills empty transfer currencies", () => {
    expect(
      fillTransferCurrencies({ amount: 1, fromCurrencyCode: "", toCurrencyCode: "USD" }, "YER"),
    ).toEqual({
      amount: 1,
      fromCurrencyCode: "YER",
      toCurrencyCode: "USD",
    });
  });
});
