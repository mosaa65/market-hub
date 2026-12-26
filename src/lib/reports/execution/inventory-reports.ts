/**
 * تقارير المخزون في الخادم (R6): الأرصدة والتقييم، وملخص الحركة.
 * الجلب من `inventory_valuation` و`stock_movement_report_rows`، والحساب في
 * `calculations/stock-summary.ts`.
 */
import { resolveDateRangeBoundaries, round2, round3 } from "../rules";
import { sortReportRows } from "./contract";
import { fetchRowsKeyset } from "./fetch";
import { applyOneOrMany } from "./filters";
import { searchTerm, toNumber } from "./shared";
import {
  STOCK_SUMMARY_COLUMNS,
  stockStatus,
  summarizeStockMovements,
  type StockMovementInput,
} from "./calculations/stock-summary";
import { todayBusinessDate } from "./party-reports";

type AnyFilters = Record<string, any>;
type Sort = { field?: string; order?: "asc" | "desc" };

function matches(term: string, ...values: Array<string | null | undefined>) {
  if (!term) return true;
  const needle = term.toLowerCase();
  return values.some((value) => value && value.toLowerCase().includes(needle));
}

const VALUATION_COLUMNS = [
  "item_id",
  "item_name",
  "item_name_ar",
  "sku",
  "warehouse_id",
  "warehouse_name",
  "warehouse_name_ar",
  "quantity",
  "costing_method",
  "reference_unit_cost",
  "reference_valuation",
  "valuation_is_reference_based",
  "base_uom_name",
  "base_uom_name_ar",
  "min_stock",
];

