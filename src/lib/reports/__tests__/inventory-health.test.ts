/**
 * اختبارات محرك صحة المخزون المشترك (المنتهية والمنخفضة + الراكدة).
 * التشغيل: npx tsx src/lib/reports/__tests__/inventory-health.test.ts
 */
import assert from "node:assert/strict";
import {
  classifyMovement,
  computeReplenishment,
  DEFAULT_MOVEMENT_THRESHOLDS,
  movementRole,
  normalizeThresholds,
  positionValues,
  resolveUnitCost,
  slowMovingRecommendations,
  stockHealthStatus,
  summarizeHealthMovements,
  type HealthMovementInput,
  type PositionMovementStats,
} from "../execution/calculations/inventory-health";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const base = { consumptionDays: 90 };

/* ---------------- حالة الرصيد ---------------- */

test("صنف رصيده أعلى من الحد الأدنى: متوفر", () => {
  assert.equal(stockHealthStatus(50, 10), "available");
});
test("صنف رصيده يساوي الحد الأدنى: منخفض", () => {
  assert.equal(stockHealthStatus(10, 10), "low_stock");
});
test("صنف رصيده أقل من الحد الأدنى: منخفض", () => {
  assert.equal(stockHealthStatus(4, 10), "low_stock");
});
test("صنف رصيده صفر بحد أدنى موجب: نافد", () => {
  assert.equal(stockHealthStatus(0, 10), "out_of_stock");
});
test("صنف رصيده سالب: رصيد سالب لا نافد", () => {
  assert.equal(stockHealthStatus(-49000, 10), "negative_balance");
  assert.equal(stockHealthStatus(-1, 0), "negative_balance");
});
test("صنف بلا حد أدنى: لا يعد حرجاً حتى برصيد صفري", () => {
  assert.equal(stockHealthStatus(0, 0), "no_min_level");
  assert.equal(stockHealthStatus(0, null), "no_min_level");
  assert.equal(stockHealthStatus(5, 0), "no_min_level");
});

/* ---------------- اقتراح الطلب ---------------- */

test("الرصيد السالب: المقترح يسد العجز ويعيد إلى الحد الأدنى", () => {
  const r = computeReplenishment({ onHand: -49000, minStock: 10 }, base);
  assert.equal(r.negativeQuantity, 49000);
  assert.equal(r.shortage, 49010);
  assert.equal(r.suggestedOrder, 49010);
  assert.equal(r.basis, "min_level");
});
test("النقص منفصل عن المقترح عند وجود شراء مفتوح", () => {
  const r = computeReplenishment({ onHand: 2, minStock: 10, openPurchaseQty: 5 }, base);
  assert.equal(r.shortage, 8);
  assert.equal(r.projected, 7);
  assert.equal(r.suggestedOrder, 3);
});
test("شراء مفتوح يغطي الاحتياج: لا مقترح", () => {
  const r = computeReplenishment({ onHand: 2, minStock: 10, openPurchaseQty: 20 }, base);
  assert.equal(r.shortage, 8);
  assert.equal(r.suggestedOrder, 0);
  assert.equal(r.basis, "not_needed");
});
test("تحويل وارد يدخل في المتوقع", () => {
  const r = computeReplenishment({ onHand: 0, minStock: 10, incomingTransferQty: 4 }, base);
  assert.equal(r.projected, 4);
  assert.equal(r.suggestedOrder, 6);
});
test("المحجوز ينقص المتاح", () => {
  const r = computeReplenishment({ onHand: 12, minStock: 10, reserved: 5 }, base);
  assert.equal(r.available, 7);
  assert.equal(r.suggestedOrder, 3);
});
test("بلا حد أدنى ولا إعدادات: لا مقترح لرصيد صفري", () => {
  const r = computeReplenishment({ onHand: 0, minStock: 0 }, base);
  assert.equal(r.suggestedOrder, 0);
  assert.equal(r.reorderPoint, null);
  assert.equal(r.basis, "no_min_level");
});
test("بلا حد أدنى برصيد سالب: المقترح يسد العجز فقط", () => {
  const r = computeReplenishment({ onHand: -7, minStock: 0 }, base);
  assert.equal(r.suggestedOrder, 7);
});
test("الاستهلاك ومدة التوريد والأمان والتغطية", () => {
  // 90 وحدة في 90 يوماً = 1 يومياً. نقطة الطلب = max(10, 1×14 + 1×7) = 21، المستهدف = 21 + 30 = 51.
  const r = computeReplenishment(
    { onHand: 15, minStock: 10, consumptionQty: 90 },
    { consumptionDays: 90, leadTimeDays: 14, safetyDays: 7, coverDays: 30 },
  );
  assert.equal(r.avgDailyUsage, 1);
  assert.equal(r.safetyStock, 7);
  assert.equal(r.reorderPoint, 21);
  assert.equal(r.targetStock, 51);
  assert.equal(r.suggestedOrder, 36);
  assert.equal(r.coverageDays, 15);
  assert.equal(r.basis, "consumption");
});
test("بلا استهلاك: الإعدادات لا تخترع طلباً، والحساب يبقى على الحد الأدنى", () => {
  const r = computeReplenishment(
    { onHand: 5, minStock: 10, consumptionQty: 0 },
    { consumptionDays: 90, leadTimeDays: 14, coverDays: 30 },
  );
  assert.equal(r.suggestedOrder, 5);
  assert.equal(r.basis, "min_level");
  assert.equal(r.coverageDays, null);
});

