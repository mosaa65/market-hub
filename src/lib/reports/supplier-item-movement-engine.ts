/**
 * Vortex ERP — محرك تقرير حركة الموردين والأصناف (Supplier × Item Movement Engine)
 *
 * محرك نقي بلا قاعدة بيانات: يستقبل أسطر المستندات الفعلية كما هي ويحسب في الخادم.
 *
 * قواعد محاسبية ثابتة:
 * - المشتريات منسوبة للمورد من فاتورته نفسها، ومرتجعات الشراء من مستند المرتجع نفسه.
 * - المبيعات لا تحمل موردًا؛ فتُعرض على مستوى الصنف للشركة كلها. إذا اشترى الصنف من
 *   أكثر من مورد يوسم الصف "مشترك" ولا تُقسَّم المبيعات تقديريًا، ولا تتكرر في الإجمالي العام.
 * - تكلفة المبيعات هي التكلفة الفعلية لحركة الصرف (line_cost) ناقص تكلفة حركة مرتجع البيع،
 *   ولا تُستبدل أبدًا بسعر الشراء. التكلفة غير المعروفة تبقى null وتخرج من وعاء الربح.
 * - القيم بالعملة الأساسية (الأعمدة total/net_amount مخزنة بالعملة الأساسية)، والعملة
 *   الأصلية للمستند تُعرض وسمًا فقط.
 * - الحساب بنقطة ثابتة (9 منازل عبر BigInt)، والتقريب لمنزلتين للقيم و4 للكميات عند الإخراج فقط.
 * - الرصيد من جدول المخزون الفعلي لا من (مشتريات − مبيعات).
 */

// ── نقطة ثابتة ───────────────────────────────────────────────────────────────
const SCALE = 1_000_000_000n;
type Fx = bigint;

export function fx(value: unknown): Fx {
  if (value === null || value === undefined || value === "") return 0n;
  let s = typeof value === "number" ? numberToPlain(value) : String(value).trim();
  if (!/^[-+]?\d*\.?\d*(e[-+]?\d+)?$/i.test(s) || s === "" || s === "-" || s === ".") return 0n;
  if (/e/i.test(s)) s = numberToPlain(Number(s));
  const neg = s.startsWith("-");
  s = s.replace(/^[-+]/, "");
  const [intPart, fracPart = ""] = s.split(".");
  const frac = (fracPart + "0000000000").slice(0, 10);
  let v = BigInt(intPart || "0") * SCALE + BigInt(frac.slice(0, 9));
  if (Number(frac[9]) >= 5) v += 1n;
  return neg ? -v : v;
}
function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return n.toFixed(12);
}
function fxMul(a: Fx, b: Fx): Fx {
  const p = a * b;
  const q = p / SCALE;
  const r = p % SCALE;
  if (r * 2n >= SCALE) return q + 1n;
  if (r * 2n <= -SCALE) return q - 1n;
  return q;
}
function fxDiv(a: Fx, b: Fx): Fx | null {
  if (b === 0n) return null;
  const p = a * SCALE;
  const q = p / b;
  const r = p % b;
  const absR = r < 0n ? -r : r;
  const absB = b < 0n ? -b : b;
  if (absR * 2n >= absB) return p < 0n !== b < 0n ? q - 1n : q + 1n;
  return q;
}
/** إلى رقم مع تقريب نصف للأعلى (بعيدًا عن الصفر) لعدد منازل محدد. */
export function fxOut(v: Fx, decimals: number): number {
  const unit = 10n ** BigInt(9 - decimals);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  let q = abs / unit;
  if ((abs % unit) * 2n >= unit) q += 1n;
  const s = q.toString().padStart(decimals + 1, "0");
  const str = decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
  const n = Number(str);
  return neg && n !== 0 ? -n : n;
}
const money = (v: Fx) => fxOut(v, 2);
const qty = (v: Fx) => fxOut(v, 4);
const pct = (num: Fx, den: Fx) => {
  const d = fxDiv(num * 100n, den);
  return d === null ? null : fxOut(d, 2);
};

// ── أنواع الإدخال ───────────────────────────────────────────────────────────
export const UNKNOWN_SUPPLIER_KEY = "__unknown_supplier__";
export const UNKNOWN_SUPPLIER_NAME = "مشتريات بلا مورد محدد";

type Num = number | string | null | undefined;

