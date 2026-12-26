/**
 * اختبارات بطاقات مؤشرات التقرير.
 * تشغيل: npx tsx src/lib/reports/__tests__/report-kpis.test.ts
 */
import assert from "node:assert/strict";
import { buildReportKpis, changeBetween, reportKpiDomain } from "../report-kpis";

assert.equal(reportKpiDomain({ domain: "sales" }), "sales");
assert.equal(reportKpiDomain({ domain: "purchases" }), "purchases");
assert.equal(
  reportKpiDomain({ domain: "sales", dataProviderId: "dp-purchase-register" }),
  "purchases",
);
assert.equal(reportKpiDomain({ domain: "inventory" }), null);
assert.equal(reportKpiDomain({ domain: "customers" }), "customers");
assert.equal(
  reportKpiDomain({ domain: "suppliers", dataProviderId: "dp-purchase-register" }),
  "suppliers",
);

// العملاء: بطاقات الذمم تظهر فقط حين يعيدها الخادم، وإلا تبقى بطاقات المبيعات.
{
  const withoutLedger = buildReportKpis("customers", { netSales: 100, invoiceCount: 2 }, null, {
    canViewCost: false,
  });
  assert.deepEqual(
    withoutLedger.map((k) => k.key),
    ["netSales", "invoiceCount"],
  );
  const withLedger = buildReportKpis(
    "customers",
    { receivables: 40, collected: 60, collectionRate: 60, overdueAmount: 10, netSales: 100 },
    null,
    { canViewCost: false },
  );
  assert.deepEqual(
    withLedger.map((k) => k.key),
    ["receivables", "collected", "collectionRate", "overdueAmount", "netSales"],
  );
  const suppliers = buildReportKpis("suppliers", { payables: 5, netPurchases: 9 }, null, {
    canViewCost: true,
  });
  assert.deepEqual(
    suppliers.map((k) => k.key),
    ["payables", "netPurchases"],
  );
}

// ارتفاع المبيعات جيد، وارتفاع الخصومات ليس جيدًا.
assert.deepEqual(changeBetween(120, 100, true), {
  changePct: 20,
  direction: "up",
  isPositive: true,
});
assert.deepEqual(changeBetween(120, 100, false), {
  changePct: 20,
  direction: "up",
  isPositive: false,
});
// السابق صفر: لا نسبة، لكن الاتجاه صاعد.
assert.deepEqual(changeBetween(50, 0, true), {
  changePct: null,
  direction: "up",
  isPositive: true,
});
// قيمة مجهولة: لا اتجاه.
assert.deepEqual(changeBetween(null, 10, true), {
  changePct: null,
  direction: "neutral",
  isPositive: true,
});

const current = {
  netSales: 900,
  invoiceCount: 3,
  itemDiscounts: 100,
  grossMargin: 300,
  marginPercentage: 33.33,
  uncostedLines: 2,
};
const previous = { netSales: 1000, invoiceCount: 3, itemDiscounts: 50, grossMargin: null };

{
  const kpis = buildReportKpis("sales", current, previous, { canViewCost: true });
  assert.deepEqual(
    kpis.map((k) => k.key),
    ["netSales", "invoiceCount", "itemDiscounts", "grossMargin", "marginPercentage"],
  );
  const net = kpis[0];
  assert.equal(net.changePct, -10);
  assert.equal(net.isPositive, false);
  const margin = kpis[3];
  assert.equal(margin.previous, null); // تكلفة سابقة مجهولة لا تُعامل صفرًا
  assert.equal(margin.direction, "neutral");
  assert.equal(margin.hint, "يستبعد 2 بندًا بلا تكلفة");
  // مؤشر غير موجود في الفترة السابقة (marginPercentage) لا يعطي اتجاهًا.
  assert.equal(kpis[4].changePct, null);
}

// بلا صلاحية تكلفة: لا ربح ولا هامش.
assert.deepEqual(
  buildReportKpis("sales", current, null, { canViewCost: false }).map((k) => k.key),
  ["netSales", "invoiceCount", "itemDiscounts"],
);

// تكلفة غير محسوبة إطلاقًا.
{
  const kpis = buildReportKpis(
    "sales",
    { netSales: 10, grossMargin: null, marginPercentage: null },
    null,
    { canViewCost: true },
  );
  const margin = kpis.find((k) => k.key === "grossMargin");
  assert.equal(margin?.value, null);
  assert.equal(margin?.hint, "التكلفة غير محسوبة");
  // invoiceCount غير موجود في هذا المصدر فلا يُعرض.
  assert.equal(
    kpis.some((k) => k.key === "invoiceCount"),
    false,
  );
}

// المشتريات: ارتفاع مصاريف الشراء ليس جيدًا.
{
  const kpis = buildReportKpis(
    "purchases",
    { netPurchases: 500, invoiceCount: 2, additionalCosts: 40, inventoryCost: 540 },
    { netPurchases: 400, invoiceCount: 1, additionalCosts: 20, inventoryCost: 420 },
    { canViewCost: false },
  );
  assert.equal(kpis.length, 4);
  assert.equal(kpis[0].changePct, 25);
  assert.equal(kpis[2].isPositive, false);
}

console.log("report-kpis: all checks passed");
