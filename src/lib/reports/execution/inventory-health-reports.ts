/**
 * حساب تقريري «الأصناف المنتهية والمنخفضة» و«الأصناف الراكدة» في الخادم من مصدر موحد.
 * الصفوف كاملة تعود إلى الدالة المستدعية لتُفرز وتُقسم صفحات أو تُصدَّر كلها.
 */
import { round2, round3 } from "../rules";
import {
  classifyMovement,
  computeReplenishment,
  DEFAULT_LOW_STOCK_STATUSES,
  IMMOBILIZED_CLASSES,
  normalizeThresholds,
  positionValues,
  RECOMMENDATION_LABELS_AR,
  resolveUnitCost,
  slowMovingRecommendations,
  stockHealthStatus,
  type MovementClass,
  type MovementThresholds,
  type PositionMovementStats,
} from "./calculations/inventory-health";
import { daysBetween } from "./calculations/party-ledger";
import {
  loadCostLayers,
  loadHealthPositions,
  loadIncomingTransferQuantities,
  loadMovementStats,
  loadOpenPurchaseQuantities,
} from "./inventory-health-data";
import { businessDateKey, todayBusinessDate } from "./party-reports";

type AnyFilters = Record<string, any>;
type Row = Record<string, any>;

export const DEFAULT_CONSUMPTION_DAYS = 90;

/** مصادر الصرف بالعربية، لعمود «مصدر أكبر صرف». */
export const USAGE_SOURCE_LABELS_AR: Record<string, string> = {
  sales_invoice: "فواتير البيع",
  production_material: "صرف مواد الإنتاج",
  production_material_issue: "صرف مواد الإنتاج",
  smart_manufacture: "التصنيع",
  production_order: "أوامر الإنتاج",
  milling_fuel: "ديزل الطحن",
  milling_packaging: "تغليف الطحن",
  milling_consumed: "استهلاك الطحن",
  stock_transfer: "تحويل صادر",
  stock_conversion: "تحويل وحدات/أصناف",
  purchase_return: "مرتجع مشتريات",
  custody_delivery: "تسليم أمانات",
  sale: "البيع",
  production_out: "صرف إنتاج",
  transfer_out: "تحويل صادر",
};

const dateOf = (iso: string | null) => (iso ? businessDateKey(iso) : null);

function idleDaysSince(iso: string | null, asOf: string): number | null {
  const date = dateOf(iso);
  return date ? Math.max(0, daysBetween(date, asOf)) : null;
}

function positiveInt(value: unknown, fallback: number | null, max = 3650): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

function statusSet(filters: AnyFilters): Set<string> {
  const list: string[] = filters.statuses?.length
    ? filters.statuses
    : filters.status
      ? [filters.status]
      : [];
  return new Set(list);
}

/* ------------------------------------------------------------------ */
/*  الأصناف المنتهية والمنخفضة                                           */
/* ------------------------------------------------------------------ */

export interface LowStockSettings {
  consumptionDays: number;
  leadTimeDays: number | null;
  safetyDays: number | null;
  coverDays: number | null;
  thresholds: MovementThresholds;
}

export function lowStockSettings(filters: AnyFilters): LowStockSettings {
  return {
    consumptionDays: positiveInt(filters.consumptionDays, DEFAULT_CONSUMPTION_DAYS, 730)!,
    leadTimeDays: positiveInt(filters.leadTimeDays, null, 365),
    safetyDays: positiveInt(filters.safetyDays, null, 365),
    coverDays: positiveInt(filters.coverDays, null, 730),
    thresholds: normalizeThresholds({
      fastDays: filters.fastDays,
      mediumDays: filters.mediumDays,
      slowDays: filters.slowDays,
      stagnantDays: filters.stagnantDays,
    }),
  };
}

