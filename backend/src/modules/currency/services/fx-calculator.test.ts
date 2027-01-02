import assert from "node:assert/strict";
import test from "node:test";
import {
  computeRealizedFx,
  computeRevaluationDelta,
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

// ── A4: الإشارة من الرصيد الفعلي (الحالات الأربع في تقرير المراجعة 3.1) ──────────

test("computeRevaluationDelta: customer debit balance, rate up ⇒ debit account (gain)", () => {
  const r = computeRevaluationDelta({ foreignSigned: 100, baseSigned: 250000, newRate: 2600 });
  assert.equal(r.delta, 10000);
  assert.equal(r.oldRate, 2500);
  assert.equal(r.baseAfter, 260000);
});

test("computeRevaluationDelta: supplier credit balance, rate up ⇒ credit account (loss)", () => {
  const r = computeRevaluationDelta({ foreignSigned: -100, baseSigned: -250000, newRate: 2600 });
  assert.equal(r.delta, -10000);
  assert.equal(r.oldRate, 2500);
});

test("computeRevaluationDelta: overdrawn USD bank (ASSET with credit balance), rate up ⇒ loss", () => {
  const r = computeRevaluationDelta({ foreignSigned: -100, baseSigned: -250000, newRate: 2600 });
  assert.equal(r.delta, -10000);
});

test("computeRevaluationDelta: supplier advance (LIABILITY with debit balance), rate up ⇒ gain", () => {
  const r = computeRevaluationDelta({ foreignSigned: 100, baseSigned: 250000, newRate: 2600 });
  assert.equal(r.delta, 10000);
});

test("computeRevaluationDelta: zero foreign balance clears the stranded base residual (A2)", () => {
  const r = computeRevaluationDelta({ foreignSigned: 0, baseSigned: 10000, newRate: 2650 });
  assert.equal(r.baseAfter, 0);
  assert.equal(r.delta, -10000);
  assert.equal(r.oldRate, 2650);
});
