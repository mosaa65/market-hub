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
  const lines = normalizeAndBalanceOpeningLines(
    [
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
    ] as unknown[],
    "YER",
  );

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
test("H-7: foreign currency opening line without an explicit exchange rate is rejected (no silent 1)", () => {
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines(
        [
          {
            section: "CASH",
            cashboxId: "cb-1",
            amount: 100000,
            currencyCode: "USD",
            description: "دولار بلا سعر",
          },
        ] as unknown[],
        "YER",
      ),
    /requires an explicit positive exchange rate/,
  );
  // بلا معرفة العملة الأساسية أيضاً لا يُفترض سعر 1 صامتاً.
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines([
        {
          section: "CASH",
          cashboxId: "cb-1",
          amount: 100000,
          currencyCode: "USD",
          description: "دولار بلا سعر",
        },
      ] as unknown[]),
    /requires an explicit positive exchange rate/,
  );
});

test("H-7: base currency line requires rate 1 and an explicit non-1 rate is rejected", () => {
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines(
        [
          {
            section: "CASH",
            cashboxId: "cb-1",
            amount: 5000000,
            currencyCode: "YER",
            exchangeRate: 2,
            description: "أساسية بسعر خاطئ",
          },
        ] as unknown[],
        "YER",
      ),
    /must use exchange rate 1/,
  );
  // بلا معرفة العملة الأساسية: عملة بلا سعر تُرفض أيضاً (لا افتراض 1).
  assert.throws(
    () =>
      normalizeAndBalanceOpeningLines([
        {
          section: "CASH",
          cashboxId: "cb-1",
          amount: 5000000,
          currencyCode: "YER",
          description: "بلا سعر",
        },
      ] as unknown[]),
    /requires an explicit positive exchange rate/,
  );
});