async function fetchValuation(supabase: any, filters: AnyFilters) {
  // inventory_valuation بلا معرّف صف واحد؛ الترتيب الثابت بالصنف ثم المستودع يكفي للدفعات.
  const rows: Record<string, any>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from("inventory_valuation")
      .select(VALUATION_COLUMNS.join(","))
      .order("item_id", { ascending: true })
      .order("warehouse_id", { ascending: true })
      .range(from, from + pageSize - 1);
    query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
    query = applyOneOrMany(query, "item_id", filters.productIds, filters.productId);
    const { data, error } = await query;
    if (error) throw new Error(`[InventoryValuation] ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

/** أرصدة وتقييم المخزون الحالية لكل صنف ومستودع. */
export async function computeInventoryValuationReport(
  supabase: any,
  filters: AnyFilters,
  sort: Sort = {},
) {
  const term = searchTerm(filters.search);
  const rows: Record<string, any>[] = [];
  let value = 0;
  let low = 0;
  let out = 0;
  const items = new Set<string>();
  for (const row of await fetchValuation(supabase, filters)) {
    if (!matches(term, row.sku, row.item_name_ar, row.item_name)) continue;
    const quantity = round3(toNumber(row.quantity));
    const minStock = row.min_stock === null ? null : toNumber(row.min_stock);
    const status = stockStatus(quantity, minStock);
    if (filters.status && filters.status !== status) continue;
    if (filters.nonZeroOnly && quantity === 0) continue;
    const valuation = round2(toNumber(row.reference_valuation));
    value += valuation;
    items.add(row.item_id);
    if (status === "low_stock") low += 1;
    if (status === "out_of_stock") out += 1;
    rows.push({
      id: `${row.item_id}:${row.warehouse_id}`,
      item_id: row.item_id,
      sku: row.sku,
      item_name_ar: row.item_name_ar ?? row.item_name,
      warehouse_id: row.warehouse_id,
      warehouse_name: row.warehouse_name_ar ?? row.warehouse_name,
      quantity,
      unit_name: row.base_uom_name_ar ?? row.base_uom_name ?? null,
      reference_unit_cost: toNumber(row.reference_unit_cost),
      reference_valuation: valuation,
      min_stock: minStock,
      stock_status: status,
      costing_method: row.costing_method,
    });
  }
  return {
    rows: sortReportRows(rows, sort.field ?? "reference_valuation", sort.order ?? "desc"),
    metrics: {
      inventoryValue: round2(value),
      itemCount: items.size,
      positionCount: rows.length,
      lowStockCount: low,
      outOfStockCount: out,
    } as Record<string, number | null>,
    costBasisNotice: "REFERENCE_ONLY" as const,
  };
}

/**
 * ملخص حركة المخزون للفترة: أول المدة + الحركات حسب النوع = آخر المدة، لكل صنف
 * (أو صنف ومستودع عند اختيار مستودع). مخزون الشركة فقط، كما في `stock_positions`.
 * حين تنتهي الفترة اليوم يُطابق آخر المدة مع الرصيد الحالي ويُعد الفرق.
 */
export async function computeStockMovementSummary(
  supabase: any,
  filters: AnyFilters,
  sort: Sort = {},
) {
  const { startIso, endIso } = resolveDateRangeBoundaries(filters.startDate, filters.endDate);
  const byWarehouse = Boolean(filters.warehouseId || filters.warehouseIds?.length);
  const movements = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "stock_movement_report_rows",
    columns: [
      "movement_id",
      "created_at",
      "product_id",
      "item_name",
      "item_name_ar",
      "sku",
      "warehouse_id",
      "warehouse_name",
      "warehouse_name_ar",
      "movement_type",
      "quantity",
    ],
    key: "movement_id",
    apply: (query) => {
      query = query.eq("owner_type", "COMPANY").is("owner_id", null).lte("created_at", endIso);
      query = applyOneOrMany(query, "product_id", filters.productIds, filters.productId);
      query = applyOneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
      return applyOneOrMany(query, "category_id", filters.categoryIds, filters.categoryId);
    },
    context: "StockMovementSummary",
  });
  const names = new Map<string, Record<string, any>>();
  for (const movement of movements)
    if (!names.has(movement.product_id)) names.set(movement.product_id, movement);
  const warehouses = new Map<string, string | null>();
  for (const movement of movements)
    if (movement.warehouse_id && !warehouses.has(movement.warehouse_id))
      warehouses.set(movement.warehouse_id, movement.warehouse_name_ar ?? movement.warehouse_name);

  const summary = summarizeStockMovements(
    movements as unknown as StockMovementInput[],
    { startIso: filters.startDate ? startIso : null, endIso },
    { byWarehouse },
  );

  // مطابقة آخر المدة مع الرصيد الحالي إذا لم تنته الفترة قبل اليوم.
  const endsToday = !filters.endDate || filters.endDate >= todayBusinessDate();
  const current = new Map<string, number>();
  if (endsToday) {
    for (const row of await fetchValuation(supabase, filters)) {
      const key = byWarehouse ? `${row.item_id}:${row.warehouse_id ?? ""}` : row.item_id;
      current.set(key, (current.get(key) ?? 0) + toNumber(row.quantity));
    }
  }

  const term = searchTerm(filters.search);
  const rows: Record<string, any>[] = [];
  const totals: Record<string, number> = { opening: 0, closing: 0 };
  for (const column of STOCK_SUMMARY_COLUMNS) totals[column] = 0;
  let mismatches = 0;
  for (const row of summary.values()) {
    const item = names.get(row.product_id);
    if (!matches(term, item?.sku, item?.item_name_ar, item?.item_name)) continue;
    if (filters.nonZeroOnly && row.movements === 0 && row.closing === 0) continue;
    const position = endsToday ? round3(current.get(row.key) ?? 0) : null;
    const difference = position === null ? null : round3(row.closing - position);
    if (difference !== null && Math.abs(difference) >= 0.001) mismatches += 1;
    totals.opening += row.opening;
    totals.closing += row.closing;
    for (const column of STOCK_SUMMARY_COLUMNS) totals[column] += row[column];
    rows.push({
      id: row.key,
      product_id: row.product_id,
      sku: item?.sku ?? null,
      item_name_ar: item?.item_name_ar ?? item?.item_name ?? null,
      warehouse_id: row.warehouse_id,
      warehouse_name: row.warehouse_id ? (warehouses.get(row.warehouse_id) ?? null) : null,
      opening_quantity: row.opening,
      ...Object.fromEntries(STOCK_SUMMARY_COLUMNS.map((column) => [column, row[column]])),
      closing_quantity: row.closing,
      position_quantity: position,
      position_difference: difference,
      movement_count: row.movements,
    });
  }
  const metrics: Record<string, number | null> = {
    itemCount: rows.length,
    openingQuantity: round3(totals.opening),
    closingQuantity: round3(totals.closing),
    positionMismatchCount: endsToday ? mismatches : null,
  };
  for (const column of STOCK_SUMMARY_COLUMNS) metrics[column] = round3(totals[column]);
  return {
    rows: sortReportRows(rows, sort.field ?? "item_name_ar", sort.order ?? "asc"),
    metrics,
  };
}
