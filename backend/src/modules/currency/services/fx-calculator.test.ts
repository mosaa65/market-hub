import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRealizedFx,
  computeUnrealizedFx,
  crossRate,
  normalizeRate,
  round2,
  toBase,
} from "./fx-calculator";

test("toBase converts original amount by the frozen rate", () => {
  assert.equal(toBase(100, 2650), 265000);
  assert.equal(toBase(3.5, 705.25), 2468.38); // 3.5*705.25=2468.375 → 2468.38
});

test("computeRealizedFx returns a gain when the settlement rate is higher", () => {
  const r = computeRealizedFx({ settledForeign: 100, invoiceRate: 2600, settlementRate: 2700 });
  assert.deepEqual(r, { settledBase: 270000, invoicedBase: 260000, gainLoss: 10000 });
});

test("computeRealizedFx returns a loss when the settlement rate is lower", () => {
  const r = computeRealizedFx({ settledForeign: 100, invoiceRate: 2650, settlementRate: 2500 });
  assert.equal(r.gainLoss, -15000);
  assert.equal(r.settledBase, 250000);
  assert.equal(r.invoicedBase, 265000);
});

test("computeRealizedFx yields zero gain/loss when rates match", () => {
  const r = computeRealizedFx({ settledForeign: 50, invoiceRate: 2650, settlementRate: 2650 });
  assert.equal(r.gainLoss, 0);
});

test("computeUnrealizedFx computes revaluation gain and loss", () => {
  const gain = computeUnrealizedFx({ foreignBalance: 100, oldRate: 2600, newRate: 2700 });
  assert.deepEqual(gain, { baseBefore: 260000, baseAfter: 270000, gainLoss: 10000 });

  const loss = computeUnrealizedFx({ foreignBalance: 100, oldRate: 2700, newRate: 2600 });
  assert.equal(loss.gainLoss, -10000);
});

test("crossRate derives a rate through the base currency", () => {
  // USD→YER = 2650, SAR→YER = 705  => USD→SAR = 2650/705
  const r = crossRate(2650, 705);
  assert.ok(Math.abs(r - 3.7588652482) < 1e-9, `unexpected cross rate: ${r}`);
});

test("normalizeRate clamps to 10 decimal places", () => {
  assert.equal(normalizeRate(1 / 3), 0.3333333333);
});

test("round2 rounds half up with floating-point tolerance", () => {
  assert.equal(round2(2468.375), 2468.38);
  assert.equal(round2(100.005), 100.01);
});