export async function computeLowStockReport(supabase: any, filters: AnyFilters) {
  const settings = lowStockSettings(filters);
  const asOf = todayBusinessDate();
  const positions = await loadHealthPositions(supabase, filters);

  // المرحلة الأولى: الحالة فقط، لنقلل الجلب اللاحق إلى الأرصدة المرشحة.
  const wanted = statusSet(filters);
  const stockStatuses = [...wanted].filter((s) =>
    ["negative_balance", "out_of_stock", "low_stock", "available", "no_min_level"].includes(s),
  );
  const allowed = new Set(stockStatuses.length ? stockStatuses : DEFAULT_LOW_STOCK_STATUSES);
  const needsReorderOnly = wanted.has("needs_reorder");
  const openPurchaseOnly = wanted.has("has_open_purchase");
  // «يحتاج طلب» و«عليه شراء مفتوح» وحدهما يفحصان كل الحالات.
  const statusesExplicit = stockStatuses.length > 0;
  const candidates = positions
    .map((p) => ({ p, status: stockHealthStatus(p.quantity, p.min_stock) }))
    .filter(({ status }) =>
      statusesExplicit || !(needsReorderOnly || openPurchaseOnly) ? allowed.has(status) : true,
    );

  const productIds = [...new Set(candidates.map(({ p }) => p.item_id))];
  const [layers, openPurchases, incoming, stats] = await Promise.all([
    loadCostLayers(supabase, filters),
    loadOpenPurchaseQuantities(supabase, productIds, filters),
    loadIncomingTransferQuantities(supabase, productIds, filters),
    loadMovementStats(supabase, {
      asOf,
      consumptionDays: settings.consumptionDays,
      lookbackDays: settings.thresholds.stagnantDays,
      productIds,
      filters,
      resolveOlder: false,
    }),
  ]);

  const rows: Row[] = [];
  for (const { p, status } of candidates) {
    const st = stats.get(p.key);
    const openPurchaseQty = round3(openPurchases.get(p.key) ?? 0);
    const incomingQty = round3(incoming.get(p.key) ?? 0);
    const r = computeReplenishment(
      {
        onHand: p.quantity,
        minStock: p.min_stock,
        reserved: null,
        openPurchaseQty,
        incomingTransferQty: incomingQty,
        consumptionQty: st?.usageQty ?? 0,
      },
      settings,
    );
    if (needsReorderOnly && r.suggestedOrder <= 0) continue;
    if (openPurchaseOnly && openPurchaseQty <= 0) continue;

    const cost = resolveUnitCost(layers.get(p.key), p.quantity);
    const values = positionValues(p.quantity, cost.unitCost);
    // آخر صرف داخل نافذة أطول عتبة؛ غيابه يعني «لا صرف ضمن النافذة» لا «لم يتحرك أبداً».
    const idle = idleDaysSince(st?.lastUsageAt ?? null, asOf);
    const movementClass: MovementClass | "no_recent_usage" =
      idle == null ? "no_recent_usage" : classifyMovement(idle, settings.thresholds);
    const orderReviewRequired =
      r.suggestedOrder > 0 &&
      (movementClass === "no_recent_usage" ||
        IMMOBILIZED_CLASSES.includes(movementClass as MovementClass));

    rows.push({
      id: p.key,
      item_id: p.item_id,
      product_id: p.item_id,
      sku: p.sku,
      item_name_ar: p.item_name_ar,
      category_name: p.category_name,
      warehouse_id: p.warehouse_id,
      warehouse_name: p.warehouse_name,
      stock_status: status,
      quantity: round3(p.quantity),
      base_uom_name_ar: p.unit_name,
      min_stock: p.min_stock,
      available_quantity: r.available,
      open_purchase_qty: openPurchaseQty,
      incoming_transfer_qty: incomingQty,
      projected_quantity: r.projected,
      negative_quantity: r.negativeQuantity,
      shortage: r.shortage,
      avg_daily_usage: r.avgDailyUsage,
      coverage_days: r.coverageDays,
      reorder_point: r.reorderPoint,
      target_stock: r.targetStock,
      suggested_order_quantity: r.suggestedOrder,
      replenishment_basis: r.basis,
      movement_class: movementClass,
      order_review_required: orderReviewRequired ? "review" : null,
      last_usage_at: dateOf(st?.lastUsageAt ?? null),
      last_sale_at: dateOf(st?.lastSaleAt ?? null),
      top_usage_source: st?.topUsageSource
        ? (USAGE_SOURCE_LABELS_AR[st.topUsageSource] ?? st.topUsageSource)
        : null,
      unit_cost: cost.unitCost,
      cost_source: cost.source,
      cost_layer_mismatch: cost.layerMismatch ? "mismatch" : null,
      stock_value: values.stockValue,
      negative_exposure_value: values.negativeExposure,
      shortage_value: cost.unitCost == null ? null : round2(r.shortage * cost.unitCost),
      suggested_order_value:
        cost.unitCost == null ? null : round2(r.suggestedOrder * cost.unitCost),
    });
  }

  const count = (s: string) => rows.filter((row) => row.stock_status === s).length;
  const sum = (key: string) => round2(rows.reduce((acc, row) => acc + (Number(row[key]) || 0), 0));
  const metrics: Record<string, number | null> = {
    totalRowCount: rows.length,
    exceptionCount: rows.length,
    itemCount: new Set(rows.map((row) => row.item_id)).size,
    negativeCount: count("negative_balance"),
    outOfStockCount: count("out_of_stock"),
    lowStockCount: count("low_stock"),
    noMinLevelCount: count("no_min_level"),
    needsReorderCount: rows.filter((row) => row.suggested_order_quantity > 0).length,
    orderReviewCount: rows.filter((row) => row.order_review_required).length,
    noCostCount: rows.filter((row) => row.cost_source === "NO_COST").length,
    totalNegativeQuantity: round3(rows.reduce((a, row) => a + row.negative_quantity, 0)),
    stockValue: sum("stock_value"),
    shortageValue: sum("shortage_value"),
    suggestedOrderValue: sum("suggested_order_value"),
    negativeExposureValue: sum("negative_exposure_value"),
  };
  return {
    rows,
    metrics,
    meta: {
      asOf,
      settings: {
        consumptionDays: settings.consumptionDays,
        leadTimeDays: settings.leadTimeDays,
        safetyDays: settings.safetyDays,
        coverDays: settings.coverDays,
      },
      // النظام لا يدير حجوزات؛ المتاح = الرصيد. لا نعرض محجوزاً غير موجود.
      reservationsSupported: false,
      openPurchaseSource: "purchase_invoices.status = draft",
      incomingTransferSource: "stock_transfers.status in (pending, in_transit)",
      costBasis: "item_cost_layers",
    },
  };
}

