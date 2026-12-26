/**
 * اختبارات حسابات الملخص والمقارنة والرقابة (R7).
 * التشغيل: npx tsx src/lib/reports/__tests__/control-reports.test.ts
 */
import assert from "node:assert/strict";
import {
  comparePeriodMetric,
  periodMetrics,
  summarizeDailySettlement,
} from "../execution/calculations/sales-summary";
import {
  discountPercent,
  invoiceOperationType,
  postingState,
  summarizeOperations,
  uniqueReturns,
} from "../execution/calculations/control";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

test("النقدي والآجل بيوم المنشأة والمحصّل من سندات القبض", () => {
  const days = summarizeDailySettlement(
    [
      // 22:30 UTC = 01:30 بتوقيت عدن في اليوم التالي.
      { created_at: "2026-12-01T22:30:00Z", payment_method: "cash", total: 100 },
      { created_at: "2026-12-02T08:00:00Z", payment_method: "credit", total: 250 },
      { created_at: "2026-12-02T09:00:00Z", payment_method: "bank", total: 50 },
    ],
    [
      { payment_date: "2026-12-02", amount: 80, transaction_type: "receipt" },
      { payment_date: "2026-12-02", amount: 30, transaction_type: "refund" },
    ],
  );
  assert.deepEqual(days.get("2026-12-02"), { cash: 150, credit: 250, collected: 50 });
  assert.equal(days.has("2026-12-01"), false);
});

test("مقارنة الفترات: الفرق والنسبة، والنسبة فارغة عند صفر سابق", () => {
  const delta = comparePeriodMetric("netSalesAfterReturns", 1200, 1000);
  assert.equal(delta.absoluteDelta, 200);
  assert.equal(delta.percentChange, 20);
  assert.equal(delta.metricLabelAr, "صافي المبيعات بعد المرتجع");
  assert.equal(comparePeriodMetric("netSales", 50, 0).percentChange, null);
  // الفرق في نسبة الهامش بالنقاط فقط.
  assert.equal(comparePeriodMetric("marginPercentageAfterReturns", 30, 20).percentChange, null);
});

test("متوسط الفاتورة بعد المرتجع", () => {
  const metrics = periodMetrics({ invoiceCount: 4, netSales: 1000, netSalesAfterReturns: 900 });
  assert.equal(metrics.averageInvoice, 225);
  assert.equal(periodMetrics({ invoiceCount: 0 }).averageInvoice, null);
});

test("حالة الترحيل من القيد الخام", () => {
  assert.equal(postingState({ status: "confirmed", total: 10 }, null), "not_posted");
  assert.equal(postingState({ status: "draft", total: 10 }, null), "never_posts");
  assert.equal(postingState({ status: "confirmed", total: 0 }, null), "never_posts");
  assert.equal(
    postingState({ status: "confirmed" }, { total_debit: 100, total_credit: 100.001 }),
    "posted",
  );
  assert.equal(
    postingState({ status: "confirmed" }, { total_debit: 100, total_credit: 99 }),
    "unbalanced",
  );
});

test("الخصم والسجل اليومي", () => {
  assert.equal(discountPercent(15, 200), 7.5);
  assert.equal(discountPercent(5, 0), null);
  assert.equal(invoiceOperationType("sale", "cancelled"), "cancellation");
  assert.equal(
    uniqueReturns([{ return_id: "a" }, { return_id: "a" }, { return_id: "b" }]).length,
    2,
  );
  const summary = summarizeOperations([
    { operation_type: "sale", amount: 100 },
    { operation_type: "cancellation", amount: 70 },
    { operation_type: "receipt", amount: -20 },
  ] as any);
  assert.equal(summary.amount, 80);
  assert.equal(summary.counts.cancellation, 1);
});

console.log(`\n${passed} اختبارات نجحت`);
