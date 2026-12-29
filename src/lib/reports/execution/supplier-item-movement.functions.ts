/**
 * Vortex ERP — دوال خادم تقرير حركة الموردين والأصناف.
 *
 * المصادر (عروض مسطحة فوق المستندات الأصلية، بلا تجميع SQL):
 *   purchase_register, purchase_return_register, sales_register, sales_return_register,
 *   stock_movements (تكلفة مرتجع البيع الفعلية ورصيد نهاية الفترة), inventory,
 *   item_cost_layers, products, units, categories, suppliers, company_settings.
 *
 * - قاعدة البيانات تفلتر فقط؛ كل الحساب في supplier-item-movement-engine.ts.
 * - تُجلب الصفوف كلها على دفعات (لا حد 1,000)، وقوائم المعرّفات على مقاطع.
 * - الحالات المعتمدة: confirmed و returned (الفاتورة المرتجعة كليًا تبقى ويقابلها مستند
 *   مرتجعها، فيصفو أثرها دون عدّ مزدوج). المسودة والملغاة مستبعدتان دائمًا.
 * - التكلفة والهامش وقيمة المخزون تُحذف من الاستجابة لمن لا يملك صلاحية التكلفة.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildSupplierItemReport,
  UNKNOWN_SUPPLIER_KEY,
  type ProductInfo,
  type RawPurchaseLine,
  type RawPurchaseReturnLine,
  type RawSalesLine,
  type RawSalesReturnLine,
  type StockSnapshot,
  type SupplierInfo,
  type SupplierItemEngineInput,
  type SupplierItemReport,
  type SupplierItemRow,
} from "../supplier-item-movement-engine";
import {
  SupplierItemMovementFilterSchema,
  type SupplierItemMovementFilters,
} from "../data-providers/filter-schemas";
import { COST_ROW_FIELDS, isCostColumn } from "../cost-visibility";
import { resolveDateRangeBoundaries } from "../rules";
import {
  canViewReportCost,
  fetchAllReportRows,
  IN_FILTER_CHUNK_SIZE,
  paginationSchema,
} from "./shared";

type Filters = SupplierItemMovementFilters;

export const POSTED_INVOICE_STATUSES = ["confirmed", "returned"] as const;

const reportRequestSchema = z.object({
  reportId: z.string().min(1).default("rep-suppliers-item-movement"),
  filters: SupplierItemMovementFilterSchema.default({}),
  pagination: paginationSchema,
});
const detailRequestSchema = z.object({
  filters: SupplierItemMovementFilterSchema.default({}),
  supplierKey: z.string().min(1).max(64),
  productId: z.string().uuid(),
});

// ── أدوات ───────────────────────────────────────────────────────────────────
async function inChunks<T>(
  ids: string[],
  fetcher: (chunk: string[]) => Promise<T[]>,
): Promise<T[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += IN_FILTER_CHUNK_SIZE) {
    out.push(...(await fetcher(unique.slice(i, i + IN_FILTER_CHUNK_SIZE))));
  }
  return out;
}

function boundaries(f: Filters) {
  const b = resolveDateRangeBoundaries(f.startDate, f.endDate);
  return { start: f.startDate ? b.startIso : null, end: f.endDate ? b.endIso : null };
}

function applyCommon(q: any, f: Filters, opts: { date?: boolean; supplier?: boolean } = {}) {
  const { start, end } = boundaries(f);
  if (opts.date !== false) {
    if (start) q = q.gte("created_at", start);
    if (end) q = q.lte("created_at", end);
  }
  if (opts.supplier) {
    if (f.unknownSupplierOnly) q = q.is("supplier_id", null);
    else if (f.supplierIds?.length) q = q.in("supplier_id", f.supplierIds);
  }
  if (f.productIds?.length) q = q.in("product_id", f.productIds);
  if (f.warehouseIds?.length) q = q.in("warehouse_id", f.warehouseIds);
  return q;
}

async function fetchBaseCurrency(supabase: any): Promise<string> {
  try {
    const { data, error } = await supabase
      .from("company_settings")
      .select("currency")
      .eq("id", 1)
      .maybeSingle();
    if (!error && typeof data?.currency === "string" && data.currency)
      return data.currency.toUpperCase();
  } catch {
    // الافتراضي أدناه
  }
  return "YER";
}

// ── المصادر ─────────────────────────────────────────────────────────────────
const PURCHASE_COLS =
  "line_id:purchase_item_id,invoice_id,invoice_number,created_at,status,supplier_id,product_id,quantity,unit_cost,tax,total,net_amount,allocated_additional_cost,currency_code,exchange_rate,original_total,warehouse_id";
const PURCHASE_RETURN_COLS =
  "line_id:return_item_id,return_id,return_number,created_at,invoice_id,invoice_number,supplier_id,product_id,quantity:base_quantity,tax,total,currency_code,original_total,warehouse_id";
const SALES_COLS =
  "line_id:invoice_item_id,invoice_id,invoice_number,created_at,status,product_id,quantity,tax,total,net_amount,line_cost,currency_code,original_total,warehouse_id,customer_name";
const SALES_RETURN_COLS =
  "line_id:return_item_id,return_id,return_number,created_at,invoice_id,invoice_number,product_id,quantity:base_quantity,tax,total,currency_code,original_total,warehouse_id,customer_name";

function fetchPurchases(supabase: any, f: Filters) {
  return fetchAllReportRows<RawPurchaseLine>(
    () =>
      applyCommon(
        supabase
          .from("purchase_register")
          .select(PURCHASE_COLS)
          .in("status", [...POSTED_INVOICE_STATUSES]),
        f,
        { supplier: true },
      ).order("purchase_item_id", { ascending: true }),
    "SupplierItems.purchases",
  );
}

function fetchPurchaseReturns(supabase: any, f: Filters) {
  return fetchAllReportRows<RawPurchaseReturnLine>(
    () =>
      applyCommon(supabase.from("purchase_return_register").select(PURCHASE_RETURN_COLS), f, {
        supplier: true,
      }).order("return_item_id", { ascending: true }),
    "SupplierItems.purchaseReturns",
  );
}

/** روابط مورد/صنف من كل المشتريات المعتمدة قبل بداية الفترة (عند اختيار النطاق الكامل). */
async function fetchHistoricalLinks(supabase: any, f: Filters) {
  const { start } = boundaries(f);
  if (f.linkScope !== "all_time" || !start) return [];
  const rows = await fetchAllReportRows<{ supplier_id: string | null; product_id: string }>(() => {
    let q = supabase
      .from("purchase_register")
      .select("purchase_item_id,supplier_id,product_id")
      .in("status", [...POSTED_INVOICE_STATUSES])
      .lt("created_at", start);
    q = applyCommon(q, f, { date: false, supplier: true });
    return q.order("purchase_item_id", { ascending: true });
  }, "SupplierItems.historicalLinks");
  const seen = new Map<string, { supplier_id: string | null; product_id: string }>();
  for (const r of rows)
    seen.set(`${r.supplier_id ?? ""}|${r.product_id}`, {
      supplier_id: r.supplier_id ?? null,
      product_id: r.product_id,
    });
  return [...seen.values()];
}

