/**
 * اختبارات حالة التقرير في الرابط.
 * تشغيل: npx tsx src/lib/reports/__tests__/report-url-state.test.ts
 */
import assert from "node:assert/strict";
import {
  countEntityFilters,
  parseReportSearch,
  serializeReportState,
  toServerFilters,
} from "../report-url-state";

const today = "2026-12-25";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

// رابط فارغ ← الشهر حتى اليوم، بلا مقارنة، ولا يُكتب شيء في الرابط.
{
  const s = parseReportSearch({}, today);
  assert.equal(s.from, "2026-12-01");
  assert.equal(s.to, "2026-12-25");
  assert.equal(s.compare, "none");
  assert.equal(s.group, null);
  const out = serializeReportState(s, today);
  assert.deepEqual(
    Object.values(out).filter((v) => v !== undefined),
    [],
  );
}

// كل الفترات تبقى كل الفترات بعد الذهاب والعودة.
{
  const s = parseReportSearch({ period: "all" }, today);
  assert.equal(s.from, "");
  assert.equal(s.to, "");
  const out = serializeReportState(s, today);
  assert.equal(out.period, "all");
  assert.deepEqual(toServerFilters(s), {});
}

// ذهاب وعودة كامل، وتصحيح فترة معكوسة، وتجاهل قيم غير صالحة.
{
  const s = parseReportSearch(
    {
      from: "2026-11-30",
      to: "2026-11-01",
      cmp: "last_year",
      q: "  أرز ",
      customers: `${A},bad-id,${B},${A}`,
      products: B,
      pm: "cash,credit",
      status: "confirmed",
      group: "product,customer",
      view: "grouped",
    },
    today,
  );
  assert.equal(s.from, "2026-11-01");
  assert.equal(s.to, "2026-11-30");
  assert.equal(s.compare, "last_year");
  assert.deepEqual(s.customerIds, [A, B]);
  assert.deepEqual(s.group, ["product", "customer"]);
  assert.equal(s.view, "grouped");
  assert.equal(countEntityFilters(s), 4);

  const server = toServerFilters(s);
  assert.deepEqual(server, {
    startDate: "2026-11-01",
    endDate: "2026-11-30",
    search: "أرز",
    customerIds: [A, B],
    productIds: [B],
    paymentMethods: ["cash", "credit"],
    statuses: ["confirmed"],
  });

  const again = parseReportSearch(serializeReportState(s, today), today);
  assert.deepEqual({ ...again, search: again.search.trim() }, { ...s, search: s.search.trim() });
}

// تاريخ غير صالح يعود للفترة الافتراضية، والمقارنة وطريقة العرض المجهولتان تُهملان.
{
  const s = parseReportSearch({ from: "2026-02-30", cmp: "x", view: "pie" }, today);
  assert.equal(s.from, "2026-12-01");
  assert.equal(s.to, today);
  assert.equal(s.compare, "none");
  assert.equal(s.view, null);
}

// «group» فارغ في الرابط يعني عرضًا تفصيليًا بلا أبعاد، لا الافتراضي.
assert.deepEqual(parseReportSearch({ group: "" }, today).group, []);

// التصنيفات وإعدادات التقرير الرقمية تُقرأ وتُكتب وتُحفظ مع التقرير المحفوظ.
{
  const s = parseReportSearch(
    {
      categories: `${A},bad,${B}`,
      rp: "slowDays-120,consumptionDays-60,minValue-1500.5,bad-x,-5,stagnantDays--3",
      status: "negative_balance,low_stock",
    },
    today,
  );
  assert.deepEqual(s.categoryIds, [A, B]);
  assert.deepEqual(s.params, { slowDays: 120, consumptionDays: 60, minValue: 1500.5 });
  assert.deepEqual(s.statuses, ["negative_balance", "low_stock"]);
  const out = serializeReportState(s, today);
  assert.equal(out.categories, `${A},${B}`);
  assert.equal(out.rp, "consumptionDays-60,minValue-1500.5,slowDays-120");
  assert.deepEqual(parseReportSearch(out, today).params, s.params);
  assert.deepEqual(toServerFilters(s).categoryIds, [A, B]);
  // إعداد سالب أو غير رقمي لا يُكتب في الرابط.
  const cleaned = serializeReportState({ ...s, params: { slowDays: -1, fastDays: NaN } }, today);
  assert.equal(cleaned.rp, undefined);
}

console.log("report-url-state: all checks passed");
