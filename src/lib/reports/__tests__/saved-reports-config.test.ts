/**
 * اختبارات إعدادات التقارير المحفوظة.
 * تشغيل: npx tsx src/lib/reports/__tests__/saved-reports-config.test.ts
 */
import assert from "node:assert/strict";
import {
  captureReportConfig,
  isConfigModified,
  legacyTemplateToSaved,
  parseSavedConfig,
  savedReportDomainPath,
  savedReportSearch,
  sortSavedReports,
  validateSavedReportName,
} from "../saved-reports/config";

const today = "2026-12-25";

// الحالة الافتراضية (الشهر حتى اليوم بلا فلاتر) تُحفظ فارغة، ولا تُعد معدّلة.
assert.deepEqual(captureReportConfig({}, today), { search: {} });
assert.equal(isConfigModified(captureReportConfig({}, today), null), false);

// معاملات غير الحالة (report وsaved) لا تدخل الإعدادات.
const config = captureReportConfig(
  {
    report: "rep-sales-product",
    saved: "x",
    from: "2026-11-01",
    to: "2026-11-30",
    q: "رز",
    view: "chart",
  },
  today,
);
assert.deepEqual(config.search, { from: "2026-11-01", to: "2026-11-30", q: "رز", view: "chart" });
assert.equal(isConfigModified(config, null), true);
assert.equal(isConfigModified(config, { search: { ...config.search } }), false);
assert.equal(isConfigModified(config, { search: { ...config.search, q: "سكر" } }), true);

// حفظ ثم استعادة: فتح التقرير المحفوظ يعيد نفس الحالة تمامًا.
const saved = { id: "s1", reportId: "rep-sales-product", config };
const reopened = savedReportSearch(saved);
assert.equal(reopened.report, "rep-sales-product");
assert.equal(reopened.saved, "s1");
assert.deepEqual(captureReportConfig(reopened, today), config);

// إعدادات تالفة أو مفاتيح مجهولة تُهمل.
assert.deepEqual(parseSavedConfig({ search: { q: "a", evil: "x", from: 5 } }), {
  search: { q: "a" },
});
assert.deepEqual(parseSavedConfig(null), { search: {} });

assert.equal(savedReportDomainPath("operations_audit"), "/reports/operations-audit");
assert.equal(savedReportDomainPath("sales"), "/reports/sales");

// نقل القوالب القديمة من localStorage.
const legacy = legacyTemplateToSaved({
  id: "custom-tpl-1",
  name: "  مبيعات العملاء  ",
  domain: "sales",
  baseReportId: "rep-sales-product",
  groupBy: "customer",
  viewTemplate: "grouped_ranking",
  createdAt: "2026-01-01",
});
assert.equal(legacy.name, "مبيعات العملاء");
assert.equal(legacy.reportId, "rep-sales-product");
assert.deepEqual(legacy.config.search, { group: "customer", view: "grouped" });

// الترتيب: المثبّت أولًا ثم الأحدث فتحًا.
const sorted = sortSavedReports([
  { name: "ب", isPinned: false, lastOpenedAt: "2026-12-20" },
  { name: "أ", isPinned: true, lastOpenedAt: null },
  { name: "ج", isPinned: false, lastOpenedAt: "2026-12-24" },
]);
assert.deepEqual(
  sorted.map((r) => r.name),
  ["أ", "ج", "ب"],
);

// التحقق من الاسم.
const existing = [{ id: "1", name: "شهري" }];
assert.equal(validateSavedReportName("  ", existing), "اكتب اسمًا للتقرير");
assert.equal(validateSavedReportName("شهري", existing), "يوجد تقرير محفوظ بهذا الاسم");
assert.equal(validateSavedReportName("شهري", existing, "1"), null);
assert.equal(validateSavedReportName("ا".repeat(81), existing), "الاسم أطول من 80 حرفًا");

console.log("saved-reports-config: all checks passed");
