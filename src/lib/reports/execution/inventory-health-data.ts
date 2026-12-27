/**
 * محمّل بيانات صحة المخزون المشترك بين تقريري «المنتهية والمنخفضة» و«الراكدة».
 *
 * المصادر (قراءة فقط، RLS نافذة):
 * - الكمية والحد الأدنى: `inventory_low_stock` (كل أرصدة الشركة + صفوف صفرية لأصناف حدها موجب).
 * - التكلفة الفعلية: `item_cost_layers` لملكية الشركة.
 * - الحركات: `stock_movement_report_rows` لملكية الشركة.
 * - بيانات الصنف والتصنيف: `products` و`categories`.
 * - الوارد المتوقع: فواتير الشراء المسودة غير المرحّلة، والتحويلات بحالة pending/in_transit.
 */
import { resolveDateRangeBoundaries } from "../rules";
import { fetchRowsByIds, fetchRowsKeyset } from "./fetch";
import { searchTerm, toNumber } from "./shared";
import {
  positionKey,
  summarizeHealthMovements,
  type PositionMovementStats,
} from "./calculations/inventory-health";

type AnyFilters = Record<string, any>;

export interface HealthPosition {
  key: string;
  item_id: string;
  sku: string | null;
  item_name_ar: string;
  warehouse_id: string;
  warehouse_name: string | null;
  quantity: number;
  min_stock: number | null;
  unit_name: string | null;
  costing_method: string | null;
  category_id: string | null;
  category_name: string | null;
  is_sellable: boolean;
  is_purchasable: boolean;
}

export function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const dayStartIso = (dateKey: string) => resolveDateRangeBoundaries(dateKey, null).startIso;

function oneOrMany(query: any, column: string, many?: string[], one?: string) {
  if (many?.length) return query.in(column, many);
  if (one) return query.eq(column, one);
  return query;
}

const warehouseIdsOf = (filters: AnyFilters): string[] | undefined =>
  filters.warehouseIds?.length
    ? filters.warehouseIds
    : filters.warehouseId
      ? [filters.warehouseId]
      : undefined;

/** أرصدة الأصناف في المستودعات بعد فلاتر المستودع والصنف والتصنيف والبحث. */
export async function loadHealthPositions(
  supabase: any,
  filters: AnyFilters,
): Promise<HealthPosition[]> {
  const raw: Record<string, any>[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from("inventory_low_stock")
      .select(
        "item_id,item_name,item_name_ar,sku,warehouse_id,warehouse_name,warehouse_name_ar,quantity,costing_method,base_uom_name,base_uom_name_ar,min_stock",
      )
      .order("item_id", { ascending: true })
      .order("warehouse_id", { ascending: true })
      .range(from, from + pageSize - 1);
    query = oneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
    query = oneOrMany(query, "item_id", filters.productIds, filters.productId);
    const { data, error } = await query;
    if (error) throw new Error(`[Inventory health positions] ${error.message}`);
    raw.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }

  const products = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "products",
    columns: ["id", "category_id", "is_sellable", "is_purchasable"],
    idColumn: "id",
    ids: raw.map((row) => row.item_id),
    context: "Inventory health products",
  });
  const productById = new Map(products.map((p) => [p.id, p]));
  const categories = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "categories",
    columns: ["id", "name", "name_ar"],
    idColumn: "id",
    ids: products.map((p) => p.category_id),
    context: "Inventory health categories",
  });
  const categoryName = new Map(categories.map((c) => [c.id, c.name_ar ?? c.name ?? null]));

  const term = searchTerm(filters.search).toLowerCase();
  const categoryIds: string[] | undefined = filters.categoryIds?.length
    ? filters.categoryIds
    : filters.categoryId
      ? [filters.categoryId]
      : undefined;

  const out: HealthPosition[] = [];
  for (const row of raw) {
    const product = productById.get(row.item_id) ?? {};
    const categoryId = product.category_id ?? null;
    if (categoryIds && (!categoryId || !categoryIds.includes(categoryId))) continue;
    if (
      term &&
      ![row.sku, row.item_name_ar, row.item_name].some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(term),
      )
    )
      continue;
    out.push({
      key: positionKey(row.item_id, row.warehouse_id),
      item_id: row.item_id,
      sku: row.sku ?? null,
      item_name_ar: row.item_name_ar ?? row.item_name ?? "—",
      warehouse_id: row.warehouse_id,
      warehouse_name: row.warehouse_name_ar ?? row.warehouse_name ?? null,
      quantity: toNumber(row.quantity),
      min_stock: row.min_stock == null ? null : toNumber(row.min_stock),
      unit_name: row.base_uom_name_ar ?? row.base_uom_name ?? null,
      costing_method: row.costing_method ?? null,
      category_id: categoryId,
      category_name: categoryId ? (categoryName.get(categoryId) ?? null) : null,
      is_sellable: product.is_sellable !== false,
      is_purchasable: product.is_purchasable !== false,
    });
  }
  return out;
}

