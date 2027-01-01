import { describe, expect, it } from "vitest";
import {
  EMPTY_PERIOD,
  computeAnalytics,
  metric,
  pickGranularity,
  rangeDays,
  type PeriodRows,
  type Snapshot,
} from "@/lib/analytics/analytics-engine";

const snapshot: Snapshot = {
  products: [
    {
      id: "p1",
      name: "Sugar",
      name_ar: "سكر",
      cost_price: 8,
      min_stock: 5,
      categories: { name: "Food", name_ar: "غذاء" },
      brands: { name: "A" },
    },
    {
      id: "p2",
      name: "Oil",
      name_ar: "زيت",
      cost_price: 20,
      min_stock: 10,
      categories: { name: "Food", name_ar: "غذاء" },
    },
    {
      id: "p3",
      name: "Soap",
      name_ar: "صابون",
      cost_price: 3,
      min_stock: 0,
      categories: { name: "Home", name_ar: "منزل" },
    },
  ],
  inventory: [
    {
      product_id: "p1",
      quantity: 100,
      warehouse_id: "w1",
      warehouses: { name: "Main", name_ar: "الرئيسي" },
    },
    {
      product_id: "p2",
      quantity: 4,
      warehouse_id: "w1",
      warehouses: { name: "Main", name_ar: "الرئيسي" },
    },
    { product_id: "p3", quantity: 0, warehouse_id: "w1" },
  ],
  costLayers: [{ product_id: "p1", quantity: 100, total_value: 1000 }],
  customers: [
    { id: "c1", name: "Ali", created_at: "2020-01-01T00:00:00Z", balance: 300 },
    { id: "c2", name: "Sara", created_at: "2026-12-02T10:00:00Z", balance: 0 },
    { id: "cash", name: "Cash", is_system: true, balance: 0 },
  ],
  allocations: [{ expense_line_id: "l1", amount: 40 }],
};

const current: PeriodRows = {
  ...EMPTY_PERIOD,
  sales: [
    {
      id: "s1",
      total: 100,
      paid: 100,
      payment_method: "cash",
      created_at: "2026-12-01T09:00:00",
      customer_id: "c1",
    },
    {
      id: "s2",
      total: 200,
      paid: 50,
      payment_method: "card",
      created_at: "2026-12-03T18:00:00",
      customer_id: "c1",
    },
    {
      id: "s3",
      total: 100,
      paid: 100,
      payment_method: "cash",
      created_at: "2026-12-03T18:30:00",
      customer_id: "c2",
    },
    {
      id: "s4",
      total: 50,
      paid: 50,
      payment_method: "cash",
      created_at: "2026-12-05T11:00:00",
      customer_id: "cash",
    },
  ],
  items: [
    { product_id: "p1", quantity: 10, total: 150, invoice_id: "s1" },
    { product_id: "p2", quantity: 5, total: 300, invoice_id: "s2" },
  ],
  returns: [{ id: "r1", total: 50, created_at: "2026-12-04T10:00:00", customer_id: "c1" }],
  returnItems: [{ product_id: "p2", quantity: 1, total: 50 }],
  saleCosts: [
    { product_id: "p1", total_cost: -80, source_id: "s1", created_at: "2026-12-01T09:00:00" },
    { product_id: "p2", total_cost: 100, source_id: "s2", created_at: "2026-12-03T18:00:00" },
  ],
  returnCosts: [
    { product_id: "p2", total_cost: 20, source_id: "r1", created_at: "2026-12-04T10:00:00" },
  ],
  expenses: [
    {
      id: "e1",
      total_amount: 100,
      expense_date: "2026-12-02",
      expense_lines: [
        { id: "l1", net_amount: 100, expense_categories: { name: "Rent", name_ar: "إيجار" } },
      ],
    },
  ],
  purchases: [{ total: 500, created_at: "2026-12-02T08:00:00" }],
};

const range = { from: "2026-12-01", to: "2026-12-07" };

