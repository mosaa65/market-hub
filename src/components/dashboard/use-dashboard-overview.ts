/**
 * بيانات لوحة التحكم — استعلام واحد مركّز (useQuery) لكل الفترة المختارة، بنفس نمط
 * اللوحة السابق: قراءة الصفوف الضرورية فقط ثم التجميع في المتصفح (سريع وخفيف).
 *
 * الاستعلامات تعمل بـ Promise.all ولها معاملة آمنة: أي جدول غير موجود أو محجوز
 * بالصلاحيات يُعيد صفرًا بدل كسر اللوحة كلها.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toSystemDigits } from "@/lib/format-preferences";
import { paymentMethodLabel as paymentMethodLabelFromCatalog } from "@/lib/payments/payment-methods";
import {
  type DashboardPeriodMode,
  type DashboardPeriodRange,
  getDashboardPeriod,
  dateKey,
} from "@/components/dashboard/dashboard-period";

const db = supabase as any;

async function safeList<T = any>(
  query: PromiseLike<{ data: T[] | null; error: any }>,
): Promise<T[]> {
  try {
    const res = await query;
    if (!res || res.error) return [];
    return (res.data ?? []) as T[];
  } catch {
    return [];
  }
}

export interface DashboardOverview {
  range: DashboardPeriodRange;
  /** بطاقات الإجماليات الرئيسية (الفترة المختارة). */
  sales: {
    total: number;
    discount: number;
    count: number;
    paid: number;
    unpaid: number;
    avg: number;
    prevTotal: number;
  };
  expenses: { total: number; paid: number; unpaid: number; count: number; prevTotal: number };
  purchases: {
    total: number;
    paid: number;
    owed: number;
    count: number;
    prevTotal: number;
  };
  receipts: { total: number; count: number; avg: number; customers: number; prevTotal: number };
  payments: { total: number; count: number; avg: number; suppliers: number; prevTotal: number };
  returns: { salesTotal: number; salesCount: number; purchaseTotal: number; purchaseCount: number };
  hr: {
    activeEmployees: number;
    totalEmployees: number;
    payrollTotal: number;
    payrollDeductions: number;
    payrollNet: number;
    payrollRuns: number;
    payrollEmployees: number;
  };
  production: {
    orders: number;
    postedOrders: number;
    totalCost: number;
    materialCost: number;
    conversionCost: number;
    outputCost: number;
  };
  milling: {
    documents: number;
    feeRevenue: number;
    milledKg: number;
    milledBags: number;
    operationCosts: number;
  };
  inventory: {
    lowStockCount: number;
    outOfStockCount: number;
    totalProducts: number;
    healthyCount: number;
  };
  /** عناصر ثابتة (آخر 30 يومًا / لحظية) للقوائم السفلية. */
  fixed: {
    topProducts: Array<{ qty: number; total: number; product: any }>;
    recent: any[];
    lowStock: any[];
    topDebtors: any[];
    receivables: number;
    customersCount: number;
    daily: Array<{ day: string; revenue: number; orders: number }>;
  };
  paySplit: Record<string, number>;
  /** مقاييس الفترة السابقة المقابلة — لمؤشرات الاتجاه في كل البطاقات. */
  prev: {
    sales: Omit<DashboardOverview["sales"], "prevTotal">;
    expenses: Omit<DashboardOverview["expenses"], "prevTotal">;
    purchases: Omit<DashboardOverview["purchases"], "prevTotal">;
    receipts: Omit<DashboardOverview["receipts"], "prevTotal">;
    payments: Omit<DashboardOverview["payments"], "prevTotal">;
    returns: DashboardOverview["returns"];
    payroll: Omit<DashboardOverview["hr"], "activeEmployees" | "totalEmployees">;
    production: DashboardOverview["production"];
    milling: DashboardOverview["milling"];
  };
}

type Row = Record<string, any>;

function sum(rows: Row[], field: string): number {
  return rows.reduce((acc, r) => acc + (Number(r[field]) || 0), 0);
}

function isExcludedInvoiceStatus(status: unknown): boolean {
  const s = String(status ?? "").toLowerCase();
  return s === "draft" || s === "cancelled" || s === "canceled";
}