function salesQuery(
  supabase: any,
  table: string,
  cols: string,
  f: Filters,
  idCol: string,
  posted: boolean,
) {
  let q = supabase.from(table).select(cols);
  if (posted) q = q.in("status", [...POSTED_INVOICE_STATUSES]);
  return applyCommon(q, f).order(idCol, { ascending: true });
}

/**
 * المبيعات لا تحمل موردًا؛ عند تقييد التقرير بمورد أو صنف تُجلب مبيعات أصنافه فقط،
 * وإلا تُجلب كل المبيعات ليظهر غير المرتبط منها في المطابقة.
 */
async function fetchSalesSide(supabase: any, f: Filters, restrictTo: string[] | null) {
  const run = async <T>(
    table: string,
    cols: string,
    idCol: string,
    posted: boolean,
    ctx: string,
  ) => {
    if (restrictTo === null) {
      return fetchAllReportRows<T>(() => salesQuery(supabase, table, cols, f, idCol, posted), ctx);
    }
    return inChunks(restrictTo, (chunk) =>
      fetchAllReportRows<T>(
        () => salesQuery(supabase, table, cols, f, idCol, posted).in("product_id", chunk),
        ctx,
      ),
    );
  };
  const [sales, returns] = await Promise.all([
    run<RawSalesLine>("sales_register", SALES_COLS, "invoice_item_id", true, "SupplierItems.sales"),
    run<Omit<RawSalesReturnLine, "cost">>(
      "sales_return_register",
      SALES_RETURN_COLS,
      "return_item_id",
      false,
      "SupplierItems.salesReturns",
    ),
  ]);
  const withCost = await attachSalesReturnCost(supabase, returns as any[]);
  return { sales, salesReturns: withCost };
}

