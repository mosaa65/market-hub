import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adjustmentRequestHash,
  findDuplicateProduct,
  qty3,
  resolveAdjustmentDate,
  resolveSurplusUnitCost,
} from "./stock-adjustment.rules";
import { hasAtMostThreeDecimals } from "../dto/stock.dto";

const A = "11111111-1111-4111-8111-111111111111";
const B = "33333333-3333-4333-8333-333333333333";

test("resolveSurplusUnitCost: ترتيب مصادر التكلفة", () => {
  const base = { lastUnitCost: 12, companyAverage: 9 };
  assert.deepEqual(resolveSurplusUnitCost({ layerQty: 10, layerValue: 100, ...base }), {
    unitCost: 10,
    source: "LAYER_AVERAGE",
  });
  assert.deepEqual(resolveSurplusUnitCost({ layerQty: -5, layerValue: -40, ...base }), {
    unitCost: 8,
    source: "NEGATIVE_LAYER_AVERAGE",
  });
  assert.deepEqual(resolveSurplusUnitCost({ layerQty: 0, layerValue: 0, ...base }), {
    unitCost: 12,
    source: "LAST_UNIT_COST",
  });
  assert.deepEqual(
    resolveSurplusUnitCost({ layerQty: 0, layerValue: 0, lastUnitCost: 0, companyAverage: 9 }),
    { unitCost: 9, source: "COMPANY_AVERAGE" },
  );
  assert.deepEqual(
    resolveSurplusUnitCost({
      layerQty: 0,
      layerValue: 0,
      lastUnitCost: null,
      companyAverage: null,
    }),
    { unitCost: 0, source: "ZERO" },
  );
  // رصيد موجب بقيمة صفر: المتوسط الحقيقي صفر — لا نخترع تكلفة
  assert.equal(resolveSurplusUnitCost({ layerQty: 4, layerValue: 0, ...base }).source, "ZERO");
  // طبقة تالفة (كمية موجبة وقيمة سالبة) لا تُستخدم متوسطاً
  assert.equal(
    resolveSurplusUnitCost({ layerQty: 4, layerValue: -1, ...base }).source,
    "LAST_UNIT_COST",
  );
  // رصيد سالب بقيمة غير سالبة: لا متوسط سالب صالح
  assert.equal(
    resolveSurplusUnitCost({ layerQty: -4, layerValue: 0, ...base }).source,
    "LAST_UNIT_COST",
  );
});

test("resolveAdjustmentDate: اليوم فقط", () => {
  assert.equal(resolveAdjustmentDate(null, "2026-12-21"), "2026-12-21");
  assert.equal(resolveAdjustmentDate(undefined, "2026-12-21"), "2026-12-21");
  assert.equal(resolveAdjustmentDate("2026-12-21", "2026-12-21"), "2026-12-21");
  assert.throws(() => resolveAdjustmentDate("2026-12-22", "2026-12-21"), /مستقبلي/);
  assert.throws(() => resolveAdjustmentDate("2026-12-20", "2026-12-21"), /فقط/);
});

test("adjustmentRequestHash: مستقل عن ترتيب الأسطر وحساس للمحتوى", () => {
  const l1 = { productId: A, countedQty: 1, expectedQty: 2 };
  const l2 = { productId: B, countedQty: 3, expectedQty: 4 };
  const h = (items: any[], extra: any = {}) =>
    adjustmentRequestHash({ warehouseId: "w", reason: "r", items, ...extra });
  assert.equal(h([l1, l2]), h([l2, l1]));
  assert.notEqual(h([l1, l2]), h([l1, { ...l2, countedQty: 3.001 }]));
  assert.notEqual(h([l1]), h([l1], { reason: "other" }));
  assert.equal(h([l1]), h([{ ...l1, countedQty: 0.1 + 0.9 }]));
});

test("findDuplicateProduct و qty3 و hasAtMostThreeDecimals", () => {
  assert.equal(findDuplicateProduct([{ productId: A }, { productId: B }]), null);
  assert.deepEqual(findDuplicateProduct([{ productId: A }, { productId: B }, { productId: A }]), {
    productId: A,
    first: 0,
    second: 2,
  });
  assert.equal(qty3(10.3 - 0.1), 10.2);
  assert.equal(hasAtMostThreeDecimals(1.25), true);
  assert.equal(hasAtMostThreeDecimals(0.1 + 0.2), true);
  assert.equal(hasAtMostThreeDecimals(1.2345), false);
  assert.equal(hasAtMostThreeDecimals(0.0005), false);
});
