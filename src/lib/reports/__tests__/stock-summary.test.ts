/**
 * اختبارات حسابات المخزون في الخادم (R6).
 * التشغيل: npx tsx src/lib/reports/__tests__/stock-summary.test.ts
 */
import assert from "node:assert/strict";
import {
  lastIssueByPosition,
  STOCK_SUMMARY_COLUMNS,
  stockStatus,
  summarizeStockMovements,
  type StockMovementInput,
} from "../execution/calculations/stock-summary";
import { classificationGapCode } from "../execution/calculations/classification-gaps";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const m = (
  type: string,
  quantity: number,
  at: string,
  product = "p1",
  warehouse = "w1",
): StockMovementInput => ({
  product_id: product,
  warehouse_id: warehouse,
  movement_type: type,
  quantity,
  created_at: at,
});

const movements = [
  m("opening", 100, "2026-01-01T00:00:00Z"),
  m("sale", -30.125, "2026-01-15T00:00:00Z"),
  m("purchase", 50, "2026-02-02T00:00:00+00:00"),
  m("purchase_return", -5, "2026-02-03T00:00:00Z"),
  m("sale", -20.5, "2026-02-04T00:00:00Z"),
  m("sale_return", 2.25, "2026-02-05T00:00:00Z"),
  m("production_out", -10, "2026-02-06T00:00:00Z"),
  m("production_in", 7.5, "2026-02-06T01:00:00Z"),
  m("transfer_out", -8, "2026-02-07T00:00:00Z"),
  m("transfer_in", 8, "2026-02-07T00:00:00Z", "p1", "w2"),
  m("adjustment", -0.125, "2026-02-08T00:00:00Z"),
  m("sale", -999, "2026-03-05T00:00:00Z"), // بعد الفترة
];

test("أول المدة + الحركات = آخر المدة", () => {
  const row = summarizeStockMovements(movements, {
    startIso: "2026-01-31T21:00:00.000Z",
    endIso: "2026-02-28T20:59:59.999Z",
  }).get("p1")!;
  assert.equal(row.opening, 69.875);
  assert.equal(row.purchases, 50);
  assert.equal(row.purchase_returns, -5);
  assert.equal(row.sales, -20.5);
  assert.equal(row.sale_returns, 2.25);
  assert.equal(row.production, -2.5);
  assert.equal(row.transfer_in, 8);
  assert.equal(row.transfer_out, -8);
  assert.equal(row.adjustments, -0.125);
  const sum = STOCK_SUMMARY_COLUMNS.reduce((acc, c) => acc + Math.round(row[c] * 1000), 0);
  assert.equal(Math.round(row.opening * 1000) + sum, Math.round(row.closing * 1000));
  assert.equal(row.closing, 94);
  assert.equal(row.movements, 9);
});

test("التجميع حسب المستودع", () => {
  const rows = summarizeStockMovements(
    movements,
    { endIso: "2026-02-28T20:59:59.999Z" },
    { byWarehouse: true },
  );
  assert.equal(rows.get("p1:w1")!.closing, 86);
  assert.equal(rows.get("p1:w2")!.closing, 8);
});

test("آخر حركة صادر لكل صنف ومستودع", () => {
  const last = lastIssueByPosition(movements);
  assert.equal(last.get("p1:w1"), "2026-03-05T00:00:00Z");
  assert.equal(last.has("p1:w2"), false);
});

test("حالة الرصيد", () => {
  assert.equal(stockStatus(0, 5), "out_of_stock");
  assert.equal(stockStatus(-1, null), "out_of_stock");
  assert.equal(stockStatus(5, 5), "low_stock");
  assert.equal(stockStatus(6, 5), "available");
  assert.equal(stockStatus(1, 0), "available");
});

test("رموز فجوات التصنيف بنفس ترتيب العرض", () => {
  assert.equal(classificationGapCode({ sku: " " }), "missing_sku");
  assert.equal(
    classificationGapCode({ sku: "A", item_nature: "SERVICE" }),
    "service_class_mismatch",
  );
  assert.equal(
    classificationGapCode({ sku: "RM-1", inventory_policy: "CUSTOMER_OWNED" }),
    "customer_owned_class_mismatch",
  );
  assert.equal(classificationGapCode({ sku: "RM-1" }), "raw_material_class_mismatch");
  assert.equal(classificationGapCode({ sku: "FG-BRAN-40" }), "by_product_class_mismatch");
  assert.equal(classificationGapCode({ sku: "X" }), "unclassified");
});

console.log(`\n${passed} اختبار ناجح`);