/** تكلفة مرتجع البيع من حركة الإرجاع الفعلية (source_type = sales_return)، موزعة بالكمية. */
async function attachSalesReturnCost(
  supabase: any,
  returns: Array<Omit<RawSalesReturnLine, "cost">>,
) {
  if (returns.length === 0) return [] as RawSalesReturnLine[];
  const movements = await inChunks(
    returns.map((r) => r.return_id),
    (chunk) =>
      fetchAllReportRows<{
        id: string;
        source_id: string;
        product_id: string;
        quantity: unknown;
        total_cost: unknown;
      }>(
        () =>
          supabase
            .from("stock_movements")
            .select("id,source_id,product_id,quantity,total_cost")
            .eq("source_type", "sales_return")
            .eq("owner_type", "COMPANY")
            .in("source_id", chunk)
            .order("id", { ascending: true }),
        "SupplierItems.salesReturnMovements",
      ),
  );
  const costBy = new Map<string, { cost: number; known: boolean }>();
  for (const m of movements) {
    const k = `${m.source_id}|${m.product_id}`;
    const prev = costBy.get(k) ?? { cost: 0, known: true };
    if (m.total_cost === null || m.total_cost === undefined) prev.known = false;
    else prev.cost += Math.abs(Number(m.total_cost));
    costBy.set(k, prev);
  }
  const qtyBy = new Map<string, number>();
  for (const r of returns) {
    const k = `${r.return_id}|${r.product_id}`;
    qtyBy.set(k, (qtyBy.get(k) ?? 0) + Number(r.quantity ?? 0));
  }
  return returns.map((r) => {
    const k = `${r.return_id}|${r.product_id}`;
    const c = costBy.get(k);
    const totalQty = qtyBy.get(k) ?? 0;
    let cost: number | null = null;
    if (c && c.known) cost = totalQty > 0 ? (c.cost * Number(r.quantity ?? 0)) / totalQty : c.cost;
    return { ...r, cost } as RawSalesReturnLine;
  });
}

async function fetchProducts(supabase: any, productIds: string[]) {
  const products = await inChunks(productIds, (chunk) =>
    fetchAllReportRows<any>(
      () =>
        supabase
          .from("products")
          .select("id,name,name_ar,sku,category_id,base_uom_id")
          .in("id", chunk)
          .order("id", { ascending: true }),
      "SupplierItems.products",
    ),
  );
  const unitIds = products.map((p) => p.base_uom_id).filter(Boolean);
  const categoryIds = products.map((p) => p.category_id).filter(Boolean);
  const [units, categories] = await Promise.all([
    inChunks(unitIds, (chunk) =>
      fetchAllReportRows<any>(
        () => supabase.from("units").select("id,name,name_ar").in("id", chunk).order("id"),
        "SupplierItems.units",
      ),
    ),
    inChunks(categoryIds, (chunk) =>
      fetchAllReportRows<any>(
        () => supabase.from("categories").select("id,name,name_ar").in("id", chunk).order("id"),
        "SupplierItems.categories",
      ),
    ),
  ]);
  const unitName = new Map(units.map((u) => [u.id, u.name_ar || u.name]));
  const catName = new Map(categories.map((c) => [c.id, c.name_ar || c.name]));
  const map = new Map<string, ProductInfo>();
  for (const p of products) {
    map.set(p.id, {
      id: p.id,
      name: p.name_ar || p.name || "صنف",
      sku: p.sku ?? null,
      category_id: p.category_id ?? null,
      category_name: p.category_id ? (catName.get(p.category_id) ?? null) : null,
      unit_name: p.base_uom_id ? (unitName.get(p.base_uom_id) ?? null) : null,
    });
  }
  return map;
}

