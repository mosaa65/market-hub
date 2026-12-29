/**
 * Vortex ERP — اختبارات تقرير حركة الموردين والأصناف (T1 – T30)
 * تشغيل: npm run test:report-supplier-items
 *
 * الجزء الأول: المحرك النقي (الحساب والإسناد والمطابقة).
 * الجزء الثاني: طبقة الجلب عبر عميل Supabase وهمي في الذاكرة (فلترة الحالات،
 * الجلب على دفعات > 1,000، تكلفة مرتجع البيع من الحركة، رصيد نهاية الفترة، فلاتر العرض).
 */
import assert from "node:assert/strict";
import {
  buildSupplierItemReport,
  type ProductInfo,
  type RawPurchaseLine,
  type RawPurchaseReturnLine,
  type RawSalesLine,
  type RawSalesReturnLine,
  type SupplierInfo,
  type SupplierItemEngineInput,
} from "../supplier-item-movement-engine";
import {
  applyRowFilters,
  loadSupplierItemReport,
} from "../execution/supplier-item-movement.functions";
import { REPORT_SUPPLIERS_ITEM_MOVEMENT } from "../registry/supplier-item-reports";
import { ReportRegistry } from "../registry";
import { isCostColumn } from "../cost-visibility";

let passed = 0;
const results: string[] = [];
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    results.push(`✔ ${name}`);
  } catch (err) {
    results.push(`✘ ${name}\n   ${(err as Error).message}`);
    process.exitCode = 1;
  }
}

const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";
const P1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const P2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const P3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
let seq = 0;
const id = () => `id-${++seq}`;

function pl(
  o: Partial<RawPurchaseLine> & {
    supplier_id: string | null;
    product_id: string;
    quantity: number;
    unit_cost: number;
  },
): RawPurchaseLine {
  const gross = o.quantity * o.unit_cost;
  const net = o.net_amount === undefined ? gross : o.net_amount;
  return {
    line_id: id(),
    invoice_id: o.invoice_id ?? id(),
    invoice_number: "PI",
    created_at: o.created_at ?? "2026-11-10T10:00:00Z",
    status: "confirmed",
    tax: 0,
    total: Number(net) + Number(o.tax ?? 0),
    allocated_additional_cost: 0,
    currency_code: "YER",
    ...o,
    net_amount: net,
  } as RawPurchaseLine;
}
function prl(
  o: Partial<RawPurchaseReturnLine> & {
    supplier_id: string | null;
    product_id: string;
    quantity: number;
    total: number;
  },
): RawPurchaseReturnLine {
  return {
    line_id: id(),
    return_id: o.return_id ?? id(),
    return_number: "PR",
    created_at: "2026-11-12T10:00:00Z",
    invoice_id: null,
    tax: 0,
    currency_code: "YER",
    ...o,
  } as RawPurchaseReturnLine;
}
function sl(
  o: Partial<RawSalesLine> & {
    product_id: string;
    quantity: number;
    net_amount: number;
    line_cost: number | null;
  },
): RawSalesLine {
  return {
    line_id: id(),
    invoice_id: o.invoice_id ?? id(),
    invoice_number: "SI",
    created_at: "2026-11-15T10:00:00Z",
    status: "confirmed",
    tax: 0,
    total: o.net_amount + Number(o.tax ?? 0),
    currency_code: "YER",
    ...o,
  } as RawSalesLine;
}
function srl(
  o: Partial<RawSalesReturnLine> & {
    product_id: string;
    quantity: number;
    total: number;
    cost: number | null;
  },
): RawSalesReturnLine {
  return {
    line_id: id(),
    return_id: o.return_id ?? id(),
    return_number: "SR",
    created_at: "2026-11-18T10:00:00Z",
    invoice_id: null,
    tax: 0,
    currency_code: "YER",
    ...o,
  } as RawSalesReturnLine;
}

const products = new Map<string, ProductInfo>([
  [P1, { id: P1, name: "سكر", sku: "SUG", unit_name: "كيلو", category_id: "c1" }],
  [P2, { id: P2, name: "أرز", sku: "RIC", unit_name: "كيلو", category_id: "c2" }],
  [P3, { id: P3, name: "زيت", sku: "OIL", unit_name: "لتر", category_id: "c1" }],
]);
const suppliers = new Map<string, SupplierInfo>([
  [S1, { id: S1, name: "مورد أ", is_active: true }],
  [S2, { id: S2, name: "مورد ب", is_active: false }],
]);

