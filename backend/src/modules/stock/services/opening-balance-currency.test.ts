import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeAndBalanceOpeningLines,
  type OpeningBalanceLineInput,
} from "./opening-balance-lines";

// ─── M4: الأرصدة الافتتاحية للخزينة متعددة العملات ───

test("M4: cash line requires an explicit currency", () => {
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines([
        {
          section: "CASH",
          cashboxId: "cb-1",
          amount: 5000000,
          description: "صندوق رئيسي",
        },
      ]),
    /require a currency/,
  );
});

test("M4: cash line with currency carries rate and original amount", () => {
  const lines = normalizeAndBalanceOpeningLines([
    {
      section: "CASH",
      cashboxId: "cb-1",
      amount: 5300000,
      currencyCode: "USD",
      exchangeRate: 2650,
      originalAmount: 2000,
      description: "صندوق رئيسي — دولار",
    },
    {
      section: "CASH",
      cashboxId: "cb-1",
      amount: 5000000,
      currencyCode: "YER",
      description: "صندوق رئيسي — ريال",
    },
  ] as unknown[]);

  const usd = (lines as OpeningBalanceLineInput[]).find((l) => l.currency_code === "USD");
  assert.equal(usd?.exchange_rate, 2650);
  assert.equal(usd?.original_amount, 2000);
  const yer = (lines as OpeningBalanceLineInput[]).find((l) => l.currency_code === "YER");
  assert.equal(yer?.exchange_rate, 1);
  assert.equal(yer?.original_amount, 5000000);
  // سطر رأس المال الموازن أُضيف تلقائياً بلا عملة
  const capital = (lines as OpeningBalanceLineInput[]).find((l) => l.section === "CAPITAL");
  assert.equal(capital?.currency_code, null);
});

test("M4: currency fields are rejected on non-cash sections", () => {
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines([
        {
          section: "RECEIVABLE",
          customerId: "c-1",
          amount: 1000,
          currencyCode: "USD",
          description: "مديونية عميل",
        },
      ]),
    /only valid on cash\/bank lines/,
  );
});

test("M4: non-cash line without currency passes unchanged", () => {
  const lines = normalizeAndBalanceOpeningLines([
    {
      section: "RECEIVABLE",
      customerId: "c-1",
      amount: 1000,
      description: "مديونية عميل",
    },
  ] as unknown[]);
  const line = (lines as OpeningBalanceLineInput[])[0];
  assert.equal(line.currency_code, null);
  assert.equal(line.exchange_rate, null);
  assert.equal(line.original_amount, null);
});