async function productsInCategories(supabase: any, categoryIds: string[]) {
  const rows = await inChunks(categoryIds, (chunk) =>
    fetchAllReportRows<{ id: string }>(
      () => supabase.from("products").select("id").in("category_id", chunk).order("id"),
      "SupplierItems.categoryProducts",
    ),
  );
  return rows.map((r) => r.id);
}

async function fetchSuppliers(supabase: any, ids: string[]) {
  const rows = await inChunks(ids, (chunk) =>
    fetchAllReportRows<any>(
      () => supabase.from("suppliers").select("id,name,is_active").in("id", chunk).order("id"),
      "SupplierItems.suppliers",
    ),
  );
  return new Map<string, SupplierInfo>(
    rows.map((s) => [s.id, { id: s.id, name: s.name, is_active: s.is_active }]),
  );
}

/** الرصيد الفعلي من جدول المخزون، والقيمة من طبقات التكلفة، ورصيد نهاية الفترة بطرح حركات ما بعدها. */
async function fetchStock(supabase: any, f: Filters, productIds: string[]) {
  const { end } = boundaries(f);
  const wh = (q: any) => (f.warehouseIds?.length ? q.in("warehouse_id", f.warehouseIds) : q);
  const [inv, layers, later] = await Promise.all([
    inChunks(productIds, (chunk) =>
      fetchAllReportRows<any>(
        () =>
          wh(
            supabase
              .from("inventory")
              .select("id,product_id,quantity")
              .eq("owner_type", "COMPANY")
              .in("product_id", chunk),
          ).order("id"),
        "SupplierItems.inventory",
      ),
    ),
    inChunks(productIds, (chunk) =>
      fetchAllReportRows<any>(
        () =>
          wh(
            supabase
              .from("item_cost_layers")
              .select("id,product_id,total_value")
              .eq("owner_type", "COMPANY")
              .in("product_id", chunk),
          ).order("id"),
        "SupplierItems.costLayers",
      ),
    ),
    end
      ? inChunks(productIds, (chunk) =>
          fetchAllReportRows<any>(
            () =>
              wh(
                supabase
                  .from("stock_movements")
                  .select("id,product_id,quantity")
                  .eq("owner_type", "COMPANY")
                  .gt("created_at", end)
                  .in("product_id", chunk),
              ).order("id"),
            "SupplierItems.laterMovements",
          ),
        )
      : Promise.resolve([] as any[]),
  ]);
  const acc = new Map<string, { q: number; v: number; later: number }>();
  const get = (p: string) => {
    let a = acc.get(p);
    if (!a) acc.set(p, (a = { q: 0, v: 0, later: 0 }));
    return a;
  };
  // الجمع بنقطة ثابتة لتجنّب أخطاء الكسور.
  const add = (x: number, y: unknown) => Math.round((x + Number(y ?? 0)) * 1e9) / 1e9;
  for (const r of inv) get(r.product_id).q = add(get(r.product_id).q, r.quantity);
  for (const r of layers) get(r.product_id).v = add(get(r.product_id).v, r.total_value);
  for (const r of later) get(r.product_id).later = add(get(r.product_id).later, r.quantity);
  const map = new Map<string, StockSnapshot>();
  for (const [p, a] of acc) {
    map.set(p, {
      quantity: a.q,
      value: a.v,
      quantity_period_end: end ? Math.round((a.q - a.later) * 1e9) / 1e9 : a.q,
    });
  }
  return map;
}

// ── التجميع ─────────────────────────────────────────────────────────────────
export interface LoadedSupplierItemReport {
  report: SupplierItemReport;
  input: SupplierItemEngineInput;
}

