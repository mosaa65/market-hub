/**
 * اختبار تكاملي لتقريري «المنتهية والمنخفضة» و«الراكدة» على قاعدة بيانات وهمية في الذاكرة
 * تحاكي استعلامات PostgREST التي يستخدمها المحمّل (eq/in/is/gt/gte/lt/lte/order/range/limit).
 * التشغيل: npx tsx src/lib/reports/__tests__/inventory-health-reports.test.ts
 */
import assert from "node:assert/strict";
import {
  computeLowStockReport,
  computeSlowMovingReport,
} from "../execution/inventory-health-reports";

type Row = Record<string, any>;

function fakeSupabase(tables: Record<string, Row[]>) {
  const reads: string[] = [];
  const builder = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const orders: string[] = [];
    let range: [number, number] | null = null;
    let limit: number | null = null;
    const q: any = {
      select: () => q,
      eq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] === v)), q),
      is: (c: string, v: any) => ((rows = rows.filter((r) => (r[c] ?? null) === v)), q),
      in: (c: string, vs: any[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), q),
      gt: (c: string, v: any) => ((rows = rows.filter((r) => r[c] > v)), q),
      gte: (c: string, v: any) => ((rows = rows.filter((r) => r[c] >= v)), q),
      lt: (c: string, v: any) => ((rows = rows.filter((r) => r[c] < v)), q),
      lte: (c: string, v: any) => ((rows = rows.filter((r) => r[c] <= v)), q),
      not: () => q,
      or: () => q,
      neq: (c: string, v: any) => ((rows = rows.filter((r) => r[c] !== v)), q),
      order: (c: string) => (orders.push(c), q),
      range: (a: number, b: number) => ((range = [a, b]), q),
      limit: (n: number) => ((limit = n), q),
      then: (resolve: any, reject: any) => {
        let out = [...rows].sort((a, b) => {
          for (const c of orders) {
            if (a[c] < b[c]) return -1;
            if (a[c] > b[c]) return 1;
          }
          return 0;
        });
        if (range) out = out.slice(range[0], range[1] + 1);
        if (limit != null) out = out.slice(0, limit);
        return Promise.resolve({ data: out, error: null }).then(resolve, reject);
      },
    };
    return q;
  };
  return {
    reads,
    from: (table: string) => {
      reads.push(table);
      return builder(table);
    },
    rpc: async () => ({ data: false, error: null }),
  };
}

const P = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const W1 = "10000000-0000-4000-8000-000000000001";
const W2 = "10000000-0000-4000-8000-000000000002";
const C1 = "20000000-0000-4000-8000-000000000001";

const position = (item: number, wh: string, quantity: number, min: number | null) => ({
  item_id: P(item),
  item_name_ar: `صنف ${item}`,
  sku: `SKU-${item}`,
  warehouse_id: wh,
  warehouse_name_ar: wh === W1 ? "الرئيسي" : "الفرعي",
  quantity,
  min_stock: min,
  base_uom_name_ar: "حبة",
  costing_method: "weighted_average",
});
const layer = (id: number, item: number, wh: string, quantity: number, value: number) => ({
  id: `30000000-0000-4000-8000-00000000000${id}`,
  product_id: P(item),
  warehouse_id: wh,
  owner_type: "COMPANY",
  owner_id: null,
  quantity,
  total_value: value,
  last_unit_cost: value && quantity ? value / quantity : 0,
});
let mid = 0;
const move = (
  item: number,
  wh: string,
  qty: number,
  at: string,
  source: string,
  type?: string,
) => ({
  movement_id: `40000000-0000-4000-8000-${String(++mid).padStart(12, "0")}`,
  product_id: P(item),
  warehouse_id: wh,
  quantity: qty,
  created_at: at,
  movement_type: type ?? null,
  source_type: source,
  owner_type: "COMPANY",
  owner_id: null,
});

