/**
 * محرك التحليلات — حسابات خالصة (بلا شبكة ولا React) لشاشة التحليلات.
 *
 * يأخذ صفوف الفترة الحالية (وفترة المقارنة إن وُجدت) ولقطة المخزون والعملاء،
 * ويُخرج كل ما تعرضه الشاشة: المؤشرات مع التغيّر، الخط الزمني، تدفق الربح،
 * خريطة الذروة، الأصناف والعملاء والمخزون والمصروفات، وملاحظات ذكية مكتوبة.
 *
 * القواعد المحاسبية:
 *  • صافي المبيعات = إجمالي الفواتير المعتمدة − مرتجعات المبيعات.
 *  • تكلفة المبيعات = تكلفة حركات البيع − تكلفة البضاعة المرتجعة.
 *  • مجمل الربح = صافي المبيعات − تكلفة المبيعات.
 *  • المصروفات = المصروفات المرحّلة بعد خصم ما حُمِّل منها على أوامر الإنتاج
 *    (تلك صارت جزءًا من تكلفة المنتج ولا تُحسب مرتين).
 *  • صافي الربح التشغيلي = مجمل الربح − المصروفات.
 */

export type Granularity = "day" | "week" | "month";

export interface DayRange {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD (شامل)
}

export interface SaleRow {
  id: string;
  subtotal?: number | string | null;
  discount?: number | string | null;
  tax?: number | string | null;
  total: number | string | null;
  paid?: number | string | null;
  advance_applied?: number | string | null;
  payment_method?: string | null;
  invoice_date?: string | null;
  created_at: string;
  customer_id?: string | null;
}
export interface SaleItemRow {
  product_id: string | null;
  quantity: number | string | null;
  tax?: number | string | null;
  total: number | string | null;
  invoice_id?: string | null;
}
export interface ReturnRow {
  id: string;
  subtotal?: number | string | null;
  tax?: number | string | null;
  total: number | string | null;
  created_at: string;
  customer_id?: string | null;
}
export interface ReturnItemRow {
  product_id: string | null;
  quantity: number | string | null;
  tax?: number | string | null;
  total: number | string | null;
}
export interface LedgerExpenseRow {
  code: string;
  name_ar?: string | null;
  amount: number;
}
export interface CostMovementRow {
  product_id?: string | null;
  total_cost: number | string | null;
  source_id?: string | null;
  created_at: string;
}
export interface ExpenseLineRow {
  id: string;
  net_amount?: number | string | null;
  gross_amount?: number | string | null;
  expense_categories?: { name?: string | null; name_ar?: string | null } | null;
}
export interface ExpenseRow {
  id: string;
  total_amount: number | string | null;
  expense_date?: string | null;
  created_at?: string | null;
  expense_lines?: ExpenseLineRow[] | null;
}
export interface PurchaseRow {
  total: number | string | null;
  created_at: string;
}

export interface PeriodRows {
  sales: SaleRow[];
  items: SaleItemRow[];
  returns: ReturnRow[];
  returnItems: ReturnItemRow[];
  saleCosts: CostMovementRow[];
  returnCosts: CostMovementRow[];
  expenses: ExpenseRow[];
  /** مصروفات دفتر الأستاذ التشغيلية (غير 5111) شاملة الرواتب والإهلاك وفروق العملة. */
  ledgerExpenses?: LedgerExpenseRow[];
  purchases: PurchaseRow[];
}

export interface NamedRef {
  name?: string | null;
  name_ar?: string | null;
}
export interface ProductRow {
  id: string;
  name: string;
  name_ar?: string | null;
  cost_price?: number | string | null;
  min_stock?: number | string | null;
  is_active?: boolean | null;
  categories?: NamedRef | null;
  brands?: NamedRef | null;
}
export interface InventoryRow {
  product_id: string;
  quantity: number | string | null;
  warehouse_id?: string | null;
  warehouses?: NamedRef | null;
}
export interface CostLayerRow {
  product_id: string;
  quantity: number | string | null;
  total_value: number | string | null;
}
export interface CustomerRow {
  id: string;
  name: string;
  created_at?: string | null;
  balance?: number | string | null;
  is_system?: boolean | null;
}
export interface AllocationRow {
  expense_line_id: string;
  amount: number | string | null;
}

export interface Snapshot {
  products: ProductRow[];
  inventory: InventoryRow[];
  costLayers: CostLayerRow[];
  customers: CustomerRow[];
  allocations: AllocationRow[];
}

export interface Metric {
  value: number;
  previous: number | null;
  /** التغيّر كنسبة مئوية، أو null حين لا مقارنة أو كانت القيمة السابقة صفرًا. */
  change: number | null;
}

export interface TimelinePoint {
  key: string;
  label: string;
  revenue: number;
  profit: number;
  expenses: number;
  purchases: number;
  orders: number;
  previousRevenue: number | null;
  previousProfit: number | null;
}

export interface ShareRow {
  key: string;
  name: string;
  value: number;
  share: number;
  count?: number;
}