export interface RawPurchaseLine {
  line_id: string;
  invoice_id: string;
  invoice_number?: string | null;
  created_at: string;
  status?: string | null;
  supplier_id: string | null;
  product_id: string;
  /** الكمية بوحدة الأساس. */
  quantity: Num;
  unit_cost: Num;
  tax: Num;
  total: Num;
  /** الصافي قبل الضريبة وبعد الخصم (total − tax). */
  net_amount: Num;
  allocated_additional_cost?: Num;
  currency_code?: string | null;
  exchange_rate?: Num;
  original_total?: Num;
  warehouse_id?: string | null;
}
export interface RawPurchaseReturnLine {
  line_id: string;
  return_id: string;
  return_number?: string | null;
  created_at: string;
  invoice_id: string | null;
  invoice_number?: string | null;
  supplier_id: string | null;
  product_id: string;
  quantity: Num;
  tax: Num;
  total: Num;
  currency_code?: string | null;
  original_total?: Num;
  warehouse_id?: string | null;
}
export interface RawSalesLine {
  line_id: string;
  invoice_id: string;
  invoice_number?: string | null;
  created_at: string;
  status?: string | null;
  product_id: string;
  quantity: Num;
  tax: Num;
  total: Num;
  net_amount: Num;
  /** التكلفة الفعلية من حركة الصرف، أو null إن لم تُحسب. */
  line_cost: Num;
  currency_code?: string | null;
  original_total?: Num;
  warehouse_id?: string | null;
  customer_name?: string | null;
}
export interface RawSalesReturnLine {
  line_id: string;
  return_id: string;
  return_number?: string | null;
  created_at: string;
  invoice_id: string | null;
  invoice_number?: string | null;
  product_id: string;
  quantity: Num;
  tax: Num;
  total: Num;
  /** تكلفة حركة الإرجاع الفعلية (موجبة)، أو null إن لم تُعرف. */
  cost: Num;
  currency_code?: string | null;
  original_total?: Num;
  warehouse_id?: string | null;
  customer_name?: string | null;
}
export interface ProductInfo {
  id: string;
  name: string;
  sku?: string | null;
  unit_name?: string | null;
  category_id?: string | null;
  category_name?: string | null;
}
export interface SupplierInfo {
  id: string;
  name: string;
  is_active?: boolean | null;
}
export interface StockSnapshot {
  quantity: Num;
  value: Num;
  /** الرصيد في نهاية الفترة إن طُلبت نهاية للفترة. */
  quantity_period_end?: Num;
}
export interface SupplierItemEngineInput {
  purchases: RawPurchaseLine[];
  purchaseReturns: RawPurchaseReturnLine[];
  sales: RawSalesLine[];
  salesReturns: RawSalesReturnLine[];
  products: Map<string, ProductInfo>;
  suppliers: Map<string, SupplierInfo>;
  stock: Map<string, StockSnapshot>;
  baseCurrency: string;
  /** روابط مورد/صنف تاريخية (مشتريات قبل الفترة) لعرض أصناف بلا مشتريات في الفترة. */
  extraLinks?: Array<{ supplier_id: string | null; product_id: string }>;
}

export type SupplierItemFlag =
  | "MULTI_CURRENCY"
  | "NO_PURCHASES_IN_PERIOD"
  | "NO_SALES"
  | "NEGATIVE_STOCK"
  | "SALES_EXCEED_SUPPLY"
  | "UNCOSTED_SALES"
  | "SHARED_ITEM"
  | "INACTIVE_SUPPLIER";

export interface SupplierItemRow {
  row_key: string;
  supplier_key: string;
  supplier_id: string | null;
  supplier_name: string;
  supplier_is_active: boolean;
  product_id: string;
  product_name: string;
  sku: string | null;
  category_id: string | null;
  category_name: string | null;
  unit_name: string | null;
  attribution: "exclusive" | "shared";
  supplier_count: number;
  purchase_invoice_count: number;
  purchase_qty: number;
  purchase_gross: number;
  purchase_discount: number;
  purchase_net: number;
  purchase_tax: number;
  purchase_additional_cost: number;
  purchase_cost_total: number;
  avg_purchase_unit_cost: number | null;
  last_purchase_unit_cost: number | null;
  last_purchase_date: string | null;
  purchase_return_count: number;
  purchase_return_qty: number;
  purchase_return_value: number;
  net_purchase_qty: number;
  net_purchase_value: number;
  sales_invoice_count: number;
  sales_qty: number;
  sales_value: number;
  sales_return_qty: number;
  sales_return_value: number;
  net_sales_qty: number;
  net_sales_value: number;
  last_sale_date: string | null;
  item_cogs: number | null;
  item_gross_profit: number | null;
  item_margin_pct: number | null;
  uncosted_net_sales: number;
  sell_through_pct: number | null;
  stock_qty: number;
  stock_qty_period_end: number;
  stock_value: number;
  currencies: string[];
  flags: SupplierItemFlag[];
}