/* ------------------------------------------------------------------ */
/*  الأصناف الراكدة                                                     */
/* ------------------------------------------------------------------ */

export interface SlowMovingSettings {
  consumptionDays: number;
  thresholds: MovementThresholds;
  minValue: number | null;
  maxValue: number | null;
}

export function slowMovingSettings(filters: AnyFilters): SlowMovingSettings {
  // «أيام بلا حركة» القديمة تبقى مدعومة: تصبح عتبة «بطيء» إن لم تُحدد العتبات.
  const legacy = positiveInt(filters.daysWithoutMovement, null);
  return {
    consumptionDays: positiveInt(filters.consumptionDays, DEFAULT_CONSUMPTION_DAYS, 730)!,
    thresholds: normalizeThresholds({
      fastDays: filters.fastDays,
      mediumDays: filters.mediumDays,
      slowDays: filters.slowDays ?? legacy ?? undefined,
      stagnantDays: filters.stagnantDays,
    }),
    minValue:
      Number.isFinite(Number(filters.minValue)) && filters.minValue != null
        ? Number(filters.minValue)
        : null,
    maxValue:
      Number.isFinite(Number(filters.maxValue)) && filters.maxValue != null
        ? Number(filters.maxValue)
        : null,
  };
}

/** التصنيفات المعروضة افتراضياً: ما تجاوز عتبة «متوسط» (بطيء فأسوأ) والأرصدة السالبة. */
export const DEFAULT_SLOW_MOVING_CLASSES = [
  "slow",
  "stagnant",
  "dead",
  "never_moved",
  "negative_balance",
];