export interface ProductPerformance {
  id: string;
  name: string;
  category: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number | null;
  share: number;
  /** أيام تغطية المخزون الحالي بمعدّل بيع الفترة، أو null. */
  coverDays: number | null;
  stock: number;
}

export interface CustomerPerformance {
  id: string;
  name: string;
  orders: number;
  spend: number;
  avg: number;
  lastAt: string;
  balance: number;
  share: number;
}

export interface StockAlert {
  id: string;
  name: string;
  qty: number;
  minStock: number;
  value: number;
}

export type InsightTone = "up" | "down" | "info" | "warn";
export interface Insight {
  id: string;
  tone: InsightTone;
  title: string;
  detail: string;
}

export interface AnalyticsResult {
  range: DayRange;
  compareRange: DayRange | null;
  days: number;
  granularity: Granularity;
  kpis: {
    grossSales: Metric;
    returns: Metric;
    netSales: Metric;
    cogs: Metric;
    grossProfit: Metric;
    grossMargin: Metric;
    expenses: Metric;
    netProfit: Metric;
    netMargin: Metric;
    orders: Metric;
    avgOrder: Metric;
    customers: Metric;
    itemsSold: Metric;
    collected: Metric;
    collectionRate: Metric;
    purchases: Metric;
    returnRate: Metric;
  };
  timeline: TimelinePoint[];
  heatmap: { cells: number[][]; orders: number[][]; max: number };
  peak: {
    weekday: number | null;
    hour: number | null;
    weekdayRevenue: number;
    hourRevenue: number;
  };
  weekday: { day: number; revenue: number; orders: number }[];
  hourly: { hour: number; revenue: number; orders: number }[];
  categories: ShareRow[];
  brands: ShareRow[];
  payments: ShareRow[];
  expenseCategories: ShareRow[];
  products: ProductPerformance[];
  customers: {
    top: CustomerPerformance[];
    segments: ShareRow[];
    active: number;
    newCount: number;
    lapsed: number;
    walkInOrders: number;
    walkInRevenue: number;
    receivables: number;
    debtors: number;
  };
  inventory: {
    value: number;
    units: number;
    tracked: number;
    outOfStock: StockAlert[];
    lowStock: StockAlert[];
    slowMovers: StockAlert[];
    slowValue: number;
    warehouses: ShareRow[];
    turnover: number | null;
  };
  insights: Insight[];
  hasData: boolean;
}

/* ------------------------------------------------------------------ */
/* أدوات التاريخ والأرقام                                              */
/* ------------------------------------------------------------------ */

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

/** تاريخ المستند الفعلي للفاتورة (M3: invoice_date أولاً ثم created_at). */
const saleDocumentDate = (s: SaleRow): string => s.invoice_date || s.created_at;

/** إيراد الفاتورة الصافي بدون ضريبة القيمة المضافة (C4). */
const saleNetOfTax = (s: SaleRow): number => Math.max(0, n(s.total) - n(s.tax));

/** قيمة المرتجع الصافية بدون ضريبة القيمة المضافة (C4). */
const returnNetOfTax = (r: ReturnRow): number => Math.max(0, n(r.total) - n(r.tax));

/** التحصيل النقدي الفعلي بعد استبعاد الدفعة المقدمة المطبّقة (C4). */
const saleCashCollected = (s: SaleRow): number => Math.max(0, n(s.paid) - n(s.advance_applied));