export interface CostLayerRow {
  quantity: number;
  total_value: number;
  last_unit_cost: number;
}

/** طبقات التكلفة الفعلية لملكية الشركة، بمفتاح الصنف والمستودع. */
export async function loadCostLayers(
  supabase: any,
  filters: AnyFilters,
): Promise<Map<string, CostLayerRow>> {
  const rows = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "item_cost_layers",
    columns: ["id", "product_id", "warehouse_id", "quantity", "total_value", "last_unit_cost"],
    key: "id",
    apply: (query) => {
      query = query.eq("owner_type", "COMPANY").is("owner_id", null);
      query = oneOrMany(query, "warehouse_id", filters.warehouseIds, filters.warehouseId);
      return oneOrMany(query, "product_id", filters.productIds, filters.productId);
    },
    context: "Inventory health cost layers",
  });
  const map = new Map<string, CostLayerRow>();
  for (const row of rows) {
    const key = positionKey(row.product_id, row.warehouse_id);
    const prev = map.get(key);
    map.set(key, {
      quantity: (prev?.quantity ?? 0) + toNumber(row.quantity),
      total_value: (prev?.total_value ?? 0) + toNumber(row.total_value),
      last_unit_cost: Math.max(prev?.last_unit_cost ?? 0, toNumber(row.last_unit_cost)),
    });
  }
  return map;
}

export interface MovementStatsOptions {
  /** تاريخ الاحتساب YYYY-MM-DD (نهاية اليوم بتوقيت المنشأة). */
  asOf: string;
  /** نافذة الاستهلاك بالأيام. */
  consumptionDays: number;
  /** أطول عتبة ركود؛ الحركات الأقدم تُجلب فقط للأصناف التي لم تتحرك داخل النافذة. */
  lookbackDays: number;
  /** الأصناف المطلوبة فقط. */
  productIds: string[];
  filters: AnyFilters;
  /** اجلب الحركات الأقدم من النافذة للأرصدة التي لم تتحرك فيها (آخر حركة فعلية). */
  resolveOlder: boolean;
}

const MOVEMENT_COLUMNS = [
  "movement_id",
  "product_id",
  "warehouse_id",
  "quantity",
  "created_at",
  "movement_type",
  "source_type",
];

/** إحصاءات الحركة لكل صنف ومستودع حتى تاريخ الاحتساب. */
export async function loadMovementStats(
  supabase: any,
  options: MovementStatsOptions,
): Promise<Map<string, PositionMovementStats>> {
  const { asOf } = options;
  const { endIso } = resolveDateRangeBoundaries(null, asOf);
  const windows = {
    usageFromIso: dayStartIso(addDays(asOf, -(options.consumptionDays - 1))),
    sales30Iso: dayStartIso(addDays(asOf, -29)),
    sales90Iso: dayStartIso(addDays(asOf, -89)),
    sales180Iso: dayStartIso(addDays(asOf, -179)),
  };
  const lookback = Math.max(options.lookbackDays, options.consumptionDays, 180);
  const windowStartIso = dayStartIso(addDays(asOf, -lookback));
  const stats = new Map<string, PositionMovementStats>();
  if (!options.productIds.length) return stats;

  const wanted = new Set(options.productIds);
  const fetchFor = async (
    products: string[] | null,
    fromIso: string | null,
    toIso: string,
    strictBefore: boolean,
  ) =>
    fetchRowsKeyset<Record<string, any>>(supabase, {
      source: "stock_movement_report_rows",
      columns: MOVEMENT_COLUMNS,
      key: "movement_id",
      apply: (query) => {
        query = query.eq("owner_type", "COMPANY").is("owner_id", null);
        if (fromIso) query = query.gte("created_at", fromIso);
        query = strictBefore ? query.lt("created_at", toIso) : query.lte("created_at", toIso);
        query = oneOrMany(
          query,
          "warehouse_id",
          options.filters.warehouseIds,
          options.filters.warehouseId,
        );
        if (products) query = query.in("product_id", products);
        return query;
      },
      context: "Inventory health movements",
    });

  // النافذة الحديثة: لكل الأصناف المطلوبة. إن كانت قليلة نقيّد بها الاستعلام.
  const recent: Record<string, any>[] = [];
  if (wanted.size <= 200) {
    recent.push(...(await fetchFor([...wanted], windowStartIso, endIso, false)));
  } else {
    for (const row of await fetchFor(null, windowStartIso, endIso, false)) {
      if (wanted.has(row.product_id)) recent.push(row);
    }
  }
  summarizeHealthMovements(recent as any, windows, stats);

  if (options.resolveOlder) {
    // آخر حركة فعلية قبل النافذة، للأصناف التي ليس لها صرف مؤثر داخلها فقط.
    const unresolved = options.productIds.filter((id) => {
      for (const [key, value] of stats) {
        if (key.startsWith(`${id}:`) && value.lastUsageAt) return false;
      }
      return true;
    });
    for (let i = 0; i < unresolved.length; i += 100) {
      const chunk = unresolved.slice(i, i + 100);
      const older = await fetchFor(chunk, null, windowStartIso, true);
      // الحركات الأقدم لا تغيّر كميات النوافذ (كلها قبل بدايتها)، فقط تواريخ «آخر حركة».
      summarizeHealthMovements(older as any, windows, stats);
    }
  }
  return stats;
}