function run(partial: Partial<SupplierItemEngineInput>) {
  return buildSupplierItemReport({
    purchases: [],
    purchaseReturns: [],
    sales: [],
    salesReturns: [],
    products,
    suppliers,
    stock: new Map(),
    baseCurrency: "YER",
    ...partial,
  });
}
const row = (r: ReturnType<typeof run>, s: string | null, p: string) => {
  const found = r.rows.find((x) => x.supplier_id === s && x.product_id === p);
  assert.ok(found, `row ${s}/${p} missing`);
  return found!;
};
const allChecksPass = (r: ReturnType<typeof run>) => {
  for (const c of r.checks)
    assert.ok(c.passed, `check ${c.key} failed: ${c.expected} vs ${c.actual}`);
};

async function main() {
  await test("T1 شراء صنف من مورد واحد ثم بيعه", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 100 })],
      sales: [sl({ product_id: P1, quantity: 4, net_amount: 600, line_cost: 400 })],
      stock: new Map([[P1, { quantity: 6, value: 600 }]]),
    });
    const x = row(r, S1, P1);
    assert.equal(x.attribution, "exclusive");
    assert.equal(x.purchase_qty, 10);
    assert.equal(x.purchase_net, 1000);
    assert.equal(x.sales_qty, 4);
    assert.equal(x.net_sales_value, 600);
    assert.equal(x.item_cogs, 400);
    assert.equal(x.item_gross_profit, 200);
    assert.equal(x.item_margin_pct, 33.33);
    assert.equal(x.stock_qty, 6);
    assert.equal(r.suppliers[0].exclusive_gross_profit, 200);
    allChecksPass(r);
  });

  await test("T2/T25 صنف من موردين: وسم مشترك وعدم تكرار المبيعات في الإجمالي", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 100 }),
        pl({ supplier_id: S2, product_id: P1, quantity: 5, unit_cost: 110 }),
      ],
      sales: [sl({ product_id: P1, quantity: 8, net_amount: 1200, line_cost: 840 })],
    });
    const a = row(r, S1, P1);
    const b = row(r, S2, P1);
    assert.equal(a.attribution, "shared");
    assert.equal(a.supplier_count, 2);
    assert.equal(b.net_sales_value, 1200);
    assert.ok(b.flags.includes("INACTIVE_SUPPLIER"));
    assert.equal(r.totals.netSalesValue, 1200, "الإجمالي العام لا يكرر المبيعات");
    assert.equal(r.totals.totalPurchaseNet, 1550);
    assert.equal(r.totals.sharedItemCount, 1);
    assert.equal(r.checks.find((c) => c.key === "shared_sales_overlap")!.difference, 1200);
    assert.equal(r.suppliers.find((s) => s.supplier_id === S1)!.exclusive_net_sales_value, 0);
    assert.equal(r.suppliers.find((s) => s.supplier_id === S1)!.related_net_sales_value, 1200);
    allChecksPass(r);
  });

  await test("T3 شراء كمية وبيع جزء منها ونسبة التصريف", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 20, unit_cost: 10 })],
      sales: [sl({ product_id: P1, quantity: 5, net_amount: 75, line_cost: 50 })],
      stock: new Map([[P1, { quantity: 15, value: 150 }]]),
    });
    const x = row(r, S1, P1);
    assert.equal(x.sell_through_pct, 25);
    assert.equal(x.stock_qty, 15);
  });

  await test("T4/T6 مرتجع شراء جزئي وكامل", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 100 }),
        pl({ supplier_id: S1, product_id: P2, quantity: 3, unit_cost: 50 }),
      ],
      purchaseReturns: [
        prl({ supplier_id: S1, product_id: P1, quantity: 2, total: 200 }),
        prl({ supplier_id: S1, product_id: P2, quantity: 3, total: 150 }),
      ],
    });
    assert.equal(row(r, S1, P1).net_purchase_qty, 8);
    assert.equal(row(r, S1, P1).net_purchase_value, 800);
    assert.equal(row(r, S1, P2).net_purchase_qty, 0);
    assert.equal(row(r, S1, P2).net_purchase_value, 0);
    assert.equal(r.totals.totalPurchaseReturns, 350);
    allChecksPass(r);
  });

  await test("T5/T7/T20 مرتجع بيع جزئي وكامل يعكس التكلفة الفعلية", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 100 }),
        pl({ supplier_id: S1, product_id: P2, quantity: 10, unit_cost: 10 }),
      ],
      sales: [
        sl({ product_id: P1, quantity: 5, net_amount: 750, line_cost: 500 }),
        sl({ product_id: P2, quantity: 2, net_amount: 40, line_cost: 20 }),
      ],
      salesReturns: [
        srl({ product_id: P1, quantity: 1, total: 150, cost: 100 }),
        srl({ product_id: P2, quantity: 2, total: 40, cost: 20 }),
      ],
    });
    const a = row(r, S1, P1);
    assert.equal(a.net_sales_qty, 4);
    assert.equal(a.net_sales_value, 600);
    assert.equal(a.item_cogs, 400);
    assert.equal(a.item_gross_profit, 200);
    const b = row(r, S1, P2);
    assert.equal(b.net_sales_value, 0);
    assert.equal(b.item_cogs, 0);
    assert.equal(b.item_gross_profit, 0);
    assert.equal(b.item_margin_pct, null, "صافي مبيعات صفري ← هامش غير معرّف لا قسمة على صفر");
    allChecksPass(r);
  });

  await test("T8 اختلاف أسعار الشراء: المتوسط المرجح وآخر سعر", () => {
    const r = run({
      purchases: [
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 10,
          unit_cost: 100,
          created_at: "2026-11-01T00:00:00Z",
        }),
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 30,
          unit_cost: 120,
          created_at: "2026-11-20T00:00:00Z",
        }),
      ],
    });
    const x = row(r, S1, P1);
    assert.equal(x.avg_purchase_unit_cost, 115);
    assert.equal(x.last_purchase_unit_cost, 120);
    assert.equal(x.last_purchase_date, "2026-11-20T00:00:00Z");
    assert.equal(x.purchase_invoice_count, 2);
  });

  await test("T9 اختلاف أسعار البيع: الصافي مجموع الأسطر الفعلية", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 10 })],
      sales: [
        sl({ product_id: P1, quantity: 1, net_amount: 15, line_cost: 10 }),
        sl({ product_id: P1, quantity: 2, net_amount: 36, line_cost: 20 }),
      ],
    });
    assert.equal(row(r, S1, P1).net_sales_value, 51);
    assert.equal(row(r, S1, P1).item_gross_profit, 21);
  });

  await test("T10/T11 الخصومات والضرائب خارج الصافي", () => {
    const r = run({
      purchases: [
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 10,
          unit_cost: 100,
          net_amount: 900,
          tax: 135,
        }),
      ],
      sales: [sl({ product_id: P1, quantity: 2, net_amount: 270, tax: 40.5, line_cost: 180 })],
    });
    const x = row(r, S1, P1);
    assert.equal(x.purchase_gross, 1000);
    assert.equal(x.purchase_discount, 100);
    assert.equal(x.purchase_net, 900);
    assert.equal(x.purchase_tax, 135);
    assert.equal(x.net_sales_value, 270);
    assert.equal(x.item_gross_profit, 90);
  });

  await test("T12 العملات: الحساب بالعملة الأساسية ووسم العملة الأجنبية", () => {
    const r = run({
      purchases: [
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 2,
          unit_cost: 5300,
          currency_code: "USD",
          original_total: 20,
          exchange_rate: 530,
        }),
      ],
    });
    const x = row(r, S1, P1);
    assert.equal(x.purchase_net, 10600, "القيمة الأساسية لا الأصلية");
    assert.deepEqual(x.currencies, ["USD"]);
    assert.ok(x.flags.includes("MULTI_CURRENCY"));
    assert.equal(r.totals.foreignCurrencyDocuments, 1);
  });

  await test("T13 وحدات القياس: الكميات بوحدة الأساس", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P3, quantity: 24, unit_cost: 5 })],
      sales: [sl({ product_id: P3, quantity: 6, net_amount: 48, line_cost: 30 })],
    });
    const x = row(r, S1, P3);
    assert.equal(x.purchase_qty, 24);
    assert.equal(x.unit_name, "لتر");
    assert.equal(x.net_sales_qty, 6);
  });

  await test("T14 تكلفة مخزنية مختلفة عن سعر الشراء: الربح من التكلفة الفعلية", () => {
    const r = run({
      purchases: [
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 10,
          unit_cost: 100,
          allocated_additional_cost: 50,
        }),
      ],
      sales: [sl({ product_id: P1, quantity: 2, net_amount: 300, line_cost: 190 })],
    });
    const x = row(r, S1, P1);
    assert.equal(x.purchase_cost_total, 1050);
    assert.equal(x.avg_purchase_unit_cost, 105);
    assert.equal(x.item_cogs, 190, "لا تُستبدل بسعر الشراء (210)");
    assert.equal(x.item_gross_profit, 110);
  });

  await test("T15 مبيعات صنف دون مشتريات في الفترة (ربط تاريخي) وغير المرتبط", () => {
    const r = run({
      sales: [sl({ product_id: P2, quantity: 3, net_amount: 90, line_cost: 60 })],
      extraLinks: [{ supplier_id: S1, product_id: P2 }],
    });
    const x = row(r, S1, P2);
    assert.equal(x.purchase_qty, 0);
    assert.equal(x.net_sales_value, 90);
    assert.ok(x.flags.includes("NO_PURCHASES_IN_PERIOD"));
    const r2 = run({ sales: [sl({ product_id: P2, quantity: 3, net_amount: 90, line_cost: 60 })] });
    assert.equal(r2.rows.length, 0);
    assert.equal(r2.totals.unlinkedSalesValue, 90);
    allChecksPass(r2);
  });

  await test("T16 مشتريات بلا مبيعات", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 5, unit_cost: 10 })],
    });
    const x = row(r, S1, P1);
    assert.equal(x.sales_qty, 0);
    assert.equal(x.item_cogs, null);
    assert.ok(x.flags.includes("NO_SALES"));
  });

  await test("T17 صنف في عدة مستودعات: الرصيد مجموع المستودعات", async () => {
    const db = fakeSupabase({
      ...emptyTables(),
      purchase_register: [purchaseRow("a", S1, P1, 5, 10)],
      inventory: [
        { id: "i1", product_id: P1, quantity: 7, owner_type: "COMPANY", warehouse_id: "w1" },
        { id: "i2", product_id: P1, quantity: 3, owner_type: "COMPANY", warehouse_id: "w2" },
        { id: "i3", product_id: P1, quantity: 100, owner_type: "CONSIGNMENT", warehouse_id: "w2" },
      ],
    });
    const { report } = await loadSupplierItemReport(db, {});
    assert.equal(report.rows[0].stock_qty, 10, "رصيد الشركة فقط من المستودعين");
  });

  await test("T18 رصيد سالب يوسم ولا يصفّر", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 5, unit_cost: 10 })],
      sales: [sl({ product_id: P1, quantity: 7, net_amount: 105, line_cost: 70 })],
      stock: new Map([[P1, { quantity: -2, value: 0 }]]),
    });
    const x = row(r, S1, P1);
    assert.equal(x.stock_qty, -2);
    assert.ok(x.flags.includes("NEGATIVE_STOCK"));
    assert.ok(x.flags.includes("SALES_EXCEED_SUPPLY"));
    assert.equal(r.totals.negativeStockItems, 1);
  });

  await test("T19 تكلفة صفر معروفة تختلف عن تكلفة غير محسوبة", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 1, unit_cost: 0 }),
        pl({ supplier_id: S1, product_id: P2, quantity: 1, unit_cost: 10 }),
      ],
      sales: [
        sl({ product_id: P1, quantity: 1, net_amount: 10, line_cost: 0 }),
        sl({ product_id: P2, quantity: 1, net_amount: 20, line_cost: null }),
      ],
    });
    assert.equal(row(r, S1, P1).item_cogs, 0);
    assert.equal(row(r, S1, P1).item_gross_profit, 10);
    assert.equal(row(r, S1, P2).item_cogs, null);
    assert.ok(row(r, S1, P2).flags.includes("UNCOSTED_SALES"));
    assert.equal(r.totals.uncostedLines, 1);
    assert.equal(r.totals.uncostedNetSales, 20);
    assert.equal(r.totals.grossProfit, 10, "غير المحسوبة خارج وعاء الربح");
    assert.equal(r.totals.grossMarginPct, 100);
  });

  await test("T21 كسور عشرية دقيقة بلا فقدان", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 0.1, unit_cost: 0.1, net_amount: 0.01 }),
        pl({ supplier_id: S1, product_id: P1, quantity: 0.2, unit_cost: 0.1, net_amount: 0.02 }),
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 1.0005,
          unit_cost: 3,
          net_amount: "3.0015" as any,
        }),
      ],
    });
    const x = row(r, S1, P1);
    assert.equal(x.purchase_qty, 1.3005);
    assert.equal(x.purchase_net, 3.03, "التقريب بعد التجميع لا قبله");
    const r2 = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 1, unit_cost: 0.005, net_amount: 0.005 }),
        pl({ supplier_id: S1, product_id: P1, quantity: 1, unit_cost: 0.005, net_amount: 0.005 }),
      ],
    });
    assert.equal(row(r2, S1, P1).purchase_net, 0.01, "0.005+0.005 = 0.01 لا 0.02");
  });

  await test("T23 ترتيب زمني مختلف عن ترتيب الإدخال", () => {
    const r = run({
      purchases: [
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 1,
          unit_cost: 50,
          created_at: "2026-11-25T00:00:00Z",
        }),
        pl({
          supplier_id: S1,
          product_id: P1,
          quantity: 1,
          unit_cost: 40,
          created_at: "2026-11-02T00:00:00Z",
        }),
      ],
    });
    assert.equal(row(r, S1, P1).last_purchase_unit_cost, 50);
  });

  await test("T26 مورد لديه أصناف كثيرة (2,000 صنف)", () => {
    const many = new Map(products);
    const purchases: RawPurchaseLine[] = [];
    for (let i = 0; i < 2000; i++) {
      const pid = `p-${i}`;
      many.set(pid, { id: pid, name: `صنف ${i}` });
      purchases.push(pl({ supplier_id: S1, product_id: pid, quantity: 1, unit_cost: 1.5 }));
    }
    const r = run({ purchases, products: many });
    assert.equal(r.rows.length, 2000);
    assert.equal(r.suppliers[0].item_count, 2000);
    assert.equal(r.totals.totalPurchaseNet, 3000);
    allChecksPass(r);
  });

  await test("T27/T28/T29 مطابقة الإجماليات والمبيعات والتكلفة مع المصادر", () => {
    const r = run({
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 10, unit_cost: 10 }),
        pl({ supplier_id: S2, product_id: P2, quantity: 10, unit_cost: 20 }),
        pl({ supplier_id: null, product_id: P3, quantity: 4, unit_cost: 5 }),
      ],
      purchaseReturns: [prl({ supplier_id: S2, product_id: P2, quantity: 1, total: 23, tax: 3 })],
      sales: [
        sl({ product_id: P1, quantity: 3, net_amount: 45, line_cost: 30 }),
        sl({ product_id: P2, quantity: 2, net_amount: 50, line_cost: 40 }),
        sl({ product_id: P3, quantity: 1, net_amount: 8, line_cost: 5 }),
      ],
      salesReturns: [srl({ product_id: P1, quantity: 1, total: 15, cost: 10 })],
    });
    allChecksPass(r);
    const sumSupplierPurch = r.suppliers.reduce((a, s) => a + s.net_purchase_value, 0);
    assert.equal(sumSupplierPurch, r.totals.netPurchaseValue);
    assert.equal(r.totals.netPurchaseValue, 300);
    assert.equal(r.totals.netSalesValue, 88);
    assert.equal(r.totals.totalCogs, 65);
    assert.equal(r.totals.grossProfit, 23);
    assert.ok(
      r.rows.some((x) => x.supplier_id === null && x.supplier_name === "مشتريات بلا مورد محدد"),
    );
  });

  await test("T30 كل عمود في التعريف موجود في الصف، وأعمدة التكلفة محمية", () => {
    const r = run({
      purchases: [pl({ supplier_id: S1, product_id: P1, quantity: 1, unit_cost: 1 })],
    });
    const keys = Object.keys(r.rows[0]);
    for (const c of REPORT_SUPPLIERS_ITEM_MOVEMENT.columns)
      assert.ok(keys.includes(c.key), `عمود ${c.key} غير موجود في الصف`);
    for (const k of [
      "item_cogs",
      "item_gross_profit",
      "item_margin_pct",
      "stock_value",
      "totalCogs",
      "grossProfit",
      "grossMarginPct",
    ])
      assert.ok(isCostColumn(k), `${k} يجب أن يكون عمود تكلفة`);
    assert.equal(
      ReportRegistry.get("rep-suppliers-item-movement")?.viewTemplate,
      "supplier_item_movement",
    );
  });

  await test("T22/T24 استبعاد المسودة والملغاة والجلب على دفعات لأكثر من 1,000 مستند", async () => {
    const purchaseRows: any[] = [];
    for (let i = 0; i < 1500; i++)
      purchaseRows.push(purchaseRow(`pi-${String(i).padStart(5, "0")}`, S1, P1, 1, 2, `inv-${i}`));
    purchaseRows.push({
      ...purchaseRows[0],
      purchase_item_id: "draft-1",
      status: "draft",
      net_amount: 999,
      total: 999,
    });
    purchaseRows.push({
      ...purchaseRows[0],
      purchase_item_id: "cancel-1",
      status: "cancelled",
      net_amount: 999,
      total: 999,
    });
    const db = fakeSupabase({
      ...emptyTables(),
      purchase_register: purchaseRows,
      sales_register: [
        {
          invoice_item_id: "s1",
          invoice_id: "si1",
          created_at: "2026-11-11T00:00:00Z",
          status: "confirmed",
          product_id: P1,
          quantity: 3,
          tax: 0,
          total: 9,
          net_amount: 9,
          line_cost: 6,
          warehouse_id: "w1",
        },
        {
          invoice_item_id: "s2",
          invoice_id: "si2",
          created_at: "2026-11-11T00:00:00Z",
          status: "draft",
          product_id: P1,
          quantity: 50,
          tax: 0,
          total: 500,
          net_amount: 500,
          line_cost: 100,
          warehouse_id: "w1",
        },
      ],
      sales_return_register: [
        {
          return_item_id: "r1",
          return_id: "ret1",
          created_at: "2026-11-12T00:00:00Z",
          product_id: P1,
          base_quantity: 1,
          tax: 0,
          total: 3,
          warehouse_id: "w1",
        },
      ],
      stock_movements: [
        {
          id: "m1",
          source_type: "sales_return",
          source_id: "ret1",
          product_id: P1,
          quantity: 1,
          total_cost: 2,
          owner_type: "COMPANY",
          created_at: "2026-11-12T00:00:00Z",
          warehouse_id: "w1",
        },
        {
          id: "m2",
          source_type: "purchase_invoice",
          source_id: "x",
          product_id: P1,
          quantity: 5,
          total_cost: 10,
          owner_type: "COMPANY",
          created_at: "2026-12-05T00:00:00Z",
          warehouse_id: "w1",
        },
      ],
      inventory: [
        { id: "i1", product_id: P1, quantity: 1503, owner_type: "COMPANY", warehouse_id: "w1" },
      ],
      item_cost_layers: [
        { id: "l1", product_id: P1, total_value: 3006, owner_type: "COMPANY", warehouse_id: "w1" },
      ],
      products: [
        { id: P1, name: "Sugar", name_ar: "سكر", sku: "SUG", category_id: null, base_uom_id: "u1" },
      ],
      units: [{ id: "u1", name: "kg", name_ar: "كيلو" }],
      company_settings: [{ id: 1, currency: "yer" }],
    });
    const { report } = await loadSupplierItemReport(db, {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    const x = report.rows[0];
    assert.equal(report.rows.length, 1);
    assert.equal(x.purchase_invoice_count, 1500, "كل الصفحات مجلوبة لا أول 1,000");
    assert.equal(x.purchase_net, 3000, "المسودة والملغاة مستبعدتان");
    assert.equal(x.sales_qty, 3);
    assert.equal(x.sales_return_qty, 1);
    assert.equal(x.item_cogs, 4, "6 − تكلفة حركة المرتجع الفعلية 2");
    assert.equal(x.stock_qty, 1503);
    assert.equal(x.stock_qty_period_end, 1498, "الرصيد الحالي − حركات ما بعد نهاية الفترة");
    assert.equal(x.stock_value, 3006);
    assert.equal(x.unit_name, "كيلو");
    assert.equal(report.totals.baseCurrency, "YER");
    assert.ok(db.maxRangeSeen <= 500, "كل طلب لا يتجاوز دفعة 500");
  });

  await test("فلتر المورد يقصر المبيعات على أصنافه، وفلتر بلا مورد", async () => {
    const db = fakeSupabase({
      ...emptyTables(),
      purchase_register: [purchaseRow("a", S1, P1, 1, 1), purchaseRow("b", S2, P2, 1, 1)],
      sales_register: [
        {
          invoice_item_id: "s1",
          invoice_id: "x1",
          created_at: "2026-11-11T00:00:00Z",
          status: "confirmed",
          product_id: P1,
          quantity: 1,
          tax: 0,
          total: 5,
          net_amount: 5,
          line_cost: 1,
        },
        {
          invoice_item_id: "s2",
          invoice_id: "x2",
          created_at: "2026-11-11T00:00:00Z",
          status: "confirmed",
          product_id: P2,
          quantity: 1,
          tax: 0,
          total: 7,
          net_amount: 7,
          line_cost: 1,
        },
      ],
      products: [
        { id: P1, name_ar: "سكر" },
        { id: P2, name_ar: "أرز" },
      ],
      suppliers: [
        { id: S1, name: "مورد أ" },
        { id: S2, name: "مورد ب" },
      ],
    });
    const { report } = await loadSupplierItemReport(db, { supplierIds: [S1] });
    assert.equal(report.rows.length, 1);
    assert.equal(report.totals.netSalesValue, 5);
    assert.equal(report.totals.unlinkedSalesValue, 0, "مبيعات أصناف المورد الآخر لا تُجلب أصلًا");
    const none = await loadSupplierItemReport(db, { unknownSupplierOnly: true });
    assert.equal(none.report.rows.length, 0);
  });

  await test("الربط التاريخي يظهر مورد الصنف المشترى قبل الفترة", async () => {
    const db = fakeSupabase({
      ...emptyTables(),
      purchase_register: [
        { ...purchaseRow("old", S1, P1, 10, 1), created_at: "2026-05-01T00:00:00Z" },
      ],
      sales_register: [
        {
          invoice_item_id: "s1",
          invoice_id: "x1",
          created_at: "2026-11-11T00:00:00Z",
          status: "confirmed",
          product_id: P1,
          quantity: 2,
          tax: 0,
          total: 4,
          net_amount: 4,
          line_cost: 2,
        },
      ],
      suppliers: [{ id: S1, name: "مورد أ" }],
    });
    const period = await loadSupplierItemReport(db, {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
    assert.equal(period.report.rows.length, 0);
    assert.equal(period.report.totals.unlinkedSalesValue, 4);
    const all = await loadSupplierItemReport(db, {
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      linkScope: "all_time",
    });
    assert.equal(all.report.rows.length, 1);
    assert.equal(all.report.rows[0].net_sales_value, 4);
    assert.equal(all.report.rows[0].purchase_qty, 0);
  });

  await test("فلاتر العرض تعيد بناء الإجماليات على الصفوف الظاهرة فقط", () => {
    const input: SupplierItemEngineInput = {
      purchases: [
        pl({ supplier_id: S1, product_id: P1, quantity: 1, unit_cost: 10 }),
        pl({ supplier_id: S1, product_id: P2, quantity: 1, unit_cost: 20 }),
        pl({ supplier_id: S2, product_id: P2, quantity: 1, unit_cost: 30 }),
      ],
      purchaseReturns: [],
      sales: [sl({ product_id: P2, quantity: 1, net_amount: 40, line_cost: 25 })],
      salesReturns: [],
      products,
      suppliers,
      stock: new Map(),
      baseCurrency: "YER",
    };
    const report = buildSupplierItemReport(input);
    const shared = applyRowFilters({ report, input }, { attribution: "shared" });
    assert.equal(shared.rows.length, 2);
    assert.equal(shared.totals.totalPurchaseNet, 50);
    assert.equal(shared.totals.netSalesValue, 40);
    for (const c of shared.checks) assert.ok(c.passed, c.key);
    const search = applyRowFilters({ report, input }, { search: "سكر" });
    assert.equal(search.rows.length, 1);
    assert.equal(search.totals.netSalesValue, 0);
  });

  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.length} اختبار ناجح`);
}

function purchaseRow(
  lineId: string,
  supplier: string | null,
  product: string,
  quantity: number,
  unitCost: number,
  invoice = `inv-${lineId}`,
) {
  return {
    purchase_item_id: lineId,
    invoice_id: invoice,
    invoice_number: `P-${lineId}`,
    created_at: "2026-11-10T10:00:00Z",
    supplier_id: supplier,
    status: "confirmed",
    product_id: product,
    quantity,
    unit_cost: unitCost,
    tax: 0,
    total: quantity * unitCost,
    net_amount: quantity * unitCost,
    allocated_additional_cost: 0,
    currency_code: "YER",
    warehouse_id: "w1",
  };
}
function emptyTables(): Record<string, any[]> {
  return {
    purchase_register: [],
    purchase_return_register: [],
    sales_register: [],
    sales_return_register: [],
    stock_movements: [],
    inventory: [],
    item_cost_layers: [],
    products: [],
    units: [],
    categories: [],
    suppliers: [],
    company_settings: [{ id: 1, currency: "YER" }],
  };
}

/** عميل Supabase وهمي يطبق الفلاتر المستخدمة فعليًا (eq/in/is/gte/lte/gt/lt/range). */
function fakeSupabase(tables: Record<string, any[]>) {
  const state = { maxRangeSeen: 0 };
  const alias = (cols: string) =>
    cols.split(",").map((c) => {
      const [a, b] = c.trim().split(":");
      return b ? { out: a, src: b } : { out: a, src: a };
    });
  const from = (table: string) => {
    const filters: Array<(r: any) => boolean> = [];
    let cols: { out: string; src: string }[] | null = null;
    let range: [number, number] | null = null;
    const exec = () => {
      let rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      if (cols)
        rows = rows.map((r) => Object.fromEntries(cols!.map((c) => [c.out, r[c.src] ?? null])));
      return rows;
    };
    const builder: any = {
      select(c: string) {
        cols = alias(c);
        return builder;
      },
      eq(k: string, v: any) {
        filters.push((r) => r[k] === v);
        return builder;
      },
      in(k: string, vs: any[]) {
        filters.push((r) => vs.includes(r[k]));
        return builder;
      },
      is(k: string, v: any) {
        filters.push((r) => (r[k] ?? null) === v);
        return builder;
      },
      gte(k: string, v: any) {
        filters.push((r) => String(r[k]) >= String(v));
        return builder;
      },
      lte(k: string, v: any) {
        filters.push((r) => String(r[k]) <= String(v));
        return builder;
      },
      gt(k: string, v: any) {
        filters.push((r) => String(r[k]) > String(v));
        return builder;
      },
      lt(k: string, v: any) {
        filters.push((r) => String(r[k]) < String(v));
        return builder;
      },
      order() {
        return builder;
      },
      range(a: number, b: number) {
        range = [a, b];
        state.maxRangeSeen = Math.max(state.maxRangeSeen, b - a + 1);
        return builder;
      },
      maybeSingle() {
        return Promise.resolve({ data: exec()[0] ?? null, error: null });
      },
      then(resolve: any, reject: any) {
        return Promise.resolve({ data: exec(), error: null, count: null }).then(resolve, reject);
      },
    };
    return builder;
  };
  return {
    from,
    rpc: async () => ({ data: false, error: null }),
    get maxRangeSeen() {
      return state.maxRangeSeen;
    },
  };
}

void main();
