import { describe, expect, it } from "vitest";
import {
  hydrateTreasuryLine,
  nextUnusedTreasuryCurrency,
  recomputeTreasuryLine,
  stripNonTreasuryCurrency,
  treasuryLinesIssue,
} from "../treasury-lines";
import type { OpeningLineDraft } from "../index";

const cash = (patch: Partial<OpeningLineDraft> = {}): OpeningLineDraft => ({
  section: "CASH",
  description: "الصندوق الرئيسي",
  amount: 0,
  cashbox_id: "cb-1",
  ...patch,
});

describe("E7 treasury opening lines", () => {
  it("computes base amount from original × rate for foreign currency", () => {
    const line = recomputeTreasuryLine(
      cash({ currency_code: "usd", exchange_rate: 2650, original_amount: 2000 }),
      "YER",
    );
    expect(line.currency_code).toBe("USD");
    expect(line.amount).toBe(5_300_000);
    expect(line.original_amount).toBe(2000);
  });

  it("forces rate 1 for base currency", () => {
    const line = recomputeTreasuryLine(
      cash({ currency_code: "YER", exchange_rate: 7, original_amount: 5_000_000 }),
      "YER",
    );
    expect(line.exchange_rate).toBe(1);
    expect(line.amount).toBe(5_000_000);
  });

  it("never assumes rate 1 for a foreign currency without a rate", () => {
    const line = recomputeTreasuryLine(cash({ currency_code: "USD", original_amount: 100 }), "YER");
    expect(line.amount).toBe(0);
    expect(treasuryLinesIssue([line], { baseCurrency: "YER" })?.message).toMatch(/سعر صرف USD/);
  });

  it("hydrates legacy currency-less vessel lines as explicit base currency", () => {
    const line = hydrateTreasuryLine(cash({ amount: 900 }), "SAR");
    expect(line).toMatchObject({
      currency_code: "SAR",
      exchange_rate: 1,
      original_amount: 900,
      amount: 900,
    });
  });

  it("allows two currencies on one cashbox but rejects duplicates", () => {
    const yer = recomputeTreasuryLine(
      cash({ currency_code: "YER", original_amount: 5_000_000 }),
      "YER",
    );
    const usd = recomputeTreasuryLine(
      cash({ currency_code: "USD", exchange_rate: 2650, original_amount: 2000 }),
      "YER",
    );
    expect(treasuryLinesIssue([yer, usd], { baseCurrency: "YER" })).toBeNull();
    const issue = treasuryLinesIssue([yer, usd, { ...usd }], { baseCurrency: "YER" });
    expect(issue?.index).toBe(2);
    expect(issue?.message).toMatch(/مكرر/);
  });

  it("requires a currency on vessel lines", () => {
    expect(treasuryLinesIssue([cash({ amount: 10 })], { baseCurrency: "YER" })?.message).toMatch(
      /اختر عملة/,
    );
  });

  it("rejects a bank line whose currency differs from the account's fixed currency", () => {
    const line = recomputeTreasuryLine(
      {
        section: "BANK",
        description: "بنك",
        amount: 0,
        bank_account_id: "b-1",
        currency_code: "YER",
        original_amount: 10,
      },
      "YER",
    );
    const bankById = new Map([["b-1", { id: "b-1", name_ar: "بنك", currency_code: "USD" }]]);
    expect(treasuryLinesIssue([line], { baseCurrency: "YER", bankById })?.message).toMatch(/USD/);
  });

  it("suggests the next unused currency per cashbox, base first", () => {
    const lines = [cash({ currency_code: "YER" })];
    expect(nextUnusedTreasuryCurrency(lines, "cashbox:cb-1", ["YER", "USD", "SAR"], "YER")).toBe(
      "USD",
    );
    expect(nextUnusedTreasuryCurrency(lines, "cashbox:cb-2", ["USD"], "YER")).toBe("YER");
  });

  it("strips currency fields from non-vessel lines", () => {
    const line = stripNonTreasuryCurrency({
      section: "RECEIVABLE",
      description: "عميل",
      amount: 5,
      currency_code: "USD",
      exchange_rate: 2,
      original_amount: 2.5,
    });
    expect(line.currency_code).toBeNull();
    expect(line.exchange_rate).toBeNull();
    expect(line.original_amount).toBeNull();
  });
});