const db = fakeSupabase({
  inventory_low_stock: [
    position(1, W1, -49000, 10), // سالب كبير
    position(2, W1, 0, 20), // نافد
    position(3, W1, 4, 10), // منخفض
    position(4, W1, 100, 10), // متوفر
    position(5, W1, 30, null), // بلا حد أدنى
    position(6, W1, 50, 5), // راكد: آخر صرف قبل 150 يوماً
    position(6, W2, 8, 5), // نفس الصنف يتحرك في مستودع آخر
    position(7, W1, 12, 5), // لم يتحرك أبداً
  ],
  products: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
    id: P(n),
    category_id: n <= 3 ? C1 : null,
    is_sellable: true,
    is_purchasable: true,
  })),
  categories: [{ id: C1, name: "Raw", name_ar: "مواد خام" }],
  item_cost_layers: [
    layer(1, 1, W1, -49000, -98000), // تكلفة 2
    layer(2, 3, W1, 4, 40), // تكلفة 10
    layer(3, 4, W1, 100, 500),
    layer(4, 6, W1, 50, 250), // تكلفة 5
    layer(5, 6, W2, 8, 40),
    layer(6, 7, W1, 12, 0), // بلا قيمة ولا آخر تكلفة
  ],
  stock_movement_report_rows: [
    move(6, W1, -3, "2026-07-30T10:00:00Z", "sales_invoice", "sale"),
    move(6, W1, 60, "2026-12-01T10:00:00Z", "purchase_invoice", "purchase"),
    move(6, W1, 5, "2026-12-10T10:00:00Z", "stock_adjustment", "adjustment"),
    move(6, W2, -2, "2026-12-20T10:00:00Z", "sales_invoice", "sale"),
    move(3, W1, -30, "2026-12-15T10:00:00Z", "sales_invoice", "sale"),
    move(3, W1, -60, "2026-11-15T10:00:00Z", "sales_invoice", "sale"),
  ],
  purchase_invoices: [
    { id: "50000000-0000-4000-8000-000000000001", warehouse_id: W1, status: "draft" },
    { id: "50000000-0000-4000-8000-000000000002", warehouse_id: W1, status: "posted" },
  ],
  purchase_invoice_items: [
    {
      invoice_id: "50000000-0000-4000-8000-000000000001",
      product_id: P(2),
      quantity: 3,
      base_quantity: 15,
    },
    {
      invoice_id: "50000000-0000-4000-8000-000000000002",
      product_id: P(2),
      quantity: 999,
      base_quantity: 999,
    },
  ],
  stock_transfers: [],
  stock_transfer_items: [],
});

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`✓ ${name}`);
}

const byKey = (rows: Row[], item: number, wh = W1) =>
  rows.find((r) => r.product_id === P(item) && r.warehouse_id === wh) ??
  rows.find((r) => (r.item_id ?? r.product_id) === P(item) && r.warehouse_id === wh);

await test("المنتهية: الافتراضي يعرض السالب والنافد والمنخفض فقط", async () => {
  const { rows, metrics } = await computeLowStockReport(db, { endDate: "2026-12-27" });
  const statuses = rows.map((r: Row) => r.stock_status).sort();
  assert.ok(
    statuses.every((s: string) => ["negative_balance", "out_of_stock", "low_stock"].includes(s)),
  );
  assert.equal(metrics.negativeCount, 1);
  assert.equal(metrics.outOfStockCount, 1);
  assert.equal(metrics.lowStockCount, 1);
});

await test("المنتهية: الرصيد السالب يُقترح له سد العجز كاملاً + الحد الأدنى", async () => {
  const { rows } = await computeLowStockReport(db, { endDate: "2026-12-27" });
  const neg = byKey(rows, 1)!;
  assert.equal(neg.negative_quantity, 49000);
  assert.equal(neg.shortage, 49010);
  assert.equal(neg.suggested_order_quantity, 49010);
  assert.equal(neg.unit_cost, 2);
  assert.equal(neg.negative_exposure_value, 98000);
  assert.equal(neg.suggested_order_value, 98020);
});