export async function loadSupplierItemReport(
  supabase: any,
  rawFilters: Filters,
): Promise<LoadedSupplierItemReport> {
  const f: Filters = { ...rawFilters };
  if (f.categoryIds?.length) {
    const inCats = await productsInCategories(supabase, f.categoryIds);
    const allowed = f.productIds?.length
      ? inCats.filter((id) => f.productIds!.includes(id))
      : inCats;
    f.productIds = allowed.length ? allowed : ["00000000-0000-0000-0000-000000000000"];
  }

  const [purchases, purchaseReturns, historical, baseCurrency] = await Promise.all([
    fetchPurchases(supabase, f),
    fetchPurchaseReturns(supabase, f),
    fetchHistoricalLinks(supabase, f),
    fetchBaseCurrency(supabase),
  ]);

  const linkedProducts = new Set<string>();
  for (const l of purchases) linkedProducts.add(l.product_id);
  for (const l of purchaseReturns) linkedProducts.add(l.product_id);
  for (const l of historical) linkedProducts.add(l.product_id);

  const restricted = Boolean(
    f.unknownSupplierOnly || f.supplierIds?.length || f.productIds?.length,
  );
  const { sales, salesReturns } = await fetchSalesSide(
    supabase,
    f,
    restricted ? [...linkedProducts] : null,
  );

  const allProducts = new Set(linkedProducts);
  for (const l of sales) allProducts.add(l.product_id);
  for (const l of salesReturns) allProducts.add(l.product_id);
  const supplierIds = new Set<string>();
  for (const l of [...purchases, ...purchaseReturns, ...historical])
    if (l.supplier_id) supplierIds.add(l.supplier_id);

  const [products, suppliers, stock] = await Promise.all([
    fetchProducts(supabase, [...allProducts]),
    fetchSuppliers(supabase, [...supplierIds]),
    fetchStock(supabase, f, [...linkedProducts]),
  ]);

  const input: SupplierItemEngineInput = {
    purchases,
    purchaseReturns,
    sales,
    salesReturns,
    products,
    suppliers,
    stock,
    baseCurrency,
    extraLinks: historical,
  };
  return { report: buildSupplierItemReport(input), input };
}

/** فلاتر العرض (البحث والإسناد والرصيد والنشاط) تُعيد بناء التقرير على الصفوف المطابقة فقط، فتبقى الإجماليات والمطابقة على ما يُعرض. */
export function applyRowFilters(loaded: LoadedSupplierItemReport, f: Filters): SupplierItemReport {
  const needle = f.search?.trim().toLowerCase() ?? "";
  const attribution = f.attribution ?? "all";
  const stockState = f.stockState ?? "all";
  const activity = f.activity ?? "all";
  if (!needle && attribution === "all" && stockState === "all" && activity === "all")
    return loaded.report;

  const keep = (r: SupplierItemRow) => {
    if (
      needle &&
      ![r.supplier_name, r.product_name, r.sku, r.category_name].some((v) =>
        v?.toLowerCase().includes(needle),
      )
    )
      return false;
    if (attribution !== "all" && r.attribution !== attribution) return false;
    if (stockState === "in_stock" && !(r.stock_qty > 0)) return false;
    if (stockState === "zero" && r.stock_qty !== 0) return false;
    if (stockState === "negative" && !(r.stock_qty < 0)) return false;
    if (activity === "with_sales" && r.flags.includes("NO_SALES")) return false;
    if (activity === "no_sales" && !r.flags.includes("NO_SALES")) return false;
    if (activity === "uncosted" && !r.flags.includes("UNCOSTED_SALES")) return false;
    return true;
  };
  const kept = loaded.report.rows.filter(keep);
  const pairs = new Set(kept.map((r) => `${r.supplier_id ?? ""}|${r.product_id}`));
  const items = new Set(kept.map((r) => r.product_id));
  const pair = (s: string | null, p: string) => pairs.has(`${s ?? ""}|${p}`);
  const i = loaded.input;
  return buildSupplierItemReport({
    ...i,
    purchases: i.purchases.filter((l) => pair(l.supplier_id, l.product_id)),
    purchaseReturns: i.purchaseReturns.filter((l) => pair(l.supplier_id, l.product_id)),
    sales: i.sales.filter((l) => items.has(l.product_id)),
    salesReturns: i.salesReturns.filter((l) => items.has(l.product_id)),
    extraLinks: kept.map((r) => ({ supplier_id: r.supplier_id, product_id: r.product_id })),
  });
}

function stripCost<T extends Record<string, any>>(obj: T): T {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj))
    if (!COST_ROW_FIELDS.has(k) && !isCostColumn(k)) out[k] = v;
  return out as T;
}

