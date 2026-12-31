/**
 * اختبارات مهام المهندس الثاني:
 *  - اقتصاديات مرتجعات المشتريات
 *  - المقارنة بفترة مخصصة
 *  - التقارير التحليلية الجديدة (الكاشير، المرتجعات، الخسارة، الساعات، أسعار الشراء)
 *  - حماية أعمدة التكلفة
 *  - جلب كل الصفحات للطباعة
 *  - عربية النصوص الظاهرة للتعريفات الجديدة
 *
 * تشغيل: npx tsx src/lib/reports/__tests__/engineer2-reports.test.ts
 */
import assert from "node:assert/strict";
import { applyCostVisibility } from "../cost-visibility";
import {
  PurchaseAccumulator,
  PurchaseReturnAccumulator,
  purchaseAfterReturns,
  purchaseReturnFigures,
} from "../line-economics";
import { loadAllReportPages } from "../load-all-pages";
import { resolveComparePeriod } from "../report-period";
import {
  businessHourOf,
  computeLossMakingItemsRows,
  computePurchasePriceAnalysisRows,
  computeSalesByCashierRows,
  computeSalesHourlyRows,
  computeSalesReturnsAnalysisRows,
} from "../execution/calculations/analytics";

// 1. مرتجعات المشتريات
{
  const purchases = new PurchaseAccumulator();
  purchases.addRow({
    quantity: 10,
    unit_cost: 100,
    tax: 50,
    total: 1050,
    net_amount: 1000,
    allocated_additional_cost: 100,
  });
  const returns = new PurchaseReturnAccumulator();
  returns.add(
    purchaseReturnFigures(
      { quantity: 2, tax: 10, total: 210, landed_cost_amount: 20 },
      { quantity: 10, net_amount: 1000, unit_cost: 100, allocated_additional_cost: 100 },
    ),
  );
  const after = purchaseAfterReturns(purchases.result(), returns);
  assert.equal(after.netPurchasesAfterReturns, 800);
  assert.equal(after.inventoryCostAfterReturns, 880); // 1100 - (200 + 20)
}

// 2. المقارنة بفترة مخصصة
{
  const custom = resolveComparePeriod(
    { from: "2026-12-01", to: "2026-12-15" },
    "custom",
    { from: "2026-10-01", to: "2026-10-15" },
  );
  assert.deepEqual(custom, { from: "2026-10-01", to: "2026-10-15" });
  const invalid = resolveComparePeriod(
    { from: "2026-12-01", to: "2026-12-15" },
    "custom",
    { from: "2026-10-20", to: "2026-10-10" },
  );
  assert.equal(invalid, null);
}

// 3. المبيعات حسب الكاشير + المرتجعات + الأصناف الخاسرة + الساعات بتوقيت المنشأة
{
  const lines = [
    {
      invoice_id: "inv-1",
      created_at: "2026-12-01T21:30:00.000Z", // 00:30 بتوقيت المنشأة (UTC+3)
      created_by: "u1",
      product_id: "p1",
      sku: "SKU-1",
      item_name_ar: "أرز بسمتي",
      quantity: 2,
      unit_price: 50,
      tax: 0,
      total: 100,
      net_amount: 100,
      line_cost: 70,
    },
    {
      invoice_id: "inv-2",
      created_at: "2026-12-02T10:15:00.000Z", // 13:15 بتوقيت المنشأة (UTC+3)
      created_by: "u1",
      product_id: "p2",
      sku: "SKU-2",
      item_name_ar: "سكر أبيض",
      quantity: 1,
      unit_price: 40,
      tax: 0,
      total: 40,
      net_amount: 40,
      line_cost: 55, // خسارة 15
    },
  ];
  const returns = [
    {
      return_id: "ret-1",
      created_by: "u1",
      product_id: "p1",
      sku: "SKU-1",
      item_name_ar: "أرز بسمتي",
      quantity: 1,
      tax: 0,
      total: 50,
      original: { quantity: 2, net_amount: 100, line_cost: 70 },
    },
  ];

  const byCashier = computeSalesByCashierRows(lines, returns, new Map([["u1", "أحمد"]]));
  assert.equal(byCashier.rows.length, 1);
  assert.equal(byCashier.rows[0].cashier_name, "أحمد");
  assert.equal(byCashier.rows[0].invoice_count, 2);
  assert.equal(byCashier.rows[0].net_after_returns, 90); // 140 - 50
  assert.equal(byCashier.rows[0].gross_margin, 0); // (50 - 35) + (40 - 55)

  const retAnalysis = computeSalesReturnsAnalysisRows(returns, 140);
  assert.equal(retAnalysis.rows[0].net_returns, 50);
  assert.equal(retAnalysis.rows[0].share_pct, 100);
  assert.equal(retAnalysis.metrics.returnRatePct, 35.71);

  const losses = computeLossMakingItemsRows(lines, returns);
  assert.equal(losses.rows.length, 1);
  assert.equal(losses.rows[0].product_id, "p2");
  assert.equal(losses.rows[0].gross_margin, -15);

  assert.equal(businessHourOf("2026-12-01T21:30:00.000Z"), 0);
  assert.equal(businessHourOf("2026-12-02T10:15:00.000Z"), 13);
  const hourly = computeSalesHourlyRows(lines);
  assert.deepEqual(
    hourly.rows.map((r) => r.hour_number),
    [0, 13],
  );
  assert.equal(hourly.metrics.netSales, 140);
}