describe("analytics engine", () => {
  const result = computeAnalytics({
    range,
    current,
    compareRange: { from: "2026-11-24", to: "2026-11-30" },
    previous: {
      ...EMPTY_PERIOD,
      sales: [
        { id: "x", total: 200, paid: 200, created_at: "2026-11-25T10:00:00", customer_id: "c9" },
      ],
    },
    snapshot,
    isAr: true,
  });

  it("computes net sales, COGS and profit with returns and allocations", () => {
    expect(result.kpis.grossSales.value).toBe(450);
    expect(result.kpis.returns.value).toBe(50);
    expect(result.kpis.netSales.value).toBe(400);
    expect(result.kpis.cogs.value).toBe(160); // 80 + 100 − 20
    expect(result.kpis.grossProfit.value).toBe(240);
    expect(result.kpis.expenses.value).toBe(60); // 100 − 40 allocated to production
    expect(result.kpis.netProfit.value).toBe(180);
    expect(result.kpis.grossMargin.value).toBeCloseTo(60);
  });

  it("compares with the previous period", () => {
    expect(result.kpis.netSales.previous).toBe(200);
    expect(result.kpis.netSales.change).toBeCloseTo(100);
    expect(result.customers.lapsed).toBe(1);
    expect(result.timeline[1].previousRevenue).toBe(200);
  });

  it("builds a timeline of daily buckets", () => {
    expect(result.granularity).toBe("day");
    expect(result.timeline).toHaveLength(7);
    expect(result.timeline[2].revenue).toBe(300);
    expect(result.timeline[3].revenue).toBe(-50);
    expect(result.timeline[1].expenses).toBe(60);
  });

  it("treats the system cash customer as walk-in", () => {
    expect(result.customers.walkInOrders).toBe(1);
    expect(result.customers.active).toBe(2);
    expect(result.customers.top[0].name).toBe("Ali");
    expect(result.customers.top[0].spend).toBe(250);
    expect(result.customers.newCount).toBe(1);
    expect(result.customers.receivables).toBe(300);
  });

  it("values stock from cost layers and flags stock alerts", () => {
    expect(result.inventory.value).toBe(100 * 10 + 4 * 20);
    expect(result.inventory.outOfStock.map((s) => s.id)).toEqual(["p3"]);
    expect(result.inventory.lowStock.map((s) => s.id)).toEqual(["p2"]);
    expect(result.inventory.slowMovers).toHaveLength(0);
  });

  it("ranks products with margin net of returns", () => {
    const oil = result.products.find((p) => p.id === "p2")!;
    expect(oil.revenue).toBe(250);
    expect(oil.qty).toBe(4);
    expect(oil.cost).toBe(80);
    expect(oil.margin).toBeCloseTo(68);
  });

  it("locates the peak weekday and hour", () => {
    expect(result.peak.hour).toBe(18);
    expect(result.heatmap.max).toBe(300);
  });

  it("adds outstanding credit to the payment mix", () => {
    const unpaid = result.payments.find((p) => p.key === "__unpaid");
    expect(unpaid?.value).toBe(150);
  });
});

describe("analytics helpers", () => {
  it("picks bucket size by range length", () => {
    expect(pickGranularity(30)).toBe("day");
    expect(pickGranularity(120)).toBe("week");
    expect(pickGranularity(365)).toBe("month");
    expect(rangeDays({ from: "2026-01-01", to: "2026-12-31" })).toBe(365);
  });
  it("returns null change when the previous value is zero", () => {
    expect(metric(10, 0).change).toBeNull();
    expect(metric(10, null).change).toBeNull();
    expect(metric(15, 10).change).toBeCloseTo(50);
  });
});

describe("analytics C4 accounting accuracy", () => {
  it("excludes VAT tax from sales, returns, product margins, and net profit", () => {
    const vatPeriod: PeriodRows = {
      ...EMPTY_PERIOD,
      sales: [
        {
          id: "inv-vat",
          subtotal: 1000,
          discount: 100,
          tax: 135,
          total: 1035,
          paid: 535,
          advance_applied: 200,
          payment_method: "cash",
          created_at: "2026-12-01T10:00:00",
          customer_id: "c1",
        },
      ],
      items: [{ product_id: "p1", quantity: 10, tax: 135, total: 1135, invoice_id: "inv-vat" }],
      returns: [
        {
          id: "ret-vat",
          subtotal: 100,
          tax: 15,
          total: 115,
          created_at: "2026-12-02T10:00:00",
          customer_id: "c1",
        },
      ],
      returnItems: [{ product_id: "p1", quantity: 1, tax: 15, total: 115 }],
      saleCosts: [
        {
          product_id: "p1",
          total_cost: 500,
          source_id: "inv-vat",
          created_at: "2026-12-01T10:00:00",
        },
      ],
      returnCosts: [
        {
          product_id: "p1",
          total_cost: 50,
          source_id: "ret-vat",
          created_at: "2026-12-02T10:00:00",
        },
      ],
      ledgerExpenses: [
        { code: "5221", name_ar: "رواتب", amount: 120 },
        { code: "5611", name_ar: "إهلاك", amount: 30 },
      ],
    };

    const res = computeAnalytics({ range, current: vatPeriod, snapshot, isAr: true });
    expect(res.kpis.grossSales.value).toBe(900); // 1035 - 135 VAT
    expect(res.kpis.returns.value).toBe(100); // 115 - 15 VAT
    expect(res.kpis.netSales.value).toBe(800);
    expect(res.kpis.cogs.value).toBe(450); // 500 - 50
    expect(res.kpis.grossProfit.value).toBe(350);
    expect(res.kpis.expenses.value).toBe(150); // includes ledger payroll + depreciation
    expect(res.kpis.netProfit.value).toBe(200);
    expect(res.kpis.collected.value).toBe(335); // 535 paid - 200 advance_applied
    const prod = res.products.find((p) => p.id === "p1")!;
    // (1135 - 135) * (1 - 100/1000) - (115 - 15) = 900 - 100 = 800
    expect(prod.revenue).toBe(800);
  });

  it("M3: places backdated invoices on invoice_date rather than created_at in the timeline", () => {
    const backdatedPeriod: PeriodRows = {
      ...EMPTY_PERIOD,
      sales: [
        {
          id: "inv-backdated",
          total: 250,
          tax: 0,
          invoice_date: "2026-12-06",
          created_at: "2026-12-01T08:00:00Z",
          customer_id: "c1",
        },
      ],
    };
    const res = computeAnalytics({ range, current: backdatedPeriod, snapshot, isAr: true });
    expect(res.timeline[0].revenue).toBe(0);
    expect(res.timeline[5].revenue).toBe(250);
  });
});
