import { test } from "node:test";
import assert from "node:assert/strict";
import { allocateInlineLandedCosts } from "./inline-landed-cost-allocation";

const lines = [
  { quantity: 10, unitCost: 5 }, // قيمة 50
  { quantity: 5, unitCost: 30 }, // قيمة 150
];

test("تكلفة خاصة بصنف تُحمَّل على سطره فقط", () => {
  const r = allocateInlineLandedCosts(lines, [{ amount: 20, targetLineIndex: 0 }]);
  assert.deepEqual(r[0], { allocatedCost: 20, effectiveUnitCost: 7 });
  assert.deepEqual(r[1], { allocatedCost: 0, effectiveUnitCost: 30 });
});

test("تكلفة عامة تُوزَّع حسب القيمة ويطابق المجموع", () => {
  const r = allocateInlineLandedCosts(lines, [{ amount: 100 }], "BY_VALUE");
  assert.equal(r[0].allocatedCost, 25);
  assert.equal(r[1].allocatedCost, 75);
});

test("خليط من تكاليف خاصة وعامة حسب الكمية", () => {
  const r = allocateInlineLandedCosts(
    lines,
    [{ amount: 30 }, { amount: 10, targetLineIndex: 1 }],
    "BY_QUANTITY",
  );
  assert.equal(r[0].allocatedCost, 20);
  assert.equal(r[1].allocatedCost, 20);
  assert.equal(r[0].allocatedCost + r[1].allocatedCost, 40);
});

test("سطر غير موجود يُرفض", () => {
  assert.throws(() => allocateInlineLandedCosts(lines, [{ amount: 5, targetLineIndex: 2 }]));
});

test("تقريب الهللات يذهب لآخر سطر", () => {
  const three = [
    { quantity: 1, unitCost: 1 },
    { quantity: 1, unitCost: 1 },
    { quantity: 1, unitCost: 1 },
  ];
  const r = allocateInlineLandedCosts(three, [{ amount: 10 }]);
  assert.deepEqual(
    r.map((x) => x.allocatedCost),
    [3.33, 3.33, 3.34],
  );
});

test("التوزيع حسب الكمية يزن بالكمية الأساسية لا المُدخلة (كرتون ≠ حبة)", () => {
  // سطر 1: كرتون واحد (12 حبة) — سطر 2: 12 حبة.
  const r = allocateInlineLandedCosts(
    [
      { quantity: 1, unitCost: 120, baseQuantity: 12 },
      { quantity: 12, unitCost: 10, baseQuantity: 12 },
    ],
    [{ amount: 24 }],
    "BY_QUANTITY",
  );
  assert.equal(r[0].allocatedCost, 12);
  assert.equal(r[1].allocatedCost, 12);
  // التكلفة الفعلية لكل وحدة مُدخلة: الكرتون 120 + 12 = 132، الحبة 10 + 1 = 11.
  assert.equal(r[0].effectiveUnitCost, 132);
  assert.equal(r[1].effectiveUnitCost, 11);
});

test("بدون كمية أساسية يبقى التوزيع حسب الكمية المُدخلة", () => {
  const r = allocateInlineLandedCosts(
    [
      { quantity: 1, unitCost: 1 },
      { quantity: 3, unitCost: 1 },
    ],
    [{ amount: 8 }],
    "BY_QUANTITY",
  );
  assert.equal(r[0].allocatedCost, 2);
  assert.equal(r[1].allocatedCost, 6);
});