export const executeSupplierItemMovementReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => reportRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const supabase: any = context.supabase;
    const userId: string | undefined = context.userId ?? context.user?.id;
    const f: Filters = data.filters ?? {};
    const [canViewCost, loaded] = await Promise.all([
      canViewReportCost(supabase, userId),
      loadSupplierItemReport(supabase, f),
    ]);
    const report = applyRowFilters(loaded, f);

    const page = data.pagination?.page ?? 1;
    const pageSize = data.pagination?.pageSize ?? 25;
    const suppliersPage = f.forExport
      ? report.suppliers
      : report.suppliers.slice((page - 1) * pageSize, page * pageSize);
    const onPage = new Set(suppliersPage.map((s) => s.supplier_key));
    const rows = report.rows.filter((r) => onPage.has(r.supplier_key));

    return {
      rows: canViewCost ? rows : rows.map(stripCost),
      suppliers: canViewCost ? suppliersPage : suppliersPage.map(stripCost),
      totals: canViewCost ? report.totals : stripCost(report.totals),
      checks: canViewCost
        ? report.checks
        : report.checks.filter((c) => c.key !== "cogs_match_movements"),
      totalSuppliers: report.suppliers.length,
      totalRows: report.rows.length,
      canViewCost,
    };
  });

/** المستندات الأصلية خلف صف مورد/صنف: فواتير ومرتجعات الشراء للمورد، وفواتير ومرتجعات البيع للصنف. */
export const executeSupplierItemMovementDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((data: unknown) => detailRequestSchema.parse(data))
  .handler(async ({ data, context }: any) => {
    const supabase: any = context.supabase;
    const userId: string | undefined = context.userId ?? context.user?.id;
    const unknown = data.supplierKey === UNKNOWN_SUPPLIER_KEY;
    const f: Filters = {
      ...data.filters,
      productIds: [data.productId],
      categoryIds: undefined,
      supplierIds: unknown ? undefined : [data.supplierKey],
      unknownSupplierOnly: unknown,
    };
    const [canViewCost, purchases, purchaseReturns, salesSide] = await Promise.all([
      canViewReportCost(supabase, userId),
      fetchPurchases(supabase, f),
      fetchPurchaseReturns(supabase, f),
      fetchSalesSide(supabase, f, [data.productId]),
    ]);
    const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
    const docs = [
      ...purchases.map((l) => ({
        kind: "purchase",
        document_id: l.invoice_id,
        document_number: l.invoice_number,
        created_at: l.created_at,
        party: null,
        quantity: num(l.quantity),
        unit_value: num(l.unit_cost),
        net_value: num(l.net_amount),
        tax: num(l.tax),
        total: num(l.total),
        cost: null as number | null,
        currency_code: l.currency_code ?? null,
        original_total: num(l.original_total),
        related_invoice: null as string | null,
      })),
      ...purchaseReturns.map((l) => ({
        kind: "purchase_return",
        document_id: l.return_id,
        document_number: l.return_number,
        created_at: l.created_at,
        party: null,
        quantity: num(l.quantity),
        unit_value: null,
        net_value: (num(l.total) ?? 0) - (num(l.tax) ?? 0),
        tax: num(l.tax),
        total: num(l.total),
        cost: null,
        currency_code: l.currency_code ?? null,
        original_total: num(l.original_total),
        related_invoice: l.invoice_number ?? null,
      })),
      ...salesSide.sales.map((l) => ({
        kind: "sale",
        document_id: l.invoice_id,
        document_number: l.invoice_number,
        created_at: l.created_at,
        party: l.customer_name ?? null,
        quantity: num(l.quantity),
        unit_value: null,
        net_value: num(l.net_amount),
        tax: num(l.tax),
        total: num(l.total),
        cost: num(l.line_cost),
        currency_code: l.currency_code ?? null,
        original_total: num(l.original_total),
        related_invoice: null,
      })),
      ...salesSide.salesReturns.map((l) => ({
        kind: "sales_return",
        document_id: l.return_id,
        document_number: l.return_number,
        created_at: l.created_at,
        party: l.customer_name ?? null,
        quantity: num(l.quantity),
        unit_value: null,
        net_value: (num(l.total) ?? 0) - (num(l.tax) ?? 0),
        tax: num(l.tax),
        total: num(l.total),
        cost: num(l.cost),
        currency_code: l.currency_code ?? null,
        original_total: num(l.original_total),
        related_invoice: l.invoice_number ?? null,
      })),
    ].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    return {
      documents: canViewCost ? docs : docs.map((d) => ({ ...d, cost: null })),
      canViewCost,
    };
  });
