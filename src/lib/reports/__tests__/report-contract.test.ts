/**
 * اختبارات عقد التقارير (R1): الحالات الافتراضية والبعد الثابت والفلاتر الإلزامية.
 * التشغيل: npx tsx src/lib/reports/__tests__/report-contract.test.ts
 */
import assert from "node:assert/strict";
import { statusIncluded } from "../execution/filters";
import { ReportRegistry } from "../registry";

// D3، D4: المسودة والملغاة والمرتجعة كلياً خارج الإجماليات إلا باختيار صريح.
for (const status of ["draft", "cancelled", "returned"]) {
  assert.equal(statusIncluded(status, {}), false, `${status} مستبعدة افتراضياً`);
  assert.equal(statusIncluded(status, { status }), true, `${status} تدخل عند اختيارها`);
}
for (const status of ["confirmed", "paid", "unpaid", "partial"]) {
  assert.equal(statusIncluded(status, {}), true, `${status} محتسبة افتراضياً`);
}

assert.equal(ReportRegistry.get("rep-sales-customer")?.fixedDimension, "customer");
assert.equal(ReportRegistry.get("rep-sales-branch")?.fixedDimension, "branch");
assert.deepEqual(ReportRegistry.get("rep-inventory-item-card")?.requiredFilters, ["productId"]);
assert.ok(
  ReportRegistry.get("rep-sales-product")?.defaultStatuses?.includes("confirmed"),
  "تقارير المبيعات تعرّف حالاتها الافتراضية",
);
assert.equal(ReportRegistry.get("rep-sales-product")?.defaultStatuses?.includes("draft"), false);
console.log("report-contract: all checks passed");