export async function computeSlowMovingReport(supabase: any, filters: AnyFilters) {
  const settings = slowMovingSettings(filters);
  const asOf = filters.endDate ?? todayBusinessDate();
  const positions = (await loadHealthPositions(supabase, filters)).filter((p) => p.quantity !== 0);
  const productIds = [...new Set(positions.map((p) => p.item_id))];
  const [layers, stats] = await Promise.all([
    loadCostLayers(supabase, filters),
    loadMovementStats(supabase, {
      asOf,
      consumptionDays: settings.consumptionDays,
      lookbackDays: settings.thresholds.stagnantDays,
      productIds,
      filters,
      resolveOlder: true,
    }),
  ]);

  // الأصناف التي يتحرك صرفها خلال عتبة «سريع/متوسط» في مستودع ما.
  const activeIn = new Map<string, Set<string>>();
  for (const [key, st] of stats) {
    const idle = idleDaysSince(st.lastUsageAt, asOf);
    if (idle != null && idle <= settings.thresholds.mediumDays) {
      const [productId, warehouseId] = key.split(":");
      const set = activeIn.get(productId) ?? new Set<string>();
      set.add(warehouseId);
      activeIn.set(productId, set);
    }
  }

  const empty: PositionMovementStats = {
    lastMovementAt: null,
    lastUsageAt: null,
    lastSaleAt: null,
    lastPurchaseAt: null,
    lastReturnAt: null,
    usageQty: 0,
    sales30: 0,
    sales90: 0,
    sales180: 0,
    topUsageSource: null,
  };

  const all: Row[] = [];
  for (const p of positions) {
    const st = stats.get(p.key) ?? empty;
    const idle = idleDaysSince(st.lastUsageAt, asOf);
    const movementClass = classifyMovement(idle, settings.thresholds);
    const cost = resolveUnitCost(layers.get(p.key), p.quantity);
    const values = positionValues(p.quantity, cost.unitCost);
    const activeElsewhere = [...(activeIn.get(p.item_id) ?? [])].some((w) => w !== p.warehouse_id);
    const recommendations = slowMovingRecommendations({
      movementClass,
      quantity: p.quantity,
      stats: st,
      activeElsewhere,
      isSellable: p.is_sellable,
      costSource: cost.source,
    });
    const avgDaily =
      settings.consumptionDays > 0 ? round3(st.usageQty / settings.consumptionDays) : null;
    all.push({
      id: p.key,
      item_id: p.item_id,
      product_id: p.item_id,
      sku: p.sku,
      item_name_ar: p.item_name_ar,
      category_name: p.category_name,
      warehouse_id: p.warehouse_id,
      warehouse_name: p.warehouse_name,
      movement_class: movementClass,
      stock_status: p.quantity < 0 ? "negative_balance" : null,
      quantity: round3(p.quantity),
      base_uom_name_ar: p.unit_name,
      unit_cost: cost.unitCost,
      cost_source: cost.source,
      cost_layer_mismatch: cost.layerMismatch ? "mismatch" : null,
      stock_value: values.stockValue,
      negative_exposure_value: values.negativeExposure,
      last_usage_at: dateOf(st.lastUsageAt),
      last_sale_at: dateOf(st.lastSaleAt),
      last_purchase_at: dateOf(st.lastPurchaseAt),
      last_return_at: dateOf(st.lastReturnAt),
      idle_days: idle,
      days_since_last_sale: idleDaysSince(st.lastSaleAt, asOf),
      days_since_last_purchase: idleDaysSince(st.lastPurchaseAt, asOf),
      sales_30: st.sales30,
      sales_90: st.sales90,
      sales_180: st.sales180,
      usage_window_qty: st.usageQty,
      avg_daily_usage: avgDaily,
      coverage_days:
        avgDaily && avgDaily > 0 && p.quantity > 0 ? round2(p.quantity / avgDaily) : null,
      turnover_ratio: p.quantity > 0 ? round2(st.usageQty / p.quantity) : null,
      active_elsewhere: activeElsewhere ? "yes" : null,
      recommendation_codes: recommendations.join(","),
      recommendations:
        recommendations.map((code) => RECOMMENDATION_LABELS_AR[code]).join("، ") || null,
    });
  }

  // المؤشرات المالية على كامل النطاق قبل فلتر التصنيف.
  const positiveValue = (row: Row) => (row.quantity > 0 ? Number(row.stock_value) || 0 : 0);
  const totalStockValue = round2(all.reduce((a, row) => a + positiveValue(row), 0));
  const valueOf = (classes: string[]) =>
    round2(
      all
        .filter((row) => row.quantity > 0 && classes.includes(row.movement_class))
        .reduce((a, row) => a + positiveValue(row), 0),
    );
  const immobilizedValue = valueOf(IMMOBILIZED_CLASSES);

  const wanted = statusSet(filters);
  const classFilter = [...wanted].filter((s) => s !== "negative_balance" && s !== "no_cost");
  const rows = all.filter((row) => {
    const matchesClass = wanted.size
      ? (classFilter.length > 0 && row.quantity > 0 && classFilter.includes(row.movement_class)) ||
        (wanted.has("negative_balance") && row.quantity < 0) ||
        (wanted.has("no_cost") && row.cost_source === "NO_COST" && row.quantity > 0)
      : row.quantity < 0
        ? true
        : DEFAULT_SLOW_MOVING_CLASSES.includes(row.movement_class);
    if (!matchesClass) return false;
    const value = Number(row.stock_value) || 0;
    if (settings.minValue != null && value < settings.minValue) return false;
    if (settings.maxValue != null && value > settings.maxValue) return false;
    return true;
  });

  const immobileRows = all.filter(
    (row) => row.quantity > 0 && IMMOBILIZED_CLASSES.includes(row.movement_class),
  );
  const topItems = [...immobileRows]
    .sort((a, b) => (Number(b.stock_value) || 0) - (Number(a.stock_value) || 0))
    .slice(0, 5)
    .map((row) => ({
      label: `${row.item_name_ar}${row.warehouse_name ? ` — ${row.warehouse_name}` : ""}`,
      value: Number(row.stock_value) || 0,
    }));
  const byWarehouse = new Map<string, number>();
  for (const row of immobileRows) {
    const name = row.warehouse_name ?? "—";
    byWarehouse.set(name, (byWarehouse.get(name) ?? 0) + (Number(row.stock_value) || 0));
  }
  const topWarehouses = [...byWarehouse.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, value]) => ({ label, value: round2(value) }));

  const countClass = (cls: string) =>
    all.filter((row) => row.quantity > 0 && row.movement_class === cls).length;
  const metrics: Record<string, number | null> = {
    totalRowCount: rows.length,
    exceptionCount: rows.length,
    slowCount: countClass("slow"),
    stagnantCount: countClass("stagnant"),
    deadCount: countClass("dead"),
    neverMovedCount: countClass("never_moved"),
    negativeCount: all.filter((row) => row.quantity < 0).length,
    noCostCount: all.filter((row) => row.quantity > 0 && row.cost_source === "NO_COST").length,
    totalStockValue,
    immobilizedValue,
    slowValue: valueOf(["slow"]),
    deadValue: valueOf(["dead"]),
    neverMovedValue: valueOf(["never_moved"]),
    filteredStockValue: round2(rows.reduce((a, row) => a + positiveValue(row), 0)),
    immobilizedPct: totalStockValue > 0 ? round2((immobilizedValue / totalStockValue) * 100) : null,
  };
  return {
    rows,
    metrics,
    meta: {
      asOf,
      thresholds: settings.thresholds,
      consumptionDays: settings.consumptionDays,
      topItems,
      topWarehouses,
      costBasis: "item_cost_layers",
    },
  };
}