/** كميات فواتير الشراء المسودة (غير المرحّلة) بوحدة الأساس لكل صنف ومستودع. */
export async function loadOpenPurchaseQuantities(
  supabase: any,
  productIds: string[],
  filters: AnyFilters,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!productIds.length) return map;
  const invoices = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "purchase_invoices",
    columns: ["id", "warehouse_id"],
    key: "id",
    apply: (query) => {
      query = query.eq("status", "draft");
      const warehouses = warehouseIdsOf(filters);
      return warehouses ? query.in("warehouse_id", warehouses) : query;
    },
    context: "Inventory health open purchases",
  });
  const warehouseByInvoice = new Map(
    invoices.filter((inv) => inv.warehouse_id).map((inv) => [inv.id, inv.warehouse_id as string]),
  );
  if (!warehouseByInvoice.size) return map;
  const wanted = new Set(productIds);
  const items = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "purchase_invoice_items",
    columns: ["invoice_id", "product_id", "quantity", "base_quantity"],
    idColumn: "invoice_id",
    ids: warehouseByInvoice.keys(),
    context: "Inventory health open purchase items",
  });
  for (const item of items) {
    if (!wanted.has(item.product_id)) continue;
    const warehouse = warehouseByInvoice.get(item.invoice_id);
    if (!warehouse) continue;
    const qty = toNumber(item.base_quantity ?? item.quantity);
    const key = positionKey(item.product_id, warehouse);
    map.set(key, (map.get(key) ?? 0) + qty);
  }
  return map;
}

/** كميات التحويلات غير المكتملة (pending/in_transit) الواردة إلى كل مستودع. */
export async function loadIncomingTransferQuantities(
  supabase: any,
  productIds: string[],
  filters: AnyFilters,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!productIds.length) return map;
  const transfers = await fetchRowsKeyset<Record<string, any>>(supabase, {
    source: "stock_transfers",
    columns: ["id", "to_warehouse_id"],
    key: "id",
    apply: (query) => {
      query = query.in("status", ["pending", "in_transit"]);
      const warehouses = warehouseIdsOf(filters);
      return warehouses ? query.in("to_warehouse_id", warehouses) : query;
    },
    context: "Inventory health incoming transfers",
  });
  const toWarehouse = new Map(transfers.map((t) => [t.id, t.to_warehouse_id as string]));
  if (!toWarehouse.size) return map;
  const wanted = new Set(productIds);
  const items = await fetchRowsByIds<Record<string, any>>(supabase, {
    source: "stock_transfer_items",
    columns: ["transfer_id", "product_id", "quantity"],
    idColumn: "transfer_id",
    ids: toWarehouse.keys(),
    context: "Inventory health incoming transfer items",
  });
  for (const item of items) {
    if (!wanted.has(item.product_id)) continue;
    const key = positionKey(item.product_id, toWarehouse.get(item.transfer_id)!);
    map.set(key, (map.get(key) ?? 0) + toNumber(item.quantity));
  }
  return map;
}