/* ---------------- التكلفة ---------------- */

test("التكلفة من متوسط الطبقة الفعلية", () => {
  const c = resolveUnitCost({ quantity: 10, total_value: 125, last_unit_cost: 9 }, 10);
  assert.equal(c.unitCost, 12.5);
  assert.equal(c.source, "LAYER_AVERAGE");
  assert.equal(c.layerMismatch, false);
});
test("الطبقة صفرية الكمية: آخر تكلفة وحدة", () => {
  const c = resolveUnitCost({ quantity: 0, total_value: 0, last_unit_cost: 9 }, 0);
  assert.equal(c.unitCost, 9);
  assert.equal(c.source, "LAST_UNIT_COST");
});
test("لا طبقة: بلا تكلفة ولا سعر مختلق", () => {
  const c = resolveUnitCost(null, 5);
  assert.equal(c.unitCost, null);
  assert.equal(c.source, "NO_COST");
  assert.deepEqual(positionValues(5, null), { stockValue: null, negativeExposure: null });
});
test("تكلفة صفرية: بلا تكلفة", () => {
  assert.equal(
    resolveUnitCost({ quantity: 5, total_value: 0, last_unit_cost: 0 }, 5).source,
    "NO_COST",
  );
});
test("اختلاف كمية الطبقة عن الرصيد يُعلَّم ولا يُصحح", () => {
  assert.equal(resolveUnitCost({ quantity: 8, total_value: 80 }, 10).layerMismatch, true);
});
test("الرصيد السالب لا يعطي قيمة سالبة بل قيمة عجز منفصلة", () => {
  assert.deepEqual(positionValues(-4, 2.5), { stockValue: 0, negativeExposure: 10 });
  assert.deepEqual(positionValues(4, 2.5), { stockValue: 10, negativeExposure: 0 });
});

/* ---------------- أدوار الحركات ---------------- */

const mv = (
  quantity: number,
  at: string,
  source: string | null,
  type: string | null = null,
  warehouse = "w1",
): HealthMovementInput => ({
  product_id: "p1",
  warehouse_id: warehouse,
  quantity,
  created_at: at,
  source_type: source,
  movement_type: type,
});

test("أدوار الحركات: البيع والإنتاج والتحويل والتسوية والافتتاحي", () => {
  assert.equal(movementRole(mv(-1, "", "sales_invoice", "sale")), "sale");
  assert.equal(movementRole(mv(-1, "", "production_material")), "usage");
  assert.equal(movementRole(mv(-1, "", "stock_transfer")), "usage");
  assert.equal(movementRole(mv(1, "", "stock_transfer")), "other");
  assert.equal(movementRole(mv(-1, "", "stock_adjustment", "adjustment")), "other");
  assert.equal(movementRole(mv(-1, "", "opening_balance_reversal", "opening")), "other");
  assert.equal(movementRole(mv(5, "", "purchase_invoice", "purchase")), "purchase");
  assert.equal(movementRole(mv(1, "", "sales_return", "sale_return")), "sale_return");
  assert.equal(movementRole(mv(1, "", "sales_invoice_edit_reversal")), "sale_reversal");
  assert.equal(movementRole(mv(-1, "", null, "sale")), "sale");
});

const windows = {
  usageFromIso: "2026-10-01T00:00:00Z",
  sales30Iso: "2026-12-01T00:00:00Z",
  sales90Iso: "2026-10-01T00:00:00Z",
  sales180Iso: "2026-07-01T00:00:00Z",
};