export interface SupplierSummary {
  supplier_key: string;
  supplier_id: string | null;
  supplier_name: string;
  supplier_is_active: boolean;
  item_count: number;
  shared_item_count: number;
  purchase_invoice_count: number;
  purchase_qty: number;
  purchase_net: number;
  purchase_tax: number;
  purchase_return_value: number;
  net_purchase_value: number;
  /** صافي مبيعات الأصناف الحصرية لهذا المورد فقط (قابل للجمع بين الموردين). */
  exclusive_net_sales_value: number;
  exclusive_cogs: number | null;
  exclusive_gross_profit: number | null;
  /** صافي مبيعات كل أصناف المورد بما فيها المشتركة (غير قابل للجمع بين الموردين). */
  related_net_sales_value: number;
  stock_value: number;
  last_purchase_date: string | null;
}

export interface SupplierItemCheck {
  key: string;
  label: string;
  expected: number;
  actual: number;
  difference: number;
  passed: boolean;
  /** فحص معلوماتي يوضح فرقًا مقصودًا (التداخل في الأصناف المشتركة). */
  informational?: boolean;
}

export interface SupplierItemTotals {
  baseCurrency: string;
  supplierCount: number;
  itemCount: number;
  rowCount: number;
  sharedItemCount: number;
  totalPurchaseQty: number;
  totalPurchaseNet: number;
  totalPurchaseTax: number;
  totalPurchaseReturns: number;
  netPurchaseValue: number;
  totalSalesValue: number;
  totalSalesReturns: number;
  netSalesValue: number;
  costedNetSales: number;
  totalCogs: number;
  grossProfit: number;
  grossMarginPct: number | null;
  uncostedLines: number;
  uncostedNetSales: number;
  unlinkedSalesValue: number;
  unlinkedItemCount: number;
  stockValue: number;
  negativeStockItems: number;
  foreignCurrencyDocuments: number;
}

export interface SupplierItemReport {
  rows: SupplierItemRow[];
  suppliers: SupplierSummary[];
  totals: SupplierItemTotals;
  checks: SupplierItemCheck[];
}

// ── التجميع ─────────────────────────────────────────────────────────────────
interface PurchAcc {
  invoices: Set<string>;
  qty: Fx;
  gross: Fx;
  net: Fx;
  tax: Fx;
  additional: Fx;
  lastDate: string | null;
  lastUnit: Fx | null;
  returns: Set<string>;
  retQty: Fx;
  retNet: Fx;
  currencies: Set<string>;
  foreignDocs: Set<string>;
}
interface SalesAcc {
  invoices: Set<string>;
  qty: Fx;
  value: Fx;
  retQty: Fx;
  retValue: Fx;
  costedNet: Fx;
  cogs: Fx;
  hasCost: boolean;
  uncostedNet: Fx;
  uncostedLines: number;
  lastDate: string | null;
  currencies: Set<string>;
  foreignDocs: Set<string>;
}

const newPurch = (): PurchAcc => ({
  invoices: new Set(),
  qty: 0n,
  gross: 0n,
  net: 0n,
  tax: 0n,
  additional: 0n,
  lastDate: null,
  lastUnit: null,
  returns: new Set(),
  retQty: 0n,
  retNet: 0n,
  currencies: new Set(),
  foreignDocs: new Set(),
});
const newSales = (): SalesAcc => ({
  invoices: new Set(),
  qty: 0n,
  value: 0n,
  retQty: 0n,
  retValue: 0n,
  costedNet: 0n,
  cogs: 0n,
  hasCost: false,
  uncostedNet: 0n,
  uncostedLines: 0,
  lastDate: null,
  currencies: new Set(),
  foreignDocs: new Set(),
});