// 4. تحليل أسعار الشراء
{
  const priceAnalysis = computePurchasePriceAnalysisRows([
    {
      created_at: "2026-12-01T08:00:00.000Z",
      product_id: "p1",
      sku: "SKU-1",
      item_name_ar: "دقيق",
      quantity: 10,
      unit_cost: 50,
    },
    {
      created_at: "2026-12-15T08:00:00.000Z",
      product_id: "p1",
      sku: "SKU-1",
      item_name_ar: "دقيق",
      quantity: 10,
      unit_cost: 60,
    },
  ]);
  assert.equal(priceAnalysis.rows[0].min_unit_cost, 50);
  assert.equal(priceAnalysis.rows[0].max_unit_cost, 60);
  assert.equal(priceAnalysis.rows[0].avg_unit_cost, 55);
  assert.equal(priceAnalysis.rows[0].last_unit_cost, 60);
  assert.equal(priceAnalysis.rows[0].price_change_pct, 20);
  assert.equal(priceAnalysis.metrics.increasedCount, 1);
}

// 5. حماية أعمدة التكلفة الجديدة
{
  const hidden = applyCostVisibility(false, {
    rows: [
      {
        product_name: "دقيق",
        unit_cost: 50,
        entered_unit_cost: 50,
        additional_costs: 5,
        inventory_cost: 55,
        inventory_cost_after_returns: 44,
        min_unit_cost: 50,
        max_unit_cost: 60,
        avg_unit_cost: 55,
        last_unit_cost: 60,
        price_change_pct: 20,
      },
    ],
    metrics: {
      additionalCosts: 5,
      inventoryCost: 55,
      returnedAdditionalCosts: 1,
      returnedInventoryCost: 11,
      inventoryCostAfterReturns: 44,
    },
    meta: {},
  });
  for (const key of [
    "unit_cost",
    "entered_unit_cost",
    "additional_costs",
    "inventory_cost",
    "inventory_cost_after_returns",
    "min_unit_cost",
    "max_unit_cost",
    "avg_unit_cost",
    "last_unit_cost",
    "price_change_pct",
  ]) {
    assert.equal(key in hidden.rows[0], false, `يجب حجب العمود ${key}`);
  }
  assert.equal(hidden.meta.costHidden, true);
}

// 6. جلب كل الصفحات للطباعة
async function verifyPagination() {
  const data = Array.from({ length: 25 }, (_, i) => ({ id: i + 1 }));
  let calls = 0;
  const result = await loadAllReportPages(
    async ({ page, pageSize }) => {
      calls += 1;
      const start = (page - 1) * pageSize;
      return { rows: data.slice(start, start + pageSize), totalRowCount: 25, metrics: { total: 25 } };
    },
    { pageSize: 10 },
  );
  assert.equal(calls, 3);
  assert.equal(result.rows.length, 25);
}

// 7. التحقق من أن جميع نصوص التقارير التحليلية الجديدة عربية فقط
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const LATIN_TEXT_RE = /[A-Za-z]/;
const registrySrc = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../registry/analytics-reports.ts"),
  "utf8",
);
for (const match of registrySrc.matchAll(/(?:titleAr|descriptionAr|rowGrainAr):\s*"([^"]+)"/g)) {
  assert.equal(LATIN_TEXT_RE.test(match[1]), false, `نص لاتيني غير مسموح: ${match[1]}`);
}

void verifyPagination().then(() => {
  console.log("engineer2-reports: all checks passed");
});