test("آخر حركة مؤثرة تختلف عن آخر بيع وآخر شراء", () => {
  const stats = summarizeHealthMovements(
    [
      mv(-5, "2026-08-01T00:00:00Z", "sales_invoice", "sale"),
      mv(-3, "2026-11-15T00:00:00Z", "production_material"),
      mv(20, "2026-12-10T00:00:00Z", "purchase_invoice", "purchase"),
      mv(-2, "2026-12-20T00:00:00Z", "stock_adjustment", "adjustment"),
    ],
    windows,
  ).get("p1:w1")!;
  assert.equal(stats.lastSaleAt, "2026-08-01T00:00:00Z");
  assert.equal(stats.lastUsageAt, "2026-11-15T00:00:00Z");
  assert.equal(stats.lastPurchaseAt, "2026-12-10T00:00:00Z");
  assert.equal(stats.usageQty, 3);
  assert.equal(stats.sales180, 5);
  assert.equal(stats.sales90, 0);
  assert.equal(stats.topUsageSource, "production_material");
});
test("عكس تعديل فاتورة البيع لا يضاعف كمية البيع", () => {
  const stats = summarizeHealthMovements(
    [
      mv(-5, "2026-12-02T00:00:00Z", "sales_invoice", "sale"),
      mv(5, "2026-12-03T00:00:00Z", "sales_invoice_edit_reversal"),
      mv(-6, "2026-12-03T00:00:01Z", "sales_invoice", "sale"),
    ],
    windows,
  ).get("p1:w1")!;
  assert.equal(stats.sales30, 6);
  assert.equal(stats.usageQty, 6);
});
test("ترتيب الصفوف لا يغيّر النتيجة: العكس قبل البيع الأصلي", () => {
  const stats = summarizeHealthMovements(
    [
      mv(5, "2026-12-03T00:00:00Z", "sales_invoice_edit_reversal"),
      mv(-6, "2026-12-03T00:00:01Z", "sales_invoice", "sale"),
      mv(-5, "2026-12-02T00:00:00Z", "sales_invoice", "sale"),
    ],
    windows,
  ).get("p1:w1")!;
  assert.equal(stats.sales30, 6);
  assert.equal(stats.usageQty, 6);
});
test("صنف لديه مرتجعات فقط: لا حركة مؤثرة", () => {
  const stats = summarizeHealthMovements(
    [mv(2, "2026-12-01T00:00:00Z", "sales_return", "sale_return")],
    windows,
  ).get("p1:w1")!;
  assert.equal(stats.lastUsageAt, null);
  assert.equal(stats.lastReturnAt, "2026-12-01T00:00:00Z");
});

/* ---------------- تصنيف الركود ---------------- */

const t = DEFAULT_MOVEMENT_THRESHOLDS;
test("تصنيف الركود حسب العتبات", () => {
  assert.equal(classifyMovement(0, t), "fast");
  assert.equal(classifyMovement(30, t), "fast");
  assert.equal(classifyMovement(31, t), "medium");
  assert.equal(classifyMovement(61, t), "slow");
  assert.equal(classifyMovement(91, t), "stagnant");
  assert.equal(classifyMovement(181, t), "dead");
  assert.equal(classifyMovement(null, t), "never_moved");
});
test("العتبات المخصصة تُرتب ولا تتداخل", () => {
  assert.deepEqual(normalizeThresholds({ fastDays: 50, mediumDays: 20 }), {
    fastDays: 50,
    mediumDays: 51,
    slowDays: 90,
    stagnantDays: 180,
  });
});

/* ---------------- التوصيات ---------------- */

const stats = (over: Partial<PositionMovementStats> = {}): PositionMovementStats => ({
  lastMovementAt: null,
  lastUsageAt: null,
  lastSaleAt: null,
  lastPurchaseAt: null,
  lastReturnAt: null,
  usageQty: 0,
  sales30: 0,
  sales90: 0,
  sales180: 0,
  topUsageSource: null,
  ...over,
});

test("صنف راكد اشتُري بعد آخر صرف ويتحرك في مستودع آخر", () => {
  const rec = slowMovingRecommendations({
    movementClass: "stagnant",
    quantity: 10,
    stats: stats({ lastUsageAt: "2026-06-01", lastPurchaseAt: "2026-09-01", sales180: 2 }),
    activeElsewhere: true,
    isSellable: true,
    costSource: "LAYER_AVERAGE",
  });
  assert.deepEqual(rec, [
    "stop_reorder",
    "review_purchasing",
    "transfer_to_active_warehouse",
    "promote",
    "review_pricing",
  ]);
});
test("صنف لم يتحرك أبداً بلا تكلفة", () => {
  const rec = slowMovingRecommendations({
    movementClass: "never_moved",
    quantity: 3,
    stats: stats(),
    activeElsewhere: false,
    isSellable: false,
    costSource: "NO_COST",
  });
  assert.deepEqual(rec, ["add_cost", "stop_reorder", "review_impairment"]);
});
test("صنف سالب: مراجعة الرصيد فقط", () => {
  const rec = slowMovingRecommendations({
    movementClass: "dead",
    quantity: -3,
    stats: stats(),
    activeElsewhere: false,
    isSellable: true,
    costSource: "LAYER_AVERAGE",
  });
  assert.deepEqual(rec, ["review_negative_balance"]);
});
test("صنف سريع: لا توصيات", () => {
  const rec = slowMovingRecommendations({
    movementClass: "fast",
    quantity: 3,
    stats: stats({ sales30: 5 }),
    activeElsewhere: false,
    isSellable: true,
    costSource: "LAYER_AVERAGE",
  });
  assert.deepEqual(rec, []);
});

console.log(`\n${passed} اختبار ناجح`);
