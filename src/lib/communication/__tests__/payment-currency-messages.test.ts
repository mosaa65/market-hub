import { describe, expect, it } from "vitest";
import { buildUnifiedContext, renderMessage } from "@/lib/communication";
import {
  commonLegCurrency,
  legsBaseTotal,
  legsFromPrintPayments,
  normalizePaymentLegs,
} from "@/components/communication/operation-success-payment";

const digits = (text: string) => text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const plain = (text: string) => digits(text).replace(/[\u2066-\u2069\u200e\u200f]/g, "");

describe("normalizePaymentLegs", () => {
  it("keeps a USD payment on a YER invoice in USD with the base equivalent", () => {
    const [leg] = normalizePaymentLegs({
      legs: [
        {
          method: "cash",
          amount: 53000,
          currencyCode: "USD",
          originalAmount: 100,
          exchangeRate: 530,
        },
      ],
      documentCurrency: "YER",
      baseCurrency: "YER",
    });
    expect(leg.isForeign).toBe(true);
    expect(leg.currencyCode).toBe("USD");
    expect(leg.paidAmount).toBe(100);
    expect(leg.documentAmount).toBe(53000);
    expect(leg.baseAmount).toBe(53000);
  });

  it("derives the original amount from rates when only the document amount is known", () => {
    const [leg] = normalizePaymentLegs({
      legs: [{ method: "cash", amount: 28000, currencyCode: "SAR", exchangeRate: 140 }],
      documentCurrency: "YER",
      baseCurrency: "YER",
    });
    expect(leg.paidAmount).toBe(200);
    expect(leg.baseAmount).toBe(28000);
  });

  it("handles a foreign-currency document paid in its own currency", () => {
    const [leg] = normalizePaymentLegs({
      legs: [{ method: "bank_transfer", amount: 250, currencyCode: "USD" }],
      documentCurrency: "USD",
      baseCurrency: "YER",
      documentRate: 530,
    });
    expect(leg.isForeign).toBe(false);
    expect(leg.paidAmount).toBe(250);
    expect(leg.rate).toBe(530);
    expect(leg.baseAmount).toBe(132500);
  });

  it("drops zero legs, reports mixed currencies and totals the base equivalent", () => {
    const legs = normalizePaymentLegs({
      legs: [
        { method: "cash", amount: 10000 },
        { method: "card", amount: 0 },
        {
          method: "cash",
          amount: 26500,
          currencyCode: "USD",
          originalAmount: 50,
          exchangeRate: 530,
        },
      ],
      documentCurrency: "YER",
      baseCurrency: "YER",
    });
    expect(legs).toHaveLength(2);
    expect(commonLegCurrency(legs)).toBeNull();
    expect(legsBaseTotal(legs)).toBe(36500);
  });

  it("maps printed payment lines unchanged", () => {
    const legs = legsFromPrintPayments([
      {
        method: "نقداً",
        amount: 5300,
        currencyCode: "USD",
        originalAmount: 10,
        exchangeRate: 530,
        account: "الصندوق",
      },
    ]);
    expect(legs?.[0]).toMatchObject({
      amount: 5300,
      currencyCode: "USD",
      originalAmount: 10,
      account: "الصندوق",
    });
    expect(legsFromPrintPayments([])).toBeNull();
  });
});

describe("invoice message with foreign-currency payment", () => {
  it("states the real paid currency, rate and base equivalent", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_created",
      customer: { id: "c1", name: "أحمد", phone: "777000000", balance: 0 },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-1",
        date: "2026-12-30",
        subtotal: 53000,
        total: 53000,
        paid: 53000,
        remaining: 0,
        currencyCode: "YER",
        baseCurrencyCode: "YER",
        payments: [
          {
            method: "cash",
            amount: 53000,
            currencyCode: "USD",
            originalAmount: 100,
            exchangeRate: 530,
          },
        ],
      },
      payment: { receiptNumber: "INV-1", date: "2026-12-30", amount: 53000, method: "cash" },
      language: "ar",
    });
    const text = plain(renderMessage(ctx).text);
    expect(text).toContain("دُفع بعملة");
    expect(text).toContain("100");
    expect(text).toContain("1 USD");
    expect(text).toContain("530");
  });

  it("lists every leg of a split payment", () => {
    const ctx = buildUnifiedContext({
      event: "invoice_created",
      customer: { id: "c1", name: "أحمد", phone: "777000000", balance: 0 },
      invoice: {
        id: "i1",
        invoiceNumber: "INV-2",
        date: "2026-12-30",
        subtotal: 36500,
        total: 36500,
        paid: 36500,
        remaining: 0,
        currencyCode: "YER",
        baseCurrencyCode: "YER",
        payments: [
          { method: "cash", amount: 10000 },
          {
            method: "cash",
            amount: 26500,
            currencyCode: "USD",
            originalAmount: 50,
            exchangeRate: 530,
          },
        ],
      },
      payment: { receiptNumber: "INV-2", date: "2026-12-30", amount: 36500, method: "split" },
      language: "ar",
    });
    const text = plain(renderMessage(ctx).text);
    expect(text).toContain("تفاصيل الدفع");
    expect(text).toContain("دفع متعدد");
    expect(text).toContain("10,000");
    expect(text).toContain("50");
  });
});

describe("receipt and supplier voucher messages", () => {
  it("shows a USD receipt in USD with its base equivalent", () => {
    const ctx = buildUnifiedContext({
      event: "payment_received",
      customer: { id: "c1", name: "أحمد", phone: "777000000", balance: 10000 },
      payment: {
        receiptNumber: "REC-1",
        date: "2026-12-30",
        amount: 100,
        method: "cash",
        remainingBalance: 10000,
        currencyCode: "USD",
        exchangeRate: 530,
        baseCurrencyCode: "YER",
      },
      language: "ar",
    });
    const text = plain(renderMessage(ctx).text);
    expect(text).toContain("$");
    expect(text).toContain("53,000");
  });

  it("keeps the supplier balance in the base currency for a USD voucher", () => {
    const ctx = buildUnifiedContext({
      event: "supplier_payment_voucher",
      customer: { id: "s1", name: "مؤسسة النور", phone: "777000000", balance: 106000 },
      payment: {
        receiptNumber: "PV-1",
        date: "2026-12-30",
        amount: 200,
        method: "cash",
        currencyCode: "USD",
        exchangeRate: 530,
        baseCurrencyCode: "YER",
      },
      language: "ar",
    });
    const text = plain(renderMessage(ctx).text);
    expect(text).toContain("106,000");
    expect(text).not.toMatch(/\$\s*106,000|106,000\s*\$/);
    expect(text).toContain("≈");
  });
});