const isNull = (v: Num) => v === null || v === undefined || v === "";
const keyOf = (s: string | null) => s ?? UNKNOWN_SUPPLIER_KEY;

export function buildSupplierItemReport(input: SupplierItemEngineInput): SupplierItemReport {
  const base = (input.baseCurrency || "YER").toUpperCase();
  const cur = (c?: string | null) => (c ? String(c).toUpperCase() : base);

  const purch = new Map<string, PurchAcc>(); // supplierKey|productId
  const linkKeys = new Map<string, { supplier_id: string | null; product_id: string }>();
  const getP = (s: string | null, p: string) => {
    const k = `${keyOf(s)}|${p}`;
    let a = purch.get(k);
    if (!a) {
      a = newPurch();
      purch.set(k, a);
      linkKeys.set(k, { supplier_id: s, product_id: p });
    }
    return a;
  };

  let srcPurchNet = 0n;
  let srcPurchTax = 0n;
  let srcPurchQty = 0n;
  for (const l of input.purchases) {
    const a = getP(l.supplier_id ?? null, l.product_id);
    const q = fx(l.quantity);
    const net = isNull(l.net_amount) ? fx(l.total) - fx(l.tax) : fx(l.net_amount);
    const gross = fxMul(q, fx(l.unit_cost));
    a.invoices.add(l.invoice_id);
    a.qty += q;
    a.gross += gross > net ? gross : net;
    a.net += net;
    a.tax += fx(l.tax);
    a.additional += fx(l.allocated_additional_cost);
    if (!a.lastDate || l.created_at > a.lastDate) {
      a.lastDate = l.created_at;
      a.lastUnit = fx(l.unit_cost);
    }
    const c = cur(l.currency_code);
    if (c !== base) {
      a.currencies.add(c);
      a.foreignDocs.add(`pi:${l.invoice_id}`);
    }
    srcPurchNet += net;
    srcPurchTax += fx(l.tax);
    srcPurchQty += q;
  }
  let srcPurchRet = 0n;
  for (const l of input.purchaseReturns) {
    const a = getP(l.supplier_id ?? null, l.product_id);
    const net = fx(l.total) - fx(l.tax);
    a.returns.add(l.return_id);
    a.retQty += fx(l.quantity);
    a.retNet += net;
    const c = cur(l.currency_code);
    if (c !== base) {
      a.currencies.add(c);
      a.foreignDocs.add(`pr:${l.return_id}`);
    }
    srcPurchRet += net;
  }
  for (const link of input.extraLinks ?? []) getP(link.supplier_id ?? null, link.product_id);

  // المبيعات على مستوى الصنف.
  const sales = new Map<string, SalesAcc>();
  const getS = (p: string) => {
    let a = sales.get(p);
    if (!a) {
      a = newSales();
      sales.set(p, a);
    }
    return a;
  };
  let srcSalesNet = 0n;
  let srcSalesRet = 0n;
  let srcCogs = 0n;
  for (const l of input.sales) {
    const a = getS(l.product_id);
    const net = isNull(l.net_amount) ? fx(l.total) - fx(l.tax) : fx(l.net_amount);
    a.invoices.add(l.invoice_id);
    a.qty += fx(l.quantity);
    a.value += net;
    if (isNull(l.line_cost)) {
      a.uncostedNet += net;
      a.uncostedLines += 1;
    } else {
      a.hasCost = true;
      a.costedNet += net;
      a.cogs += fx(l.line_cost);
      srcCogs += fx(l.line_cost);
    }
    if (!a.lastDate || l.created_at > a.lastDate) a.lastDate = l.created_at;
    const c = cur(l.currency_code);
    if (c !== base) {
      a.currencies.add(c);
      a.foreignDocs.add(`si:${l.invoice_id}`);
    }
    srcSalesNet += net;
  }
  for (const l of input.salesReturns) {
    const a = getS(l.product_id);
    const net = fx(l.total) - fx(l.tax);
    a.retQty += fx(l.quantity);
    a.retValue += net;
    if (isNull(l.cost)) {
      a.uncostedNet -= net;
    } else {
      a.hasCost = true;
      a.costedNet -= net;
      a.cogs -= fx(l.cost);
      srcCogs -= fx(l.cost);
    }
    const c = cur(l.currency_code);
    if (c !== base) {
      a.currencies.add(c);
      a.foreignDocs.add(`sr:${l.return_id}`);
    }
    srcSalesRet += net;
  }

  // عدد الموردين الحقيقيين لكل صنف.
  const suppliersPerItem = new Map<string, Set<string>>();
  for (const [k, link] of linkKeys) {
    const set = suppliersPerItem.get(link.product_id) ?? new Set<string>();
    set.add(k.split("|")[0]);
    suppliersPerItem.set(link.product_id, set);
  }

  const rows: SupplierItemRow[] = [];
  for (const [k, link] of linkKeys) {
    const a = purch.get(k)!;
    const s = sales.get(link.product_id) ?? newSales();
    const product = input.products.get(link.product_id);
    const supplier = link.supplier_id ? input.suppliers.get(link.supplier_id) : undefined;
    const supplierCount = suppliersPerItem.get(link.product_id)?.size ?? 1;
    const stock = input.stock.get(link.product_id);
    const stockQty = fx(stock?.quantity);
    const stockEnd = isNull(stock?.quantity_period_end) ? stockQty : fx(stock?.quantity_period_end);
    const netPurchQty = a.qty - a.retQty;
    const netSalesQty = s.qty - s.retQty;
    const netSales = s.value - s.retValue;
    const cogs = s.hasCost ? s.cogs : null;
    const profit = cogs === null ? null : s.costedNet - cogs;
    const costTotal = a.net + a.additional;

    const flags: SupplierItemFlag[] = [];
    const currencies = new Set([...a.currencies, ...s.currencies]);
    if (currencies.size) flags.push("MULTI_CURRENCY");
    if (a.invoices.size === 0) flags.push("NO_PURCHASES_IN_PERIOD");
    if (s.invoices.size === 0 && s.retQty === 0n) flags.push("NO_SALES");
    if (stockQty < 0n || stockEnd < 0n) flags.push("NEGATIVE_STOCK");
    if (a.invoices.size > 0 && supplierCount === 1 && netSalesQty > netPurchQty)
      flags.push("SALES_EXCEED_SUPPLY");
    if (s.uncostedLines > 0) flags.push("UNCOSTED_SALES");
    if (supplierCount > 1) flags.push("SHARED_ITEM");
    if (supplier && supplier.is_active === false) flags.push("INACTIVE_SUPPLIER");

    rows.push({
      row_key: k,
      supplier_key: keyOf(link.supplier_id),
      supplier_id: link.supplier_id,
      supplier_name: link.supplier_id
        ? (supplier?.name ?? "مورد غير معروف")
        : UNKNOWN_SUPPLIER_NAME,
      supplier_is_active: supplier ? supplier.is_active !== false : true,
      product_id: link.product_id,
      product_name: product?.name ?? "صنف غير معروف",
      sku: product?.sku ?? null,
      category_id: product?.category_id ?? null,
      category_name: product?.category_name ?? null,
      unit_name: product?.unit_name ?? null,
      attribution: supplierCount > 1 ? "shared" : "exclusive",
      supplier_count: supplierCount,
      purchase_invoice_count: a.invoices.size,
      purchase_qty: qty(a.qty),
      purchase_gross: money(a.gross),
      purchase_discount: money(a.gross - a.net),
      purchase_net: money(a.net),
      purchase_tax: money(a.tax),
      purchase_additional_cost: money(a.additional),
      purchase_cost_total: money(costTotal),
      avg_purchase_unit_cost: (() => {
        const d = fxDiv(costTotal, a.qty);
        return d === null ? null : fxOut(d, 4);
      })(),
      last_purchase_unit_cost: a.lastUnit === null ? null : fxOut(a.lastUnit, 4),
      last_purchase_date: a.lastDate,
      purchase_return_count: a.returns.size,
      purchase_return_qty: qty(a.retQty),
      purchase_return_value: money(a.retNet),
      net_purchase_qty: qty(netPurchQty),
      net_purchase_value: money(a.net - a.retNet),
      sales_invoice_count: s.invoices.size,
      sales_qty: qty(s.qty),
      sales_value: money(s.value),
      sales_return_qty: qty(s.retQty),
      sales_return_value: money(s.retValue),
      net_sales_qty: qty(netSalesQty),
      net_sales_value: money(netSales),
      last_sale_date: s.lastDate,
      item_cogs: cogs === null ? null : money(cogs),
      item_gross_profit: profit === null ? null : money(profit),
      item_margin_pct: profit === null ? null : pct(profit, s.costedNet),
      uncosted_net_sales: money(s.uncostedNet),
      sell_through_pct: pct(netSalesQty, netPurchQty),
      stock_qty: qty(stockQty),
      stock_qty_period_end: qty(stockEnd),
      stock_value: money(fx(stock?.value)),
      currencies: [...currencies].sort(),
      flags,
    });
  }
  rows.sort(
    (x, y) =>
      x.supplier_name.localeCompare(y.supplier_name, "ar") ||
      x.product_name.localeCompare(y.product_name, "ar") ||
      x.row_key.localeCompare(y.row_key),
  );

  // ملخص الموردين (من القيم الدقيقة لا من الصفوف المقربة).
  const supAcc = new Map<
    string,
    {
      row: SupplierItemRow;
      items: number;
      shared: number;
      invoices: Set<string>;
      qty: Fx;
      net: Fx;
      tax: Fx;
      ret: Fx;
      exclSales: Fx;
      exclCogs: Fx;
      exclCostedNet: Fx;
      exclHasCost: boolean;
      relSales: Fx;
      stock: Fx;
      last: string | null;
    }
  >();
  const rowByKey = new Map(rows.map((r) => [r.row_key, r]));
  for (const [k, link] of linkKeys) {
    const sk = keyOf(link.supplier_id);
    const row = rowByKey.get(k)!;
    let acc = supAcc.get(sk);
    if (!acc) {
      acc = {
        row,
        items: 0,
        shared: 0,
        invoices: new Set(),
        qty: 0n,
        net: 0n,
        tax: 0n,
        ret: 0n,
        exclSales: 0n,
        exclCogs: 0n,
        exclCostedNet: 0n,
        exclHasCost: false,
        relSales: 0n,
        stock: 0n,
        last: null,
      };
      supAcc.set(sk, acc);
    }
    const a = purch.get(k)!;
    const s = sales.get(link.product_id) ?? newSales();
    acc.items += 1;
    a.invoices.forEach((i) => acc!.invoices.add(i));
    acc.qty += a.qty;
    acc.net += a.net;
    acc.tax += a.tax;
    acc.ret += a.retNet;
    acc.relSales += s.value - s.retValue;
    acc.stock += fx(input.stock.get(link.product_id)?.value);
    if (a.lastDate && (!acc.last || a.lastDate > acc.last)) acc.last = a.lastDate;
    if (row.attribution === "shared") acc.shared += 1;
    else {
      acc.exclSales += s.value - s.retValue;
      acc.exclCostedNet += s.costedNet;
      if (s.hasCost) {
        acc.exclHasCost = true;
        acc.exclCogs += s.cogs;
      }
    }
  }
  const summaries: SupplierSummary[] = [...supAcc.entries()].map(([sk, acc]) => ({
    supplier_key: sk,
    supplier_id: acc.row.supplier_id,
    supplier_name: acc.row.supplier_name,
    supplier_is_active: acc.row.supplier_is_active,
    item_count: acc.items,
    shared_item_count: acc.shared,
    purchase_invoice_count: acc.invoices.size,
    purchase_qty: qty(acc.qty),
    purchase_net: money(acc.net),
    purchase_tax: money(acc.tax),
    purchase_return_value: money(acc.ret),
    net_purchase_value: money(acc.net - acc.ret),
    exclusive_net_sales_value: money(acc.exclSales),
    exclusive_cogs: acc.exclHasCost ? money(acc.exclCogs) : null,
    exclusive_gross_profit: acc.exclHasCost ? money(acc.exclCostedNet - acc.exclCogs) : null,
    related_net_sales_value: money(acc.relSales),
    stock_value: money(acc.stock),
    last_purchase_date: acc.last,
  }));
  summaries.sort(
    (x, y) =>
      y.net_purchase_value - x.net_purchase_value ||
      x.supplier_name.localeCompare(y.supplier_name, "ar"),
  );

  // الإجماليات العامة: كل صنف مرة واحدة.
  const linkedItems = new Set([...linkKeys.values()].map((l) => l.product_id));
  let linkedSales = 0n;
  let linkedSalesGross = 0n;
  let linkedSalesRet = 0n;
  let costedNet = 0n;
  let cogs = 0n;
  let uncostedNet = 0n;
  let uncostedLines = 0;
  let unlinked = 0n;
  let unlinkedCogs = 0n;
  let unlinkedCount = 0;
  const foreignDocs = new Set<string>();
  for (const a of purch.values()) a.foreignDocs.forEach((d) => foreignDocs.add(d));
  for (const [p, s] of sales) {
    if (linkedItems.has(p)) {
      linkedSalesGross += s.value;
      linkedSalesRet += s.retValue;
      linkedSales += s.value - s.retValue;
      costedNet += s.costedNet;
      cogs += s.cogs;
      uncostedNet += s.uncostedNet;
      uncostedLines += s.uncostedLines;
      s.foreignDocs.forEach((d) => foreignDocs.add(d));
    } else {
      unlinked += s.value - s.retValue;
      unlinkedCogs += s.cogs;
      unlinkedCount += 1;
    }
  }
  let stockValue = 0n;
  let negative = 0;
  for (const p of linkedItems) {
    const st = input.stock.get(p);
    stockValue += fx(st?.value);
    if (fx(st?.quantity) < 0n) negative += 1;
  }
  const sharedItems = [...suppliersPerItem.values()].filter((s) => s.size > 1).length;
  const profit = costedNet - cogs;

  let rowsPurchNet = 0n;
  let rowsRet = 0n;
  let rowsSales = 0n;
  for (const [k] of linkKeys) {
    const a = purch.get(k)!;
    rowsPurchNet += a.net;
    rowsRet += a.retNet;
  }
  for (const r of rows) rowsSales += fx(r.net_sales_value);
  let supplierSum = 0n;
  for (const acc of supAcc.values()) supplierSum += acc.net - acc.ret;

  const mk = (
    key: string,
    label: string,
    expected: Fx,
    actual: Fx,
    informational = false,
  ): SupplierItemCheck => ({
    key,
    label,
    expected: money(expected),
    actual: money(actual),
    difference: money(actual - expected),
    passed: informational ? true : actual === expected,
    informational,
  });
  const checks: SupplierItemCheck[] = [
    mk(
      "purchases_match_documents",
      "صافي المشتريات في الجدول = مجموع أسطر فواتير الشراء",
      srcPurchNet,
      rowsPurchNet,
    ),
    mk(
      "purchase_returns_match_documents",
      "مرتجعات الشراء في الجدول = مجموع أسطر مستندات المرتجع",
      srcPurchRet,
      rowsRet,
    ),
    mk(
      "supplier_totals_match_report",
      "مجموع جداول الموردين = صافي مشتريات التقرير",
      rowsPurchNet - rowsRet,
      supplierSum,
    ),
    mk(
      "sales_match_documents",
      "صافي المبيعات المرتبطة + غير المرتبطة = فواتير البيع − مرتجعاتها",
      srcSalesNet - srcSalesRet,
      linkedSales + unlinked,
    ),
    mk(
      "cogs_match_movements",
      "تكلفة المبيعات = حركات الصرف الفعلية − تكلفة حركات المرتجع",
      srcCogs,
      cogs + unlinkedCogs,
    ),
    mk(
      "shared_sales_overlap",
      "مجموع مبيعات الصفوف − الإجمالي العام (تكرار الأصناف المشتركة)",
      linkedSales,
      rowsSales,
      true,
    ),
  ];

  const totals: SupplierItemTotals = {
    baseCurrency: base,
    supplierCount: summaries.length,
    itemCount: linkedItems.size,
    rowCount: rows.length,
    sharedItemCount: sharedItems,
    totalPurchaseQty: qty(srcPurchQty),
    totalPurchaseNet: money(rowsPurchNet),
    totalPurchaseTax: money(srcPurchTax),
    totalPurchaseReturns: money(rowsRet),
    netPurchaseValue: money(rowsPurchNet - rowsRet),
    totalSalesValue: money(linkedSalesGross),
    totalSalesReturns: money(linkedSalesRet),
    netSalesValue: money(linkedSales),
    costedNetSales: money(costedNet),
    totalCogs: money(cogs),
    grossProfit: money(profit),
    grossMarginPct: pct(profit, costedNet),
    uncostedLines,
    uncostedNetSales: money(uncostedNet),
    unlinkedSalesValue: money(unlinked),
    unlinkedItemCount: unlinkedCount,
    stockValue: money(stockValue),
    negativeStockItems: negative,
    foreignCurrencyDocuments: foreignDocs.size,
  };

  return { rows, suppliers: summaries, totals, checks };
}