await test("المنتهية: شراء المسودة فقط يُخصم من المقترح، والمرحّل لا يُحسب", async () => {
  const { rows } = await computeLowStockReport(db, { endDate: "2026-12-27" });
  const out = byKey(rows, 2)!;
  assert.equal(out.open_purchase_qty, 15);
  assert.equal(out.suggested_order_quantity, 5);
  assert.equal(out.cost_source, "NO_COST");
  assert.equal(out.suggested_order_value, null);
});

await test("المنتهية: فلتر الحالة يعرض المتوفر وما بلا حد أدنى عند طلبه", async () => {
  const { rows } = await computeLowStockReport(db, {
    endDate: "2026-12-27",
    statuses: ["available", "no_min_level"],
  });
  const items = rows.map((r: Row) => r.stock_status);
  assert.ok(items.includes("available"));
  assert.ok(items.includes("no_min_level"));
  assert.ok(!items.includes("low_stock"));
});

await test("المنتهية: فلتر التصنيف", async () => {
  const { rows } = await computeLowStockReport(db, { endDate: "2026-12-27", categoryIds: [C1] });
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r: Row) => r.category_name === "مواد خام"));
});

await test("المنتهية: مدة التوريد والأمان ترفع المقترح بحسب الاستهلاك", async () => {
  const { rows } = await computeLowStockReport(db, {
    endDate: "2026-12-27",
    consumptionDays: 90,
    leadTimeDays: 10,
    safetyDays: 5,
  });
  const low = byKey(rows, 3)!;
  // استهلاك 90 في 90 يوماً = 1/يوم ← نقطة الطلب max(10, 10+5) = 15 ← المقترح 15 − 4 = 11
  assert.equal(low.avg_daily_usage, 1);
  assert.equal(low.reorder_point, 15);
  assert.equal(low.suggested_order_quantity, 11);
});

await test("الراكدة: آخر صرف قديم يُصنَّف راكداً رغم شراء وتسوية حديثين", async () => {
  const { rows } = await computeSlowMovingReport(db, { endDate: "2026-12-27" });
  const row = byKey(rows, 6)!;
  assert.equal(row.movement_class, "stagnant");
  assert.equal(row.last_sale_at?.slice(0, 10), "2026-07-30");
  assert.equal(row.last_purchase_at?.slice(0, 10), "2026-12-01");
  assert.equal(row.stock_value, 250);
  assert.equal(row.active_elsewhere, "yes");
});

await test("الراكدة: صنف لم يتحرك أبداً بلا تكلفة يظهر مع توصية إضافة تكلفة", async () => {
  const { rows } = await computeSlowMovingReport(db, { endDate: "2026-12-27" });
  const row = byKey(rows, 7)!;
  assert.equal(row.movement_class, "never_moved");
  assert.equal(row.cost_source, "NO_COST");
  assert.match(String(row.recommendations), /تكلفة/);
});

await test("الراكدة: الصنف النشط لا يظهر افتراضياً، والقيمة المجمّدة صحيحة", async () => {
  const { rows, metrics } = await computeSlowMovingReport(db, { endDate: "2026-12-27" });
  assert.equal(byKey(rows, 6, W2), undefined);
  assert.equal(byKey(rows, 3), undefined);
  // الراكد (250) + صنف 4 بلا أي صرف (500)؛ صنف 7 بلا تكلفة لا يُضاف بقيمة مخترعة.
  assert.equal(metrics.immobilizedValue, 750);
});

await test("الراكدة: العتبات المخصصة تغيّر التصنيف", async () => {
  const { rows } = await computeSlowMovingReport(db, {
    endDate: "2026-12-27",
    stagnantDays: 120,
  });
  assert.equal(byKey(rows, 6)!.movement_class, "dead");
});

await test("التقريران قراءة فقط: لا كتابة على أي جدول", async () => {
  assert.ok(!db.reads.some((t) => /insert|update|delete/i.test(t)));
});

console.log(`\n${passed} اختبار ناجح`);
