import assert from "node:assert/strict";
import test from "node:test";
import { FxService, FX_GAIN_ACCOUNT_CODE, FX_LOSS_ACCOUNT_CODE } from "./fx.service";
import { CurrencyService } from "./currency.service";
import { CurrencyRepository } from "../infrastructure/currency.repository";

function fxService() {
  return new FxService(
    undefined as never,
    undefined as never,
    undefined as never,
    undefined as never,
  );
}

function currencyService() {
  return new CurrencyService(undefined as never, new CurrencyRepository(), undefined as never);
}

test("FxService.buildRealizedFxLine returns a credit to the gain account on profit", () => {
  const line = fxService().buildRealizedFxLine({
    settledForeign: 100,
    invoiceRate: 2600,
    settlementRate: 2700,
  });
  assert.deepEqual(line, {
    account_code: FX_GAIN_ACCOUNT_CODE,
    debit: 0,
    credit: 10000,
    memo: undefined,
  });
});

test("FxService.buildRealizedFxLine returns a debit to the loss account on loss", () => {
  const line = fxService().buildRealizedFxLine({
    settledForeign: 100,
    invoiceRate: 2700,
    settlementRate: 2600,
  });
  assert.equal(line?.account_code, FX_LOSS_ACCOUNT_CODE);
  assert.equal(line?.debit, 10000);
  assert.equal(line?.credit, 0);
});

test("FxService.buildRealizedFxLine returns null when there is no difference", () => {
  const line = fxService().buildRealizedFxLine({
    settledForeign: 100,
    invoiceRate: 2650,
    settlementRate: 2650,
  });
  assert.equal(line, null);
});

test("CurrencyService.resolveRateInner returns 1 for identical currencies without hitting the DB", async () => {
  const tx = {
    query: async () => {
      throw new Error("should not query");
    },
  };
  const r = await currencyService().resolveRateInner(tx as never, "USD", "USD", "2026-01-01");
  assert.deepEqual(r, { rate: 1, via: "DIRECT" });
});

test("CurrencyService.resolveRateInner uses the direct rate when available", async () => {
  const calls: string[] = [];
  const tx = {
    query: async (sql: string) => {
      calls.push(sql);
      return { rows: [{ rate: "2650" }] };
    },
  };
  const r = await currencyService().resolveRateInner(tx as never, "USD", "YER", "2026-01-01");
  assert.equal(r.rate, 2650);
  assert.equal(r.via, "DIRECT");
  assert.equal(calls.length, 1);
});

test("CurrencyService.resolveRateInner inverts the reverse pair when no direct rate exists", async () => {
  let call = 0;
  const tx = {
    query: async () => {
      call += 1;
      // first call (direct USD->YER) empty, second (inverse YER->USD) has 0.0004
      return call === 1 ? { rows: [] } : { rows: [{ rate: "0.0004" }] };
    },
  };
  const r = await currencyService().resolveRateInner(tx as never, "USD", "YER", "2026-01-01");
  assert.equal(r.via, "INVERSE");
  assert.equal(r.rate, 2500); // 1 / 0.0004
});

test("CurrencyService.resolveRateInner computes a cross rate via the base currency", async () => {
  const rowsFor = (from: string, to: string) => {
    if (from === "USD" && to === "SAR") return [];
    if (from === "SAR" && to === "USD") return [];
    if (from === "USD" && to === "YER") return [{ rate: "2650" }];
    if (from === "SAR" && to === "YER") return [{ rate: "705" }];
    if (from === "YER" && to === "USD") return [];
    if (from === "YER" && to === "SAR") return [];
    return [];
  };
  const tx = {
    query: async (sql: string, params: any[]) => {
      if (sql.includes("company_settings")) return { rows: [{ currency: "YER" }] };
      const [from, to] = params;
      return { rows: rowsFor(from, to) };
    },
  };
  const r = await currencyService().resolveRateInner(tx as never, "USD", "SAR", "2026-01-01");
  assert.equal(r.via, "CROSS");
  assert.ok(Math.abs(r.rate - 2650 / 705) < 1e-9);
});
