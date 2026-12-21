import assert from "node:assert/strict";
import test from "node:test";
import { BusinessRuleError, ValidationError } from "../../../core/errors/domain-error";
import {
  convertLineAmounts,
  findPartyDefaultCurrency,
  resolveDocumentCurrency,
} from "./currency-wiring";

const baseDeps = {
  baseCurrency: "YER",
  date: "2026-01-01",
};

test("resolveDocumentCurrency defaults to the base currency with rate 1", async () => {
  const r = await resolveDocumentCurrency({
    ...baseDeps,
    requestedCurrency: null,
    partyDefaultCurrency: null,
    rateResolver: async () => 2650,
  });
  assert.deepEqual(r, { currencyCode: "YER", exchangeRate: 1, baseCurrencyCode: "YER" });
});

test("resolveDocumentCurrency uses the party default currency when none requested", async () => {
  let calledFrom = "";
  const r = await resolveDocumentCurrency({
    ...baseDeps,
    requestedCurrency: null,
    partyDefaultCurrency: "usd",
    rateResolver: async (from, to) => {
      calledFrom = `${from}->${to}`;
      return 2650;
    },
  });
  assert.equal(r.currencyCode, "USD");
  assert.equal(r.exchangeRate, 2650);
  assert.equal(calledFrom, "USD->YER");
});

test("resolveDocumentCurrency only accepts a submitted rate when it matches the server rate", async () => {
  const r = await resolveDocumentCurrency({
    ...baseDeps,
    requestedCurrency: "USD",
    requestedRate: 2700,
    partyDefaultCurrency: "YER",
    rateResolver: async () => 2700,
  });
  assert.equal(r.exchangeRate, 2700);
});

test("resolveDocumentCurrency rejects a client rate that differs from the server", async () => {
  await assert.rejects(
    () =>
      resolveDocumentCurrency({
        ...baseDeps,
        requestedCurrency: "USD",
        requestedRate: 2700,
        rateResolver: async () => 2650,
      }),
    BusinessRuleError,
  );
});

test("resolveDocumentCurrency rejects a malformed currency code", async () => {
  await assert.rejects(
    () =>
      resolveDocumentCurrency({
        ...baseDeps,
        requestedCurrency: "US",
        rateResolver: async () => 1,
      }),
    ValidationError,
  );
});

test("resolveDocumentCurrency throws BusinessRuleError when no rate can be resolved", async () => {
  await assert.rejects(
    () =>
      resolveDocumentCurrency({
        ...baseDeps,
        requestedCurrency: "EUR",
        rateResolver: async () => {
          throw new BusinessRuleError("no rate");
        },
      }),
    BusinessRuleError,
  );
});

test("convertLineAmounts converts original amounts to base with a frozen rate", () => {
  const result = convertLineAmounts(
    [
      { sku: "A", originalAmount: 100 },
      { sku: "B", originalAmount: 25 },
    ],
    2650,
  );
  assert.equal(result[0].baseAmount, 265000);
  assert.equal(result[1].baseAmount, 66250);
});

test("findPartyDefaultCurrency returns null when no id is supplied", async () => {
  const v = await findPartyDefaultCurrency(
    {
      query: async () => {
        throw new Error("should not query");
      },
    } as never,
    "customers",
    null,
  );
  assert.equal(v, null);
});

test("findPartyDefaultCurrency reads and uppercases the default currency", async () => {
  let usedTable = "";
  const tx = {
    query: async (sql: string) => {
      usedTable = sql;
      return { rows: [{ default_currency_code: "usd" }] };
    },
  };
  const v = await findPartyDefaultCurrency(tx as never, "suppliers", "s-1");
  assert.equal(v, "USD");
  assert.match(usedTable, /public\.suppliers/);
});
