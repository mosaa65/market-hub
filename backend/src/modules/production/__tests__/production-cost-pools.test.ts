import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateProductionCosts,
  CostAllocationError,
  deductFromPools,
  splitByWeights,
} from "../domain/cost-allocation";

const QATMA = "00000000-0000-4000-8000-000000000025";
const BAG50 = "00000000-0000-4000-8000-000000000050";

// 100 قطمة × 25 كجم = 2500 كجم، 50 كيس × 50 كجم = 2500 كجم.
const outputs = [
  { productId: QATMA, baseQty: 100, massKg: 2500, explicitValuePerBase: null },
  { productId: BAG50, baseQty: 50, massKg: 2500, explicitValuePerBase: null },
];

test("user example: 100 grain bags (5000 kg) → 100 qatma 25 + 50 bags 50 splits by weight", () => {
  const r = allocateProductionCosts(outputs, [{ id: "grain", amount: 12000 }]);
  assert.deepEqual(r.perOutput, [6000, 6000]);
  // تكلفة الوحدة: القطمة 60 والكيس 120 (ضعفها لأن وزنه ضعفها) — وليس 60/120 بالتساوي بالعدد.
  assert.equal(r.perOutput[0] / 100, 60);
  assert.equal(r.perOutput[1] / 50, 120);
});

test("unequal weights: 100 qatma 25 (2500 kg) and 20 bags 50 (1000 kg)", () => {
  const r = allocateProductionCosts(
    [outputs[0], { productId: BAG50, baseQty: 20, massKg: 1000, explicitValuePerBase: null }],
    [{ id: "grain", amount: 7000 }],
  );
  assert.deepEqual(r.perOutput, [5000, 2000]);
});

test("packaging dedicated to the qatma output does not load the 50 kg output", () => {
  const r = allocateProductionCosts(outputs, [
    { id: "grain", amount: 12000 },
    { id: "qatma-bags", amount: 1500, targetProductIds: [QATMA] },
  ]);
  assert.deepEqual(r.perOutput, [7500, 6000]);
});

test("expensive grain goes to its own milled product", () => {
  const HORSE = "00000000-0000-4000-8000-0000000000a1";
  const AUTUMN = "00000000-0000-4000-8000-0000000000a2";
  const r = allocateProductionCosts(
    [
      { productId: HORSE, baseQty: 50, massKg: 2500, explicitValuePerBase: null },
      { productId: AUTUMN, baseQty: 50, massKg: 2500, explicitValuePerBase: null },
    ],
    [
      { id: "horse-grain", amount: 9000, targetProductIds: [HORSE] },
      { id: "autumn-grain", amount: 6000, targetProductIds: [AUTUMN] },
      { id: "diesel", amount: 1000 },
    ],
  );
  assert.deepEqual(r.perOutput, [9500, 6500]);
});

test("recovered sacks reduce grain cost before allocation", () => {
  const pools = deductFromPools(
    [
      { id: "grain", amount: 12000 },
      { id: "diesel", amount: 700 },
    ],
    new Set(["grain"]),
    500,
    "قيمة الأكياس المستردة",
  );
  assert.deepEqual(
    pools.map((p) => p.amount),
    [11500, 700],
  );
  assert.throws(() => deductFromPools(pools, new Set(["grain"]), 20000, "x"), CostAllocationError);
});

test("cent-exact split never loses or creates money", () => {
  const shares = splitByWeights(100, [1, 1, 1]);
  assert.deepEqual(shares, [33.34, 33.33, 33.33]);
  assert.equal(Math.round(shares.reduce((a, b) => a + b, 0) * 100), 10000);
});

test("pool targeting a missing output is rejected", () => {
  assert.throws(
    () =>
      allocateProductionCosts(outputs, [
        { id: "x", amount: 10, targetProductIds: ["00000000-0000-4000-8000-0000000000ff"] },
      ]),
    CostAllocationError,
  );
});