function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** رقم اليوم المحلي (بلا منطقة زمنية) لفروق أيام دقيقة. */
function daySerial(date: Date): number {
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

function localDate(input: string | null | undefined): Date | null {
  if (!input) return null;
  // تاريخ بلا وقت (expense_date) يُقرأ كيوم محلي وليس منتصف ليل UTC.
  const d = /^\d{4}-\d{2}-\d{2}$/.test(input) ? parseDay(input) : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function rangeDays(range: DayRange): number {
  return Math.max(1, daySerial(parseDay(range.to)) - daySerial(parseDay(range.from)) + 1);
}

/** حدود الفترة كـ ISO لاستعلامات created_at (البداية شاملة، النهاية حصرية). */
export function rangeBounds(range: DayRange): { startIso: string; endIso: string } {
  const start = parseDay(range.from);
  const end = parseDay(range.to);
  end.setDate(end.getDate() + 1);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
}

export function pickGranularity(days: number): Granularity {
  if (days <= 62) return "day";
  if (days <= 186) return "week";
  return "month";
}

function bucketIndex(date: Date, start: Date, g: Granularity): number {
  const diff = daySerial(date) - daySerial(start);
  if (g === "day") return diff;
  if (g === "week") return Math.floor(diff / 7);
  return (date.getFullYear() - start.getFullYear()) * 12 + (date.getMonth() - start.getMonth());
}

function bucketCount(range: DayRange, g: Granularity): number {
  return bucketIndex(parseDay(range.to), parseDay(range.from), g) + 1;
}

function bucketStart(start: Date, index: number, g: Granularity): Date {
  const d = new Date(start);
  if (g === "day") d.setDate(d.getDate() + index);
  else if (g === "week") d.setDate(d.getDate() + index * 7);
  else {
    d.setDate(1);
    d.setMonth(d.getMonth() + index);
  }
  return d;
}

const AR_MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];
const EN_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function bucketLabel(date: Date, g: Granularity, isAr: boolean): string {
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  if (g === "month") {
    const name = (isAr ? AR_MONTHS : EN_MONTHS)[date.getMonth()];
    return `${name} ${String(date.getFullYear()).slice(2)}`;
  }
  return `${dd}/${mm}`;
}

export function metric(value: number, previous: number | null | undefined): Metric {
  if (previous == null) return { value, previous: null, change: null };
  const change = Math.abs(previous) < 1e-9 ? null : ((value - previous) / Math.abs(previous)) * 100;
  return { value, previous, change };
}

function shareRows(map: Map<string, { name: string; value: number; count?: number }>): ShareRow[] {
  const total = Array.from(map.values()).reduce((a, r) => a + Math.max(0, r.value), 0);
  return Array.from(map.entries())
    .map(([key, r]) => ({
      key,
      name: r.name,
      value: r.value,
      count: r.count,
      share: total > 0 ? (Math.max(0, r.value) / total) * 100 : 0,
    }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);
}

function refName(ref: NamedRef | null | undefined, isAr: boolean, fallback: string): string {
  if (!ref) return fallback;
  return (isAr ? ref.name_ar || ref.name : ref.name || ref.name_ar) || fallback;
}

/* ------------------------------------------------------------------ */
/* تجميعات الفترة                                                      */
/* ------------------------------------------------------------------ */

interface PeriodTotals {
  grossSales: number;
  grossBilled: number;
  returns: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  entryExpenses: number;
  expenses: number;
  netProfit: number;
  orders: number;
  customers: number;
  itemsSold: number;
  collected: number;
  purchases: number;
  customerIds: Set<string>;
}

function allocationMap(allocations: AllocationRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const a of allocations) {
    if (!a.expense_line_id) continue;
    map.set(a.expense_line_id, (map.get(a.expense_line_id) ?? 0) + n(a.amount));
  }
  return map;
}

/** المصروف المتبقي بعد خصم ما حُمِّل على الإنتاج، مع بنوده حسب التصنيف. */
function expenseParts(
  entry: ExpenseRow,
  allocated: Map<string, number>,
): { total: number; lines: { line: ExpenseLineRow | null; amount: number }[] } {
  const lines = entry.expense_lines ?? [];
  if (!lines.length) {
    const amount = Math.max(0, n(entry.total_amount));
    return { total: amount, lines: [{ line: null, amount }] };
  }
  const parts = lines.map((line) => ({
    line,
    amount: Math.max(0, n(line.net_amount ?? line.gross_amount) - (allocated.get(line.id) ?? 0)),
  }));
  return { total: parts.reduce((a, p) => a + p.amount, 0), lines: parts };
}

function totalsOf(rows: PeriodRows, allocated: Map<string, number>): PeriodTotals {
  const grossSales = rows.sales.reduce((a, s) => a + saleNetOfTax(s), 0);
  const grossBilled = rows.sales.reduce((a, s) => a + n(s.total), 0);
  const returns = rows.returns.reduce((a, r) => a + returnNetOfTax(r), 0);
  const saleCost = rows.saleCosts.reduce((a, m) => a + Math.abs(n(m.total_cost)), 0);
  const returnCost = rows.returnCosts.reduce((a, m) => a + Math.abs(n(m.total_cost)), 0);
  const cogs = Math.max(0, saleCost - returnCost);
  const netSales = grossSales - returns;
  const grossProfit = netSales - cogs;
  const entryExpenses = rows.expenses.reduce((a, e) => a + expenseParts(e, allocated).total, 0);
  const expenses =
    rows.ledgerExpenses !== undefined
      ? rows.ledgerExpenses.reduce((a, l) => a + n(l.amount), 0)
      : entryExpenses;
  const customerIds = new Set(
    rows.sales.map((s) => s.customer_id).filter((id): id is string => Boolean(id)),
  );
  return {
    grossSales,
    grossBilled,
    returns,
    netSales,
    cogs,
    grossProfit,
    entryExpenses,
    expenses,
    netProfit: grossProfit - expenses,
    orders: rows.sales.length,
    customers: customerIds.size,
    itemsSold:
      rows.items.reduce((a, i) => a + n(i.quantity), 0) -
      rows.returnItems.reduce((a, i) => a + n(i.quantity), 0),
    collected: rows.sales.reduce((a, s) => a + saleCashCollected(s), 0),
    purchases: rows.purchases.reduce((a, p) => a + n(p.total), 0),
    customerIds,
  };
}

const pct = (part: number, whole: number) => (Math.abs(whole) > 1e-9 ? (part / whole) * 100 : 0);

/* ------------------------------------------------------------------ */
/* المحرك                                                               */
/* ------------------------------------------------------------------ */

export interface ComputeOptions {
  range: DayRange;
  current: PeriodRows;
  compareRange?: DayRange | null;
  previous?: PeriodRows | null;
  snapshot: Snapshot;
  isAr: boolean;
  paymentLabel?: (method: string | null | undefined) => string;
  /** للاختبارات: «الآن» لحساب أيام التغطية بدقة. */
  now?: Date;
}

export function computeAnalytics(options: ComputeOptions): AnalyticsResult {
  const { range, current, snapshot, isAr } = options;
  const previous = options.compareRange && options.previous ? options.previous : null;
  const compareRange = previous ? (options.compareRange ?? null) : null;
  const days = rangeDays(range);
  const granularity = pickGranularity(days);
  const allocated = allocationMap(snapshot.allocations);
  const cur = totalsOf(current, allocated);
  const prev = previous ? totalsOf(previous, allocated) : null;
  const dash = "—";
  const t = (ar: string, en: string) => (isAr ? ar : en);

  /* ---------------- المؤشرات ---------------- */
  const grossMargin = pct(cur.grossProfit, cur.netSales);
  const netMargin = pct(cur.netProfit, cur.netSales);
  const kpis: AnalyticsResult["kpis"] = {
    grossSales: metric(cur.grossSales, prev?.grossSales),
    returns: metric(cur.returns, prev?.returns),
    netSales: metric(cur.netSales, prev?.netSales),
    cogs: metric(cur.cogs, prev?.cogs),
    grossProfit: metric(cur.grossProfit, prev?.grossProfit),
    grossMargin: metric(grossMargin, prev ? pct(prev.grossProfit, prev.netSales) : null),
    expenses: metric(cur.expenses, prev?.expenses),
    netProfit: metric(cur.netProfit, prev?.netProfit),
    netMargin: metric(netMargin, prev ? pct(prev.netProfit, prev.netSales) : null),
    orders: metric(cur.orders, prev?.orders),
    avgOrder: metric(
      cur.orders ? cur.grossSales / cur.orders : 0,
      prev ? (prev.orders ? prev.grossSales / prev.orders : 0) : null,
    ),
    customers: metric(cur.customers, prev?.customers),
    itemsSold: metric(cur.itemsSold, prev?.itemsSold),
    collected: metric(cur.collected, prev?.collected),
    collectionRate: metric(
      pct(cur.collected, cur.grossBilled),
      prev ? pct(prev.collected, prev.grossBilled) : null,
    ),
    purchases: metric(cur.purchases, prev?.purchases),
    returnRate: metric(
      pct(cur.returns, cur.grossSales),
      prev ? pct(prev.returns, prev.grossSales) : null,
    ),
  };

  /* ---------------- الخط الزمني ---------------- */
  const start = parseDay(range.from);
  const count = bucketCount(range, granularity);
  const timeline: TimelinePoint[] = Array.from({ length: count }, (_, i) => {
    const d = bucketStart(start, i, granularity);
    return {
      key: `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`,
      label: bucketLabel(d, granularity, isAr),
      revenue: 0,
      profit: 0,
      expenses: 0,
      purchases: 0,
      orders: 0,
      previousRevenue: previous ? 0 : null,
      previousProfit: previous ? 0 : null,
    };
  });
  const place = (
    when: string | null | undefined,
    origin: Date,
    apply: (p: TimelinePoint) => void,
  ) => {
    const d = localDate(when);
    if (!d) return;
    const idx = bucketIndex(d, origin, granularity);
    if (idx >= 0 && idx < timeline.length) apply(timeline[idx]);
  };

  const costByInvoice = (rows: CostMovementRow[]) => {
    const map = new Map<string, number>();
    for (const m of rows) {
      if (!m.source_id) continue;
      map.set(m.source_id, (map.get(m.source_id) ?? 0) + Math.abs(n(m.total_cost)));
    }
    return map;
  };
  const curInvoiceCost = costByInvoice(current.saleCosts);
  for (const s of current.sales) {
    const netSale = saleNetOfTax(s);
    place(saleDocumentDate(s), start, (p) => {
      p.revenue += netSale;
      p.orders += 1;
      p.profit += netSale - (curInvoiceCost.get(s.id) ?? 0);
    });
  }
  for (const r of current.returns) {
    const netRet = returnNetOfTax(r);
    place(r.created_at, start, (p) => {
      p.revenue -= netRet;
      p.profit -= netRet;
    });
  }
  for (const m of current.returnCosts) {
    place(m.created_at, start, (p) => {
      p.profit += Math.abs(n(m.total_cost));
    });
  }
  for (const e of current.expenses) {
    const amount = expenseParts(e, allocated).total;
    place(e.expense_date || e.created_at, start, (p) => {
      p.expenses += amount;
    });
  }
  for (const pr of current.purchases) {
    place(pr.created_at, start, (p) => {
      p.purchases += n(pr.total);
    });
  }
  if (previous && compareRange) {
    const pStart = parseDay(compareRange.from);
    const prevInvoiceCost = costByInvoice(previous.saleCosts);
    for (const s of previous.sales) {
      const netSale = saleNetOfTax(s);
      place(saleDocumentDate(s), pStart, (p) => {
        p.previousRevenue = (p.previousRevenue ?? 0) + netSale;
        p.previousProfit = (p.previousProfit ?? 0) + netSale - (prevInvoiceCost.get(s.id) ?? 0);
      });
    }
    for (const r of previous.returns) {
      const netRet = returnNetOfTax(r);
      place(r.created_at, pStart, (p) => {
        p.previousRevenue = (p.previousRevenue ?? 0) - netRet;
        p.previousProfit = (p.previousProfit ?? 0) - netRet;
      });
    }
    for (const m of previous.returnCosts) {
      place(m.created_at, pStart, (p) => {
        p.previousProfit = (p.previousProfit ?? 0) + Math.abs(n(m.total_cost));
      });
    }
  }

  /* ---------------- خريطة الذروة ---------------- */
  const cells = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const orders = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const s of current.sales) {
    const d = localDate(s.created_at);
    if (!d) continue;
    cells[d.getDay()][d.getHours()] += saleNetOfTax(s);
    orders[d.getDay()][d.getHours()] += 1;
  }
  let max = 0;
  for (const row of cells) for (const v of row) max = Math.max(max, v);
  const weekday = cells.map((row, day) => ({
    day,
    revenue: row.reduce((a, v) => a + v, 0),
    orders: orders[day].reduce((a, v) => a + v, 0),
  }));
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    revenue: cells.reduce((a, row) => a + row[hour], 0),
    orders: orders.reduce((a, row) => a + row[hour], 0),
  }));
  const bestDay = weekday.reduce((b, d) => (d.revenue > b.revenue ? d : b), weekday[0]);
  const bestHour = hourly.reduce((b, h) => (h.revenue > b.revenue ? h : b), hourly[0]);

  /* ---------------- الأصناف والتصنيفات ---------------- */
  const productMap = new Map(snapshot.products.map((p) => [p.id, p]));
  const perProduct = new Map<string, { qty: number; revenue: number; cost: number }>();
  const bump = (id: string | null | undefined) => {
    if (!id) return null;
    let row = perProduct.get(id);
    if (!row) {
      row = { qty: 0, revenue: 0, cost: 0 };
      perProduct.set(id, row);
    }
    return row;
  };
  const invoiceDiscountFactor = new Map<string, number>();
  for (const s of current.sales) {
    const disc = n(s.discount);
    const sub = n(s.subtotal);
    if (disc > 0 && sub > 0) {
      invoiceDiscountFactor.set(s.id, Math.max(0, 1 - disc / sub));
    }
  }
  for (const it of current.items) {
    const row = bump(it.product_id);
    if (!row) continue;
    const factor = it.invoice_id ? (invoiceDiscountFactor.get(it.invoice_id) ?? 1) : 1;
    row.qty += n(it.quantity);
    row.revenue += Math.max(0, n(it.total) - n(it.tax)) * factor;
  }
  for (const it of current.returnItems) {
    const row = bump(it.product_id);
    if (!row) continue;
    row.qty -= n(it.quantity);
    row.revenue -= Math.max(0, n(it.total) - n(it.tax));
  }
  for (const m of current.saleCosts) {
    const row = bump(m.product_id);
    if (row) row.cost += Math.abs(n(m.total_cost));
  }
  for (const m of current.returnCosts) {
    const row = bump(m.product_id);
    if (row) row.cost -= Math.abs(n(m.total_cost));
  }

  const stockByProduct = new Map<string, number>();
  for (const r of snapshot.inventory) {
    stockByProduct.set(r.product_id, (stockByProduct.get(r.product_id) ?? 0) + n(r.quantity));
  }

  const totalProductRevenue = Array.from(perProduct.values()).reduce(
    (a, r) => a + Math.max(0, r.revenue),
    0,
  );
  const products: ProductPerformance[] = Array.from(perProduct.entries())
    .filter(([id, r]) => productMap.has(id) && (r.revenue !== 0 || r.qty !== 0))
    .map(([id, r]) => {
      const p = productMap.get(id)!;
      const stock = stockByProduct.get(id) ?? 0;
      const dailyRate = r.qty / days;
      return {
        id,
        name: (isAr ? p.name_ar || p.name : p.name || p.name_ar) || dash,
        category: refName(p.categories, isAr, t("بدون تصنيف", "Uncategorised")),
        qty: r.qty,
        revenue: r.revenue,
        cost: Math.max(0, r.cost),
        profit: r.revenue - Math.max(0, r.cost),
        margin: r.revenue > 0 ? ((r.revenue - Math.max(0, r.cost)) / r.revenue) * 100 : null,
        share: totalProductRevenue > 0 ? (Math.max(0, r.revenue) / totalProductRevenue) * 100 : 0,
        coverDays: dailyRate > 0 && stock > 0 ? stock / dailyRate : null,
        stock,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const catAgg = new Map<string, { name: string; value: number; count: number }>();
  const brandAgg = new Map<string, { name: string; value: number; count: number }>();
  for (const pr of products) {
    const p = productMap.get(pr.id);
    const catKey = p?.categories?.name || p?.categories?.name_ar || "__none";
    const c = catAgg.get(catKey) ?? { name: pr.category, value: 0, count: 0 };
    c.value += pr.revenue;
    c.count += 1;
    catAgg.set(catKey, c);
    if (p?.brands) {
      const bKey = p.brands.name || p.brands.name_ar || "__none";
      const b = brandAgg.get(bKey) ?? { name: refName(p.brands, isAr, dash), value: 0, count: 0 };
      b.value += pr.revenue;
      b.count += 1;
      brandAgg.set(bKey, b);
    }
  }

  /* ---------------- طرق الدفع ---------------- */
  const payAgg = new Map<string, { name: string; value: number; count: number }>();
  for (const s of current.sales) {
    const key = s.payment_method || "credit";
    const label = options.paymentLabel?.(s.payment_method) ?? key;
    const row = payAgg.get(key) ?? { name: label, value: 0, count: 0 };
    row.value += saleCashCollected(s);
    row.count += 1;
    payAgg.set(key, row);
  }
  const unpaid = current.sales.reduce((a, s) => a + Math.max(0, n(s.total) - n(s.paid)), 0);
  if (unpaid > 0.005) {
    payAgg.set("__unpaid", {
      name: t("آجل غير محصّل", "Outstanding credit"),
      value: unpaid,
      count: 0,
    });
  }

  /* ---------------- المصروفات ---------------- */
  const expAgg = new Map<string, { name: string; value: number; count: number }>();
  for (const e of current.expenses) {
    for (const part of expenseParts(e, allocated).lines) {
      if (part.amount <= 0) continue;
      const cat = part.line?.expense_categories;
      const key = cat?.name || cat?.name_ar || "__general";
      const row = expAgg.get(key) ?? {
        name: refName(cat, isAr, t("مصروفات عامة", "General")),
        value: 0,
        count: 0,
      };
      row.value += part.amount;
      row.count += 1;
      expAgg.set(key, row);
    }
  }
  if (current.ledgerExpenses !== undefined && cur.expenses > cur.entryExpenses + 0.01) {
    expAgg.set("__gl_other", {
      name: t(
        "مصروفات أخرى من الأستاذ (رواتب/إهلاك/فروق)",
        "Other ledger expenses (payroll/depreciation/FX)",
      ),
      value: cur.expenses - cur.entryExpenses,
      count: current.ledgerExpenses.length,
    });
  }

  /* ---------------- العملاء ---------------- */
  const customerMap = new Map(snapshot.customers.map((c) => [c.id, c]));
  const perCustomer = new Map<string, { orders: number; spend: number; lastAt: string }>();
  let walkInOrders = 0;
  let walkInRevenue = 0;
  for (const s of current.sales) {
    const netSale = saleNetOfTax(s);
    const c = s.customer_id ? customerMap.get(s.customer_id) : null;
    if (!s.customer_id || c?.is_system) {
      walkInOrders += 1;
      walkInRevenue += netSale;
      continue;
    }
    const row = perCustomer.get(s.customer_id) ?? { orders: 0, spend: 0, lastAt: s.created_at };
    row.orders += 1;
    row.spend += netSale;
    if (s.created_at > row.lastAt) row.lastAt = s.created_at;
    perCustomer.set(s.customer_id, row);
  }
  for (const r of current.returns) {
    if (!r.customer_id) continue;
    const row = perCustomer.get(r.customer_id);
    if (row) row.spend -= n(r.total);
  }
  const customerSpendTotal = Array.from(perCustomer.values()).reduce(
    (a, r) => a + Math.max(0, r.spend),
    0,
  );
  const top: CustomerPerformance[] = Array.from(perCustomer.entries())
    .map(([id, r]) => {
      const c = customerMap.get(id);
      return {
        id,
        name: c?.name || dash,
        orders: r.orders,
        spend: r.spend,
        avg: r.orders ? r.spend / r.orders : 0,
        lastAt: r.lastAt,
        balance: n(c?.balance),
        share: customerSpendTotal > 0 ? (Math.max(0, r.spend) / customerSpendTotal) * 100 : 0,
      };
    })
    .sort((a, b) => b.spend - a.spend);

  const { startIso, endIso } = rangeBounds(range);
  const isNew = (id: string) => {
    const created = customerMap.get(id)?.created_at;
    return Boolean(created && created >= startIso && created < endIso);
  };
  // الشريحة الذهبية نسبية لحجم النشاط: أعلى 20% إنفاقًا مع تكرار الشراء.
  const spendSorted = top.map((c) => c.spend).sort((a, b) => b - a);
  const championCut = spendSorted.length
    ? spendSorted[Math.max(0, Math.ceil(spendSorted.length * 0.2) - 1)]
    : Infinity;
  const seg = { champions: 0, loyal: 0, fresh: 0, returning: 0, once: 0 };
  for (const c of top) {
    if (c.orders >= 2 && c.spend >= championCut) seg.champions += 1;
    else if (c.orders >= 3) seg.loyal += 1;
    else if (isNew(c.id)) seg.fresh += 1;
    else if (c.orders === 2) seg.returning += 1;
    else seg.once += 1;
  }
  const segMap = new Map<string, { name: string; value: number }>([
    ["champions", { name: t("الأعلى قيمة", "Champions"), value: seg.champions }],
    ["loyal", { name: t("أوفياء", "Loyal"), value: seg.loyal }],
    ["returning", { name: t("عائدون", "Returning"), value: seg.returning }],
    ["fresh", { name: t("جدد", "New"), value: seg.fresh }],
    ["once", { name: t("شراء لمرة", "One-time"), value: seg.once }],
  ]);
  const lapsed = prev
    ? Array.from(prev.customerIds).filter((id) => !cur.customerIds.has(id)).length
    : 0;
  const newCount = top.filter((c) => isNew(c.id)).length;
  let receivables = 0;
  let debtors = 0;
  for (const c of snapshot.customers) {
    if (c.is_system) continue;
    const b = n(c.balance);
    if (b > 0.005) {
      receivables += b;
      debtors += 1;
    }
  }

  /* ---------------- المخزون ---------------- */
  const layerCost = new Map<string, { qty: number; value: number }>();
  for (const l of snapshot.costLayers) {
    const row = layerCost.get(l.product_id) ?? { qty: 0, value: 0 };
    row.qty += n(l.quantity);
    row.value += n(l.total_value);
    layerCost.set(l.product_id, row);
  }
  const unitCost = (id: string) => {
    const layer = layerCost.get(id);
    if (layer && layer.qty > 0 && layer.value > 0) return layer.value / layer.qty;
    return n(productMap.get(id)?.cost_price);
  };
  const soldIds = new Set(
    current.items.map((i) => i.product_id).filter((id): id is string => Boolean(id)),
  );
  let stockValue = 0;
  let units = 0;
  const outOfStock: StockAlert[] = [];
  const lowStock: StockAlert[] = [];
  const slowMovers: StockAlert[] = [];
  for (const [id, qty] of stockByProduct) {
    const p = productMap.get(id);
    if (!p || p.is_active === false) continue;
    const cost = unitCost(id);
    const value = Math.max(0, qty) * cost;
    const name = (isAr ? p.name_ar || p.name : p.name || p.name_ar) || dash;
    const minStock = n(p.min_stock);
    stockValue += value;
    units += Math.max(0, qty);
    const alert = { id, name, qty, minStock, value };
    if (qty <= 0) outOfStock.push(alert);
    else if (minStock > 0 && qty <= minStock) lowStock.push(alert);
    if (qty > 0 && !soldIds.has(id)) slowMovers.push(alert);
  }
  outOfStock.sort((a, b) => a.qty - b.qty);
  lowStock.sort((a, b) => a.qty / (a.minStock || 1) - b.qty / (b.minStock || 1));
  slowMovers.sort((a, b) => b.value - a.value);
  const whAgg = new Map<string, { name: string; value: number; count: number }>();
  for (const r of snapshot.inventory) {
    if (n(r.quantity) <= 0) continue;
    const key = r.warehouse_id || "__none";
    const row = whAgg.get(key) ?? {
      name: refName(r.warehouses, isAr, t("مستودع", "Warehouse")),
      value: 0,
      count: 0,
    };
    row.value += n(r.quantity) * unitCost(r.product_id);
    row.count += 1;
    whAgg.set(key, row);
  }
  // معدّل الدوران السنوي التقريبي: تكلفة المبيعات السنوية ÷ قيمة المخزون الحالية.
  const turnover = stockValue > 0 && cur.cogs > 0 ? ((cur.cogs / days) * 365) / stockValue : null;

  /* ---------------- ملاحظات ذكية ---------------- */
  const insights: Insight[] = [];
  const fmtPct = (v: number) =>
    `${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1)}%`;
  if (kpis.netSales.change != null && Math.abs(kpis.netSales.change) >= 1) {
    const up = kpis.netSales.change > 0;
    insights.push({
      id: "sales-trend",
      tone: up ? "up" : "down",
      title: up
        ? t(
            `المبيعات ارتفعت ${fmtPct(kpis.netSales.change)}`,
            `Sales up ${fmtPct(kpis.netSales.change)}`,
          )
        : t(
            `المبيعات انخفضت ${fmtPct(kpis.netSales.change)}`,
            `Sales down ${fmtPct(kpis.netSales.change)}`,
          ),
      detail: t("مقارنة بفترة المقارنة المحددة", "Versus the comparison period"),
    });
  }
  if (cur.netSales > 0) {
    insights.push({
      id: "margin",
      tone: grossMargin >= 15 ? "up" : grossMargin >= 0 ? "info" : "down",
      title: t(`هامش مجمل الربح ${fmtPct(grossMargin)}`, `Gross margin ${fmtPct(grossMargin)}`),
      detail:
        kpis.grossMargin.change != null && kpis.grossMargin.previous != null
          ? t(
              `كان ${fmtPct(kpis.grossMargin.previous)} في فترة المقارنة`,
              `Was ${fmtPct(kpis.grossMargin.previous)} in the comparison period`,
            )
          : t("من صافي المبيعات بعد تكلفة البضاعة", "Of net sales after cost of goods"),
    });
  }
  if (bestDay && bestDay.revenue > 0 && bestHour.revenue > 0) {
    const dayNames = isAr
      ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
      : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    insights.push({
      id: "peak",
      tone: "info",
      title: t(`الذروة يوم ${dayNames[bestDay.day]}`, `Peak on ${dayNames[bestDay.day]}`),
      detail: t(
        `أكثر ساعة بيعًا ${formatHour(bestHour.hour, true)}`,
        `Busiest hour ${formatHour(bestHour.hour, false)}`,
      ),
    });
  }
  const topCat = shareRows(catAgg)[0];
  if (topCat && topCat.share >= 25 && catAgg.size > 1) {
    insights.push({
      id: "category",
      tone: "info",
      title: t(`«${topCat.name}» يقود المبيعات`, `"${topCat.name}" leads sales`),
      detail: t(
        `${fmtPct(topCat.share)} من إيراد الأصناف`,
        `${fmtPct(topCat.share)} of item revenue`,
      ),
    });
  }
  if (outOfStock.length + lowStock.length > 0) {
    insights.push({
      id: "stock",
      tone: "warn",
      title: t(
        `${outOfStock.length + lowStock.length} صنف يحتاج إعادة طلب`,
        `${outOfStock.length + lowStock.length} items need reordering`,
      ),
      detail: t(
        `${outOfStock.length} نفد و${lowStock.length} تحت الحد الأدنى`,
        `${outOfStock.length} out, ${lowStock.length} below minimum`,
      ),
    });
  }
  if (kpis.returnRate.value >= 5) {
    insights.push({
      id: "returns",
      tone: "warn",
      title: t(
        `نسبة المرتجعات ${fmtPct(kpis.returnRate.value)}`,
        `Return rate ${fmtPct(kpis.returnRate.value)}`,
      ),
      detail: t(
        "من إجمالي المبيعات — راجع الأصناف المرتجعة",
        "Of gross sales — review returned items",
      ),
    });
  }
  if (lapsed > 0) {
    insights.push({
      id: "lapsed",
      tone: "warn",
      title: t(`${lapsed} عميل لم يعد للشراء`, `${lapsed} customers didn't return`),
      detail: t(
        "اشتروا في فترة المقارنة ولم يشتروا في هذه الفترة",
        "Bought last period, not this one",
      ),
    });
  }
  if (cur.grossSales > 0 && kpis.collectionRate.value < 70) {
    insights.push({
      id: "collection",
      tone: "warn",
      title: t(
        `التحصيل ${fmtPct(kpis.collectionRate.value)} فقط`,
        `Only ${fmtPct(kpis.collectionRate.value)} collected`,
      ),
      detail: t(
        "جزء كبير من المبيعات آجل لم يُحصَّل بعد",
        "Much of the period's sales are still on credit",
      ),
    });
  }

  const hasData =
    current.sales.length > 0 ||
    current.expenses.length > 0 ||
    current.purchases.length > 0 ||
    current.returns.length > 0;

  return {
    range,
    compareRange,
    days,
    granularity,
    kpis,
    timeline,
    heatmap: { cells, orders, max },
    peak: {
      weekday: bestDay && bestDay.revenue > 0 ? bestDay.day : null,
      hour: bestHour && bestHour.revenue > 0 ? bestHour.hour : null,
      weekdayRevenue: bestDay?.revenue ?? 0,
      hourRevenue: bestHour?.revenue ?? 0,
    },
    weekday,
    hourly,
    categories: shareRows(catAgg),
    brands: shareRows(brandAgg),
    payments: shareRows(payAgg),
    expenseCategories: shareRows(expAgg),
    products,
    customers: {
      top,
      segments: shareRows(segMap),
      active: top.length,
      newCount,
      lapsed,
      walkInOrders,
      walkInRevenue,
      receivables,
      debtors,
    },
    inventory: {
      value: stockValue,
      units,
      tracked: stockByProduct.size,
      outOfStock,
      lowStock,
      slowMovers,
      slowValue: slowMovers.reduce((a, s) => a + s.value, 0),
      warehouses: shareRows(whAgg),
      turnover,
    },
    insights,
    hasData,
  };
}

export function formatHour(hour: number, isAr: boolean): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  if (isAr) return `${h12} ${hour < 12 ? "ص" : "م"}`;
  return `${h12} ${hour < 12 ? "AM" : "PM"}`;
}

export const EMPTY_PERIOD: PeriodRows = {
  sales: [],
  items: [],
  returns: [],
  returnItems: [],
  saleCosts: [],
  returnCosts: [],
  expenses: [],
  purchases: [],
};
