/**
 * محمّلات تقارير التحليل الإضافية في الخادم (قراءة من العروض المسطحة + حساب في Node/TS):
 *  - المبيعات حسب الكاشير
 *  - تحليل مرتجعات المبيعات
 *  - الأصناف المباعة بخسارة
 *  - توزيع المبيعات حسب الساعة
 *  - تحليل أسعار الشراء
 */
import {
  computeLossMakingItemsRows,
  computePurchasePriceAnalysisRows,
  computeSalesByCashierRows,
  computeSalesHourlyRows,
  computeSalesReturnsAnalysisRows,
} from "./calculations/analytics";
import { sortReportRows } from "./contract";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import {
  applyPurchaseLineFilters,
  applyReturnLineFilters,
  applySalesLineFilters,
} from "./filters";
import type { ServerReportResult } from "./server-reports";

const SALES_COLS = [
  "invoice_item_id",
  "invoice_id",
  "created_at",
  "created_by",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "unit_price",
  "tax",
  "total",
  "net_amount",
  "line_cost",
] as const;

const SALES_RETURN_COLS = [
  "return_item_id",
  "return_id",
  "invoice_id",
  "invoice_item_id",
  "created_by",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "tax",
  "total",
] as const;

const PURCHASE_COLS = [
  "purchase_item_id",
  "created_at",
  "product_id",
  "sku",
  "item_name",
  "item_name_ar",
  "quantity",
  "unit_cost",
] as const;

async function fetchSalesAndReturns(supabase: any, filters: Record<string, any>) {
  const [lines, returnLines] = await Promise.all([
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_register",
      columns: SALES_COLS,
      key: "invoice_item_id",
      apply: (query) => applySalesLineFilters(query, filters),
      context: "AnalyticsSales",
    }),
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "sales_return_register",
      columns: SALES_RETURN_COLS,
      key: "return_item_id",
      apply: (query) => applyReturnLineFilters(query, filters, "customer"),
      context: "AnalyticsSalesReturns",
    }),
  ]);
  const lineById = new Map(lines.map((row) => [row.invoice_item_id as string, row]));
  const missingIds = returnLines
    .map((row) => row.invoice_item_id as string | null)
    .filter((id): id is string => Boolean(id) && !lineById.has(id as string));
  const originals = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "sales_register",
    columns: ["invoice_item_id", "quantity", "net_amount", "line_cost"],
    idColumn: "invoice_item_id",
    ids: missingIds,
    context: "AnalyticsReturnOrigins",
  });
  const originalById = new Map(lineById);
  for (const row of originals) originalById.set(row.invoice_item_id, row);
  const returns = returnLines.map((row) => ({
    ...row,
    original: row.invoice_item_id ? (originalById.get(row.invoice_item_id) ?? null) : null,
  }));
  return { lines, returns };
}

export async function computeSalesByCashierReport(
  supabase: any,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
): Promise<ServerReportResult> {
  const { lines, returns } = await fetchSalesAndReturns(supabase, filters);
  const userIds = Array.from(
    new Set(
      [...lines, ...returns].map((row) => row.created_by as string | null).filter(Boolean) as string[],
    ),
  );
  const users = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "profiles",
    columns: ["id", "full_name"],
    idColumn: "id",
    ids: userIds,
    context: "SalesByCashierUsers",
  });
  const userNames = new Map(users.map((u) => [u.id as string, String(u.full_name || "مستخدم")]));
  const result = computeSalesByCashierRows(lines, returns, userNames);
  return {
    rows: sortReportRows(result.rows, sort.field ?? "net_after_returns", sort.order ?? "desc"),
    metrics: result.metrics,
  };
}

export async function computeSalesReturnsAnalysisReport(
  supabase: any,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
): Promise<ServerReportResult> {
  const { lines, returns } = await fetchSalesAndReturns(supabase, filters);
  const grossSalesNet = lines.reduce((sum, row) => sum + Number(row.net_amount ?? 0), 0);
  const result = computeSalesReturnsAnalysisRows(returns, grossSalesNet);
  return {
    rows: sortReportRows(result.rows, sort.field ?? "net_returns", sort.order ?? "desc"),
    metrics: result.metrics,
  };
}

export async function computeLossMakingItemsReport(
  supabase: any,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
): Promise<ServerReportResult> {
  const { lines, returns } = await fetchSalesAndReturns(supabase, filters);
  const result = computeLossMakingItemsRows(lines, returns);
  return {
    rows: sortReportRows(result.rows, sort.field ?? "gross_margin", sort.order ?? "asc"),
    metrics: result.metrics,
  };
}

export async function computeSalesHourlyReport(
  supabase: any,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
): Promise<ServerReportResult> {
  const lines = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "sales_register",
    columns: SALES_COLS,
    key: "invoice_item_id",
    apply: (query) => applySalesLineFilters(query, filters),
    context: "SalesHourly",
  });
  const result = computeSalesHourlyRows(lines);
  return {
    rows: sortReportRows(result.rows, sort.field ?? "hour_number", sort.order ?? "asc"),
    metrics: result.metrics,
  };
}

export async function computePurchasePriceAnalysisReport(
  supabase: any,
  filters: Record<string, any>,
  sort: { field?: string; order?: "asc" | "desc" },
): Promise<ServerReportResult> {
  const lines = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "purchase_register",
    columns: PURCHASE_COLS,
    key: "purchase_item_id",
    apply: (query) => applyPurchaseLineFilters(query, filters),
    context: "PurchasePriceAnalysis",
  });
  const result = computePurchasePriceAnalysisRows(lines);
  return {
    rows: sortReportRows(result.rows, sort.field ?? "price_change_pct", sort.order ?? "desc"),
    metrics: result.metrics,
  };
}