/** مقاييس الفترة الواحدة (تُستخدم للحالية والسابقة). */
async function fetchRangeMetrics(range: DashboardPeriodRange) {
  const [salesRows, expenseRows, purchaseRows, receiptRows, paymentRows] = await Promise.all([
    safeList(
      db
        .from("sales_invoices")
        .select("id,total,paid,discount,status,created_at,payment_method,customer_id")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(5000),
    ),
    safeList(
      db
        .from("expense_entries")
        .select("id,total_amount,paid_amount,status,expense_date")
        .in("status", ["POSTED", "PARTIALLY_PAID", "PAID", "CLOSED"])
        .gte("expense_date", range.startDay)
        .lte("expense_date", range.endDay)
        .limit(5000),
    ),
    safeList(
      db
        .from("purchase_invoices")
        .select("id,total,paid,status,created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(5000),
    ),
    safeList(
      db
        .from("customer_payments")
        .select("id,amount,payment_date,customer_id,created_at")
        .gte("payment_date", range.startDay)
        .lte("payment_date", range.endDay)
        .limit(5000),
    ),
    safeList(
      db
        .from("supplier_payments")
        .select("id,amount,payment_date,supplier_id,created_at")
        .gte("payment_date", range.startDay)
        .lte("payment_date", range.endDay)
        .limit(5000),
    ),
  ]);

  const validSales = (salesRows as Row[]).filter((r) => !isExcludedInvoiceStatus(r.status));
  const validPurchases = (purchaseRows as Row[]).filter((r) => !isExcludedInvoiceStatus(r.status));

  const salesTotal = sum(validSales, "total");
  const salesPaid = sum(validSales, "paid");
  const expensesTotal = sum(expenseRows as Row[], "total_amount");
  const expensesPaid = sum(expenseRows as Row[], "paid_amount");

  return {
    validSales,
    sales: {
      total: salesTotal,
      discount: sum(validSales, "discount"),
      count: validSales.length,
      paid: salesPaid,
      unpaid: Math.max(0, salesTotal - salesPaid),
      avg: validSales.length ? salesTotal / validSales.length : 0,
    },
    expenses: {
      total: expensesTotal,
      paid: expensesPaid,
      unpaid: Math.max(0, expensesTotal - expensesPaid),
      count: (expenseRows as Row[]).length,
    },
    purchases: {
      total: sum(validPurchases, "total"),
      paid: sum(validPurchases, "paid"),
      owed: Math.max(0, sum(validPurchases, "total") - sum(validPurchases, "paid")),
      count: validPurchases.length,
    },
    receipts: {
      total: sum(receiptRows as Row[], "amount"),
      count: (receiptRows as Row[]).length,
      avg: (receiptRows as Row[]).length
        ? sum(receiptRows as Row[], "amount") / (receiptRows as Row[]).length
        : 0,
      customers: new Set((receiptRows as Row[]).map((r) => r.customer_id).filter(Boolean)).size,
    },
    payments: {
      total: sum(paymentRows as Row[], "amount"),
      count: (paymentRows as Row[]).length,
      avg: (paymentRows as Row[]).length
        ? sum(paymentRows as Row[], "amount") / (paymentRows as Row[]).length
        : 0,
      suppliers: new Set((paymentRows as Row[]).map((r) => r.supplier_id).filter(Boolean)).size,
    },
  };
}

/** مقاييس الفترة الإضافية (مرتجعات، إنتاج، رواتب، مطحنة) — للحالية والسابقة. */
async function fetchRangeExtras(range: DashboardPeriodRange) {
  const [
    salesReturnRows,
    purchaseReturnRows,
    productionRows,
    payrollRows,
    millingDocRows,
    millingLedgerRows,
    millingCostRows,
  ] = await Promise.all([
    safeList(
      db
        .from("sales_returns")
        .select("id,total,created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(2000),
    ),
    safeList(
      db
        .from("purchase_returns")
        .select("id,total,created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(2000),
    ),
    safeList(
      db
        .from("production_orders")
        .select("id,status,total_cost,material_cost,conversion_cost,output_cost,created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(2000),
    ),
    safeList(
      db
        .from("hr_payroll_runs")
        .select(
          "id,total_net,total_deductions,employee_count,status,hr_payroll_periods!inner(start_date,end_date)",
        )
        .lte("hr_payroll_periods.start_date", range.endDay)
        .gte("hr_payroll_periods.end_date", range.startDay)
        .limit(2000),
    ),
    safeList(
      db
        .from("milling_service_documents")
        .select("id,sales_invoices(total,discount),created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(2000),
    ),
    safeList(
      db
        .from("custody_ledger")
        .select("kg_out,bags_out,created_at")
        .eq("entry_type", "MILLING")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(5000),
    ),
    safeList(
      db
        .from("milling_operation_costs")
        .select("diesel_total_cost,direct_labor_cost,created_at")
        .gte("created_at", range.startIso)
        .lt("created_at", range.endIso)
        .limit(2000),
    ),
  ]);

  const prodRows = productionRows as Row[];
  const postedProd = prodRows.filter((r) => String(r.status) === "POSTED");
  const payRuns = (payrollRows as Row[]).filter(
    (r) => !["DRAFT", "REVERSED", "CANCELLED"].includes(String(r.status)),
  );
  const millDocs = millingDocRows as Row[];

  const millFeeRevenue = millDocs.reduce((acc, d) => {
    const invRow = d.sales_invoices;
    const inv = Array.isArray(invRow) ? invRow[0] : invRow;
    return acc + Math.max(0, Number(inv?.total ?? 0) - Number(inv?.discount ?? 0));
  }, 0);
  const payrollNet = sum(payRuns, "total_net");
  const payrollDeductions = sum(payRuns, "total_deductions");

  return {
    returns: {
      salesTotal: sum(salesReturnRows as Row[], "total"),
      salesCount: (salesReturnRows as Row[]).length,
      purchaseTotal: sum(purchaseReturnRows as Row[], "total"),
      purchaseCount: (purchaseReturnRows as Row[]).length,
    },
    payroll: {
      payrollTotal: payrollNet + payrollDeductions,
      payrollDeductions,
      payrollNet,
      payrollRuns: payRuns.length,
      payrollEmployees: payRuns.reduce((a, r) => a + (Number(r.employee_count) || 0), 0),
    },
    production: {
      orders: prodRows.length,
      postedOrders: postedProd.length,
      totalCost: sum(postedProd, "total_cost"),
      materialCost: sum(postedProd, "material_cost"),
      conversionCost: sum(postedProd, "conversion_cost"),
      outputCost: sum(postedProd, "output_cost"),
    },
    milling: {
      documents: millDocs.length,
      feeRevenue: millFeeRevenue,
      milledKg: sum(millingLedgerRows as Row[], "kg_out"),
      milledBags: sum(millingLedgerRows as Row[], "bags_out"),
      operationCosts:
        sum(millingCostRows as Row[], "diesel_total_cost") +
        sum(millingCostRows as Row[], "direct_labor_cost"),
    },
  };
}

async function fetchOverview(
  mode: DashboardPeriodMode,
  anchor: Date,
  isAr: boolean,
): Promise<DashboardOverview> {
  const range = getDashboardPeriod(mode, anchor);

  // ── النطاق الحالي + النطاق السابق (لحساب الاتجاه الحقيقي) ──────────────
  const prevRange: DashboardPeriodRange = {
    ...range,
    start: range.prevStart,
    end: range.prevEnd,
    startIso: range.prevStartIso,
    endIso: range.prevEndIso,
    startDay: range.prevStartDay,
    endDay: range.prevEndDay,
  };
  const [current, previous] = await Promise.all([
    fetchRangeMetrics(range),
    fetchRangeMetrics(prevRange),
  ]);

  // ── مقاييس إضافية (مرتجعات، إنتاج، رواتب، مطحنة) للفترتين لحساب الاتجاه ──
  const [extras, prevExtras, hrEmployeesRows] = await Promise.all([
    fetchRangeExtras(range),
    fetchRangeExtras(prevRange),
    safeList(db.from("hr_employees").select("id,status").limit(2000)),
  ]);
  const empRows = hrEmployeesRows as Row[];

  // ── استعلامات ثابتة (آخر 30 يومًا / لحظية) للقوائم السفلية ──────────────
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();

  const [products, inv, items, recent, customers, sales14] = await Promise.all([
    safeList(db.from("products").select("id,name,name_ar,min_stock,sale_price").limit(1500)),
    safeList(db.from("inventory").select("product_id,quantity").limit(3000)),
    safeList(
      db
        .from("sales_invoice_items")
        .select("product_id,quantity,total,invoice_id,sales_invoices!inner(created_at,customer_id)")
        .gte("sales_invoices.created_at", since30)
        .limit(3000),
    ),
    safeList(
      db
        .from("sales_invoices")
        .select("id,invoice_number,total,status,created_at,customers(name)")
        .gte("created_at", since14)
        .order("created_at", { ascending: false })
        .limit(8),
    ),
    safeList(db.from("customers").select("id,name,balance").eq("is_active", true).limit(1000)),
    safeList(
      db
        .from("sales_invoices")
        .select("total,status,created_at")
        .gte("created_at", since14)
        .limit(3000),
    ),
  ]);

  const sales14Valid = (sales14 as Row[]).filter((r) => !isExcludedInvoiceStatus(r.status));
  const daily: Array<{ day: string; revenue: number; orders: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000);
    const key = dateKey(d);
    const rows = sales14Valid.filter((r) => String(r.created_at ?? "").slice(0, 10) === key);
    const label = isAr
      ? new Intl.DateTimeFormat("ar", { day: "numeric", month: "numeric" }).format(d)
      : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit" }).format(d);
    daily.push({
      day: toSystemDigits(label),
      revenue: rows.reduce((a, r) => a + (Number(r.total) || 0), 0),
      orders: rows.length,
    });
  }

  const stockMap = new Map<string, number>();
  for (const r of inv as Row[]) {
    stockMap.set(r.product_id, (stockMap.get(r.product_id) ?? 0) + (Number(r.quantity) || 0));
  }

  const lowStockAll = (products as Row[])
    .map((p): Row => ({ ...p, stock: stockMap.get(p.id) ?? 0 }))
    .filter((p) => p.stock <= Number(p.min_stock ?? 0));
  const outOfStockCount = (products as Row[]).filter((p) => (stockMap.get(p.id) ?? 0) <= 0).length;

  // أفضل المنتجات — آخر 30 يومًا
  const prodAgg = new Map<string, { qty: number; total: number }>();
  for (const it of items as Row[]) {
    const cur = prodAgg.get(it.product_id) ?? { qty: 0, total: 0 };
    cur.qty += Number(it.quantity) || 0;
    cur.total += Number(it.total) || 0;
    prodAgg.set(it.product_id, cur);
  }
  const prodMap = new Map((products as Row[]).map((p) => [p.id, p]));
  const topProducts = Array.from(prodAgg.entries())
    .map(([id, v]) => ({ ...v, product: prodMap.get(id) as any }))
    .filter((x) => x.product)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  const debtors = (customers as Row[]).filter((c) => Number(c.balance) > 0);
  const topDebtors = [...debtors].sort((a, b) => Number(b.balance) - Number(a.balance)).slice(0, 5);
  const receivables = (customers as Row[]).reduce(
    (a, c) => a + Math.max(0, Number(c.balance ?? 0)),
    0,
  );

  // توزيع طرق الدفع للفترة الحالية
  const paySplit: Record<string, number> = {};
  for (const r of current.validSales) {
    const label = paymentMethodLabelFromCatalog(r.payment_method, isAr ? "ar" : "en");
    paySplit[label] = (paySplit[label] ?? 0) + (Number(r.paid) || 0);
  }

  return {
    range,
    sales: { ...current.sales, prevTotal: previous.sales.total },
    expenses: { ...current.expenses, prevTotal: previous.expenses.total },
    purchases: {
      ...current.purchases,
      prevTotal: previous.purchases.total,
    },
    receipts: { ...current.receipts, prevTotal: previous.receipts.total },
    payments: { ...current.payments, prevTotal: previous.payments.total },
    returns: extras.returns,
    hr: {
      activeEmployees: empRows.filter((e) => String(e.status) === "ACTIVE").length,
      totalEmployees: empRows.length,
      ...extras.payroll,
    },
    production: extras.production,
    milling: extras.milling,
    inventory: {
      lowStockCount: lowStockAll.length,
      outOfStockCount,
      totalProducts: (products as Row[]).length,
      healthyCount: Math.max(0, (products as Row[]).length - lowStockAll.length),
    },
    fixed: {
      topProducts,
      recent,
      lowStock: lowStockAll.slice(0, 6),
      topDebtors,
      receivables,
      customersCount: (customers as Row[]).length,
      daily,
    },
    paySplit,
    prev: {
      sales: previous.sales,
      expenses: previous.expenses,
      purchases: previous.purchases,
      receipts: previous.receipts,
      payments: previous.payments,
      returns: prevExtras.returns,
      payroll: prevExtras.payroll,
      production: prevExtras.production,
      milling: prevExtras.milling,
    },
  };
}

export function useDashboardOverview(mode: DashboardPeriodMode, anchor: Date, isAr: boolean) {
  const anchorKey = dateKey(anchor);
  return useQuery<DashboardOverview>({
    queryKey: ["dashboard-overview", mode, anchorKey, isAr ? "ar" : "en"],
    queryFn: () => fetchOverview(mode, anchor, isAr),
    staleTime: 60_000,
  });
}
