import assert from "node:assert/strict";
import test from "node:test";
import {
  allocateProductionCosts,
  CostAllocationError,
  type CostPool,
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

// ── الشوالات المستردة: تتبع وزن الحبوب لا سعرها، وتُخصم من حبوبها إن حُدد المصدر ──

test("recovered sacks follow grain kilograms, not grain price", () => {
  // حبوب A: 2500 كجم بـ 10000، حبوب B: 1250 كجم بـ 8000 (أغلى للكيلو).
  const pools = [
    { id: "A", amount: 10000 },
    { id: "B", amount: 8000 },
  ];
  const mass = new Map([
    ["A", 2500],
    ["B", 1250],
  ]);
  const after = deductFromPools(pools, new Set(["A", "B"]), 1500, "شوالات", mass);
  // 1500 بنسبة 2:1 بالوزن = 1000 من A و500 من B (بالمبالغ كانت 833.33 / 666.67).
  assert.deepEqual(
    after.map((p) => p.amount),
    [9000, 7500],
  );
});

test("recovered sacks with a named source grain only reduce that grain", () => {
  const pools = [
    { id: "A", amount: 10000, targetProductIds: ["out-a"] },
    { id: "B", amount: 8000, targetProductIds: ["out-b"] },
  ];
  const after = deductFromPools(pools, new Set(["B"]), 1250, "شوالات");
  assert.deepEqual(
    after.map((p) => p.amount),
    [10000, 6750],
  );
  const r = allocateProductionCosts(
    [
      { productId: "out-a", baseQty: 50, massKg: 2500, explicitValuePerBase: null },
      { productId: "out-b", baseQty: 25, massKg: 1250, explicitValuePerBase: null },
    ],
    after,
  );
  // منتج الحبوب A لا يستفيد من شوالات الحبوب B.
  assert.deepEqual(r.perOutput, [10000, 6750]);
});

test("weighted recovery falls back to amounts when a pool would go negative", () => {
  const pools = [
    { id: "A", amount: 100 },
    { id: "B", amount: 9900 },
  ];
  const mass = new Map([
    ["A", 5000],
    ["B", 5000],
  ]);
  const after = deductFromPools(pools, new Set(["A", "B"]), 1000, "شوالات", mass);
  assert.ok(after.every((p) => p.amount >= 0));
  assert.equal(Math.round(after.reduce((s, p) => s + p.amount, 0) * 100) / 100, 9000);
});

test("user example: one grain, outputs 50/25/10 kg, packaging dedicated, sacks credited", () => {
  // 50 كيس حبوب × 50 كجم = 2500 كجم بتكلفة 50000؛ ديزل 1750 مشترك.
  // النواتج: 20 كيس 50 (1000 كجم)، 40 كيس 25 (1000 كجم)، 50 كيس 10 (500 كجم).
  // أكياس 25 الجديدة (40 × 30 = 1200) لناتج 25 فقط؛ شوالات مستردة 25 × 40 = 1000.
  const B50 = "b50",
    B25 = "b25",
    B10 = "b10";
  let pools: CostPool[] = [
    { id: "grain", amount: 50000 },
    { id: "diesel", amount: 1750 },
    { id: "bags25", amount: 1200, targetProductIds: [B25] },
  ];
  pools = deductFromPools(pools, new Set(["grain"]), 1000, "شوالات");
  const r = allocateProductionCosts(
    [
      { productId: B50, baseQty: 20, massKg: 1000, explicitValuePerBase: null },
      { productId: B25, baseQty: 40, massKg: 1000, explicitValuePerBase: null },
      { productId: B10, baseQty: 50, massKg: 500, explicitValuePerBase: null },
    ],
    pools,
  );
  // الحبوب 49000 والديزل 1750 بالوزن 2:2:1؛ أكياس 25 على ناتجها وحده.
  assert.deepEqual(r.perOutput, [20300, 21500, 10150]);
  assert.equal(
    r.perOutput.reduce((a, b) => a + b, 0),
    50000 + 1750 + 1200 - 1000,
  );
});
