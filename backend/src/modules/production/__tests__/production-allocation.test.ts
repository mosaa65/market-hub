import assert from "node:assert/strict";
import test from "node:test";
import { resolveOutputAllocationWeights } from "../services/production.service";

test("cost is split by mass for 50kg / 25kg / 10kg bags instead of by bag count", () => {
  // 10 bags of 50kg, 10 bags of 25kg, 10 bags of 10kg → weights 500 : 250 : 100
  const res = resolveOutputAllocationWeights([
    { baseQty: 10, massKg: 500, explicitValuePerBase: 1 },
    { baseQty: 10, massKg: 250, explicitValuePerBase: 1 },
    { baseQty: 10, massKg: 100, explicitValuePerBase: 1 },
  ]);
  assert.equal(res.mode, "MASS");
  assert.deepEqual(res.weights, [500, 250, 100]);
  const total = 500 + 250 + 100;
  const cost = 40000;
  const shares = res.weights.map((w) => Math.round(((cost * w) / total) * 100) / 100);
  assert.deepEqual(shares, [23529.41, 11764.71, 4705.88]);
});

test("placeholder value 1 is ignored in favour of mass", () => {
  const res = resolveOutputAllocationWeights([
    { baseQty: 10, massKg: 250, explicitValuePerBase: 1 },
    { baseQty: 10, massKg: 500, explicitValuePerBase: 1 },
  ]);
  assert.equal(res.mode, "MASS");
  assert.deepEqual(res.weights, [250, 500]);
});

test("mass wins over explicit values; explicit values apply only without mass", () => {
  const withMass = resolveOutputAllocationWeights([
    { baseQty: 2, massKg: 100, explicitValuePerBase: 20 },
    { baseQty: 5, massKg: 500, explicitValuePerBase: 40 },
  ]);
  assert.equal(withMass.mode, "MASS");
  assert.deepEqual(withMass.weights, [100, 500]);

  const noMass = resolveOutputAllocationWeights([
    { baseQty: 2, massKg: null, explicitValuePerBase: 20 },
    { baseQty: 5, massKg: null, explicitValuePerBase: 40 },
  ]);
  assert.equal(noMass.mode, "VALUE");
  assert.deepEqual(noMass.weights, [40, 200]);
});

test("falls back to base quantity when no mass and no distinct values exist", () => {
  const res = resolveOutputAllocationWeights([
    { baseQty: 4, massKg: null, explicitValuePerBase: null },
    { baseQty: 6, massKg: null, explicitValuePerBase: null },
  ]);
  assert.equal(res.mode, "QUANTITY");
  assert.deepEqual(res.weights, [4, 6]);
});

test("single output receives the full cost", () => {
  const res = resolveOutputAllocationWeights([
    { baseQty: 10, massKg: 500, explicitValuePerBase: null },
  ]);
  assert.equal(res.mode, "MASS");
  assert.deepEqual(res.weights, [500]);
});
