/**
 * محرك حسابات صحة المخزون المشترك بين تقريري «الأصناف المنتهية والمنخفضة» و«الأصناف الراكدة».
 *
 * منطق صِرف بلا قاعدة بيانات: حالة الرصيد، والتكلفة من طبقة التكلفة الفعلية، واقتراح
 * الطلب، وإحصاءات الحركة وتصنيف الركود والتوصيات الإدارية. لا يعدّل أي بيانات.
 */
import { round2, round3 } from "../../rules";

const round4 = (value: number) => Math.round((value + Number.EPSILON) * 10000) / 10000;

/* ------------------------------------------------------------------ */
/*  حالة الرصيد                                                         */
/* ------------------------------------------------------------------ */

export type StockHealthStatus =
  "negative_balance" | "out_of_stock" | "low_stock" | "available" | "no_min_level";

/**
 * - رصيد سالب: أقل من صفر، أياً كان الحد الأدنى.
 * - بلا حد أدنى: الحد صفر أو غير محدد؛ لا يُعد حرجاً تلقائياً حتى لو كان الرصيد صفراً.
 * - نافد: صفر مع حد أدنى موجب.
 * - منخفض: موجب ولا يتجاوز الحد الأدنى.
 */
export function stockHealthStatus(
  quantity: number,
  minStock: number | null | undefined,
): StockHealthStatus {
  const qty = round3(quantity);
  if (qty < 0) return "negative_balance";
  const min = minStock == null ? 0 : Number(minStock);
  if (!(min > 0)) return "no_min_level";
  if (qty === 0) return "out_of_stock";
  if (qty <= min) return "low_stock";
  return "available";
}

/** الحالات التي يعرضها تقرير المنتهية افتراضياً حين لا يختار المستخدم حالة. */
export const DEFAULT_LOW_STOCK_STATUSES: StockHealthStatus[] = [
  "negative_balance",
  "out_of_stock",
  "low_stock",
];

/* ------------------------------------------------------------------ */
/*  التكلفة من محرك التكلفة                                              */
/* ------------------------------------------------------------------ */

export interface CostLayerInput {
  quantity: number | null;
  total_value: number | null;
  last_unit_cost?: number | null;
}

export type CostSource = "LAYER_AVERAGE" | "LAST_UNIT_COST" | "NO_COST";

export interface UnitCostResult {
  unitCost: number | null;
  source: CostSource;
  /** كمية الطبقة تختلف عن رصيد المخزون (فرق يحتاج مطابقة، لا يُصحح هنا). */
  layerMismatch: boolean;
}

/**
 * تكلفة الوحدة الفعلية للصنف في المستودع:
 * 1. متوسط الطبقة = قيمة الطبقة ÷ كميتها، حين تكون الكمية والقيمة بنفس الإشارة.
 * 2. وإلا آخر تكلفة وحدة سجلها المحرك للطبقة.
 * 3. وإلا «بلا تكلفة»: لا يُختلق سعر من الكتالوج.
 */
export function resolveUnitCost(
  layer: CostLayerInput | null | undefined,
  stockQuantity: number,
): UnitCostResult {
  if (!layer) return { unitCost: null, source: "NO_COST", layerMismatch: false };
  const qty = Number(layer.quantity ?? 0);
  const value = Number(layer.total_value ?? 0);
  const layerMismatch = Math.abs(round3(qty) - round3(stockQuantity)) > 0.0005;
  if (qty !== 0 && value !== 0 && Math.sign(qty) === Math.sign(value)) {
    return { unitCost: round4(value / qty), source: "LAYER_AVERAGE", layerMismatch };
  }
  const last = Number(layer.last_unit_cost ?? 0);
  if (last > 0) return { unitCost: round4(last), source: "LAST_UNIT_COST", layerMismatch };
  return { unitCost: null, source: "NO_COST", layerMismatch };
}

/** قيمة الرصيد الموجب فقط؛ الرصيد السالب لا يُعرض كقيمة سالبة بل كقيمة عجز منفصلة. */
export function positionValues(quantity: number, unitCost: number | null) {
  const qty = round3(quantity);
  if (unitCost == null) return { stockValue: null, negativeExposure: null };
  return {
    stockValue: qty > 0 ? round2(qty * unitCost) : 0,
    negativeExposure: qty < 0 ? round2(-qty * unitCost) : 0,
  };
}

/* ------------------------------------------------------------------ */
/*  اقتراح الطلب                                                        */
/* ------------------------------------------------------------------ */

export interface ReplenishmentSettings {
  /** نافذة حساب متوسط الاستهلاك اليومي (أيام). */
  consumptionDays: number;
  /** مدة التوريد بالأيام؛ غير محددة = لا تدخل في الحساب. */
  leadTimeDays?: number | null;
  /** أيام مخزون الأمان؛ غير محددة = لا مخزون أمان. */
  safetyDays?: number | null;
  /** أيام التغطية المطلوبة بعد الاستلام؛ غير محددة = الطلب يعيد الرصيد إلى نقطة الطلب فقط. */
  coverDays?: number | null;
}

export type ReplenishmentBasis =
  | "min_level" // الحد الأدنى فقط
  | "consumption" // الحد الأدنى مع الاستهلاك ومدة التوريد/الأمان/التغطية
  | "no_min_level" // لا يوجد حد أدنى ولا إعدادات استهلاك
  | "not_needed"; // المتوقع يغطي نقطة الطلب

export interface ReplenishmentInput {
  onHand: number;
  minStock: number | null;
  reserved?: number | null;
  openPurchaseQty?: number | null;
  incomingTransferQty?: number | null;
  /** كمية الاستهلاك المؤثر خلال نافذة الاستهلاك. */
  consumptionQty?: number | null;
}

export interface ReplenishmentResult {
  available: number;
  projected: number;
  negativeQuantity: number;
  shortage: number;
  avgDailyUsage: number | null;
  safetyStock: number | null;
  reorderPoint: number | null;
  targetStock: number | null;
  suggestedOrder: number;
  coverageDays: number | null;
  basis: ReplenishmentBasis;
}

/**
 * - المتاح = الرصيد − المحجوز (المحجوز صفر لأن النظام لا يدير حجوزات).
 * - المتوقع = المتاح + الشراء المفتوح + التحويل الوارد.
 * - العجز السالب = max(0, −الرصيد) يظهر منفصلاً.
 * - النقص = max(0, الحد الأدنى − الرصيد) ويشمل العجز السالب.
 * - نقطة الطلب = max(الحد الأدنى، الاستهلاك اليومي × مدة التوريد + مخزون الأمان).
 * - المستهدف = نقطة الطلب + الاستهلاك اليومي × أيام التغطية.
 * - المقترح = max(0, المستهدف − المتوقع) حين يكون المتوقع ≤ نقطة الطلب، وإلا صفر.
 *   فالرصيد السالب ‎-49,000 بحد 10 يقترح 49,010، لا 10.
 */
export function computeReplenishment(
  input: ReplenishmentInput,
  settings: ReplenishmentSettings,
): ReplenishmentResult {
  const onHand = round3(input.onHand);
  const min = input.minStock != null && input.minStock > 0 ? round3(input.minStock) : 0;
  const available = round3(onHand - Math.max(0, input.reserved ?? 0));
  const projected = round3(
    available +
      Math.max(0, input.openPurchaseQty ?? 0) +
      Math.max(0, input.incomingTransferQty ?? 0),
  );
  const negativeQuantity = round3(Math.max(0, -onHand));
  const shortage = min > 0 ? round3(Math.max(0, min - onHand)) : negativeQuantity;

  const days = settings.consumptionDays > 0 ? settings.consumptionDays : 0;
  const consumption = Math.max(0, input.consumptionQty ?? 0);
  const avgDailyUsage = days > 0 ? round4(consumption / days) : null;
  const usesConsumption =
    avgDailyUsage != null &&
    avgDailyUsage > 0 &&
    [settings.leadTimeDays, settings.safetyDays, settings.coverDays].some(
      (value) => value != null && value > 0,
    );

  const safetyStock = usesConsumption ? round3(avgDailyUsage! * (settings.safetyDays ?? 0)) : null;
  const leadDemand = usesConsumption ? avgDailyUsage! * (settings.leadTimeDays ?? 0) : 0;
  const reorderPoint =
    min > 0 || usesConsumption ? round3(Math.max(min, leadDemand + (safetyStock ?? 0))) : null;
  const targetStock =
    reorderPoint == null
      ? null
      : round3(reorderPoint + (usesConsumption ? avgDailyUsage! * (settings.coverDays ?? 0) : 0));

  let suggestedOrder = 0;
  let basis: ReplenishmentBasis;
  if (reorderPoint == null || targetStock == null) {
    // بلا حد أدنى ولا استهلاك: نقترح سد العجز السالب فقط حتى يعود الرصيد إلى الصفر.
    suggestedOrder = round3(Math.max(0, -projected));
    basis = "no_min_level";
  } else if (projected <= reorderPoint) {
    suggestedOrder = round3(Math.max(0, targetStock - projected));
    basis = usesConsumption ? "consumption" : "min_level";
  } else {
    basis = "not_needed";
  }

  const coverageDays =
    avgDailyUsage != null && avgDailyUsage > 0
      ? round2(Math.max(0, available) / avgDailyUsage)
      : null;

  return {
    available,
    projected,
    negativeQuantity,
    shortage,
    avgDailyUsage,
    safetyStock,
    reorderPoint,
    targetStock,
    suggestedOrder,
    coverageDays,
    basis,
  };
}

/* ------------------------------------------------------------------ */
/*  الحركة المؤثرة وإحصاءاتها                                            */
/* ------------------------------------------------------------------ */

export interface HealthMovementInput {
  product_id: string;
  warehouse_id: string;
  quantity: number | string;
  created_at: string;
  movement_type?: string | null;
  source_type?: string | null;
}

/** مصادر الصرف التي تعبر عن طلب أو استهلاك فعلي للصنف. */
const USAGE_SOURCES = new Set([
  "sales_invoice",
  "production_material",
  "production_material_issue",
  "smart_manufacture",
  "production_order",
  "milling_fuel",
  "milling_packaging",
  "milling_consumed",
  "stock_transfer",
  "stock_conversion",
  "purchase_return",
  "custody_delivery",
]);

/** مصادر لا تعبر عن حركة الصنف: تسويات وجرد وافتتاحي وعكوس تعديل المستندات. */
const NON_AFFECTING_SOURCES = new Set([
  "stock_adjustment",
  "batch_adjustment",
  "batch_deletion",
  "opening_balance",
  "opening_balance_reversal",
  "opening_balance_adjustment",
  "opening_balance_adjustment_reversal",
]);

const USAGE_TYPES = new Set(["sale", "production_out", "transfer_out", "purchase_return"]);

export type MovementRole =
  "usage" | "sale" | "usage_reversal" | "sale_reversal" | "purchase" | "sale_return" | "other";

/** عكوس تعديل المستندات التي تعيد كمية صرف سابق؛ تُطرح من الكميات ولا تُعد حركة جديدة. */
const SALE_REVERSAL_SOURCES = new Set(["sales_invoice_edit_reversal"]);
const USAGE_REVERSAL_SOURCES = new Set([
  "production_reversal",
  "production_order_edit_reversal",
  "milling_fuel_reversal",
  "milling_packaging_reversal",
]);

/**
 * دور الحركة:
 * - usage: صرف مؤثر (بيع، استهلاك إنتاج، صرف تشغيل، تحويل صادر، مرتجع مشتريات). البيع
 *   يُحسب أيضاً «usage».
 * - purchase: استلام مشتريات.
 * - sale_return: مرتجع مبيعات.
 * - sale_reversal / usage_reversal: عكس تعديل مستند صرف؛ يطرح من كميات النافذة فقط.
 * - other: تسويات الجرد والأرصدة الافتتاحية والوارد غير الشرائي.
 */
export function movementRole(
  m: Pick<HealthMovementInput, "quantity" | "movement_type" | "source_type">,
): MovementRole {
  const qty = Number(m.quantity);
  const source = m.source_type ?? "";
  const type = m.movement_type ?? "";
  if (qty > 0 && SALE_REVERSAL_SOURCES.has(source)) return "sale_reversal";
  if (qty > 0 && USAGE_REVERSAL_SOURCES.has(source)) return "usage_reversal";
  if (NON_AFFECTING_SOURCES.has(source) || source.endsWith("_reversal")) return "other";
  if (qty > 0) {
    if (source === "purchase_invoice" || source === "direct_stock_in" || type === "purchase")
      return "purchase";
    if (source === "sales_return" || type === "sale_return") return "sale_return";
    return "other";
  }
  if (qty < 0) {
    if (source === "sales_invoice" || (!source && type === "sale")) return "sale";
    if (USAGE_SOURCES.has(source) || (!source && USAGE_TYPES.has(type))) return "usage";
  }
  return "other";
}

export interface PositionMovementStats {
  lastMovementAt: string | null;
  lastUsageAt: string | null;
  lastSaleAt: string | null;
  lastPurchaseAt: string | null;
  lastReturnAt: string | null;
  /** كمية الصرف المؤثر خلال نافذة الاستهلاك (موجبة). */
  usageQty: number;
  sales30: number;
  sales90: number;
  sales180: number;
  /** المصدر الأكبر كمية للصرف المؤثر خلال النافذة. */
  topUsageSource: string | null;
}

export const positionKey = (productId: string, warehouseId: string) =>
  `${productId}:${warehouseId}`;

const emptyStats = (): PositionMovementStats => ({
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
});

const later = (a: string | null, b: string) => (!a || b > a ? b : a);

/**
 * يلخص الحركات لكل صنف ومستودع حتى تاريخ الاحتساب.
 * `usageFromIso`: بداية نافذة الاستهلاك؛ `salesFrom`: بدايات نوافذ 30/90/180 يوماً.
 */
export function summarizeHealthMovements(
  movements: HealthMovementInput[],
  windows: { usageFromIso: string; sales30Iso: string; sales90Iso: string; sales180Iso: string },
  into: Map<string, PositionMovementStats> = new Map(),
): Map<string, PositionMovementStats> {
  const sourceTotals = new Map<string, Map<string, number>>();
  for (const m of movements) {
    const key = positionKey(m.product_id, m.warehouse_id);
    const stats = into.get(key) ?? emptyStats();
    into.set(key, stats);
    const role = movementRole(m);
    const at = m.created_at;
    const qty = Math.abs(Number(m.quantity) || 0);
    if (role === "sale_reversal" || role === "usage_reversal") {
      // تُطرح العكوسات بلا قص هنا: ترتيب الصفوف (بالمعرّف) قد يسبق فيه العكس البيعَ الأصلي،
      // فالقص إلى صفر يكون بعد جمع كل الصفوف حتى لا تعتمد النتيجة على الترتيب.
      if (at >= windows.usageFromIso) stats.usageQty -= qty;
      if (role === "sale_reversal") {
        if (at >= windows.sales180Iso) stats.sales180 -= qty;
        if (at >= windows.sales90Iso) stats.sales90 -= qty;
        if (at >= windows.sales30Iso) stats.sales30 -= qty;
      }
      continue;
    }
    if (role !== "other") stats.lastMovementAt = later(stats.lastMovementAt, at);
    if (role === "usage" || role === "sale") {
      stats.lastUsageAt = later(stats.lastUsageAt, at);
      if (at >= windows.usageFromIso) {
        stats.usageQty += qty;
        const source = m.source_type || m.movement_type || "other";
        const totals = sourceTotals.get(key) ?? new Map<string, number>();
        totals.set(source, (totals.get(source) ?? 0) + qty);
        sourceTotals.set(key, totals);
      }
    }
    if (role === "sale") {
      stats.lastSaleAt = later(stats.lastSaleAt, at);
      if (at >= windows.sales180Iso) stats.sales180 += qty;
      if (at >= windows.sales90Iso) stats.sales90 += qty;
      if (at >= windows.sales30Iso) stats.sales30 += qty;
    }
    if (role === "purchase") stats.lastPurchaseAt = later(stats.lastPurchaseAt, at);
    if (role === "sale_return") stats.lastReturnAt = later(stats.lastReturnAt, at);
  }
  for (const stats of into.values()) {
    stats.usageQty = round3(Math.max(0, stats.usageQty));
    stats.sales30 = round3(Math.max(0, stats.sales30));
    stats.sales90 = round3(Math.max(0, stats.sales90));
    stats.sales180 = round3(Math.max(0, stats.sales180));
  }
  for (const [key, totals] of sourceTotals) {
    let top: string | null = null;
    let topQty = -1;
    for (const [source, qty] of totals) {
      if (qty > topQty) {
        top = source;
        topQty = qty;
      }
    }
    const stats = into.get(key);
    if (stats) stats.topUsageSource = top;
  }
  return into;
}

/* ------------------------------------------------------------------ */
/*  تصنيف الركود                                                         */
/* ------------------------------------------------------------------ */

export type MovementClass = "fast" | "medium" | "slow" | "stagnant" | "dead" | "never_moved";

export interface MovementThresholds {
  /** حتى هذا العدد من الأيام منذ آخر حركة مؤثرة: سريع. */
  fastDays: number;
  mediumDays: number;
  slowDays: number;
  /** أكثر من slowDays وحتى stagnantDays: راكد؛ وما بعده: ميت. */
  stagnantDays: number;
}

export const DEFAULT_MOVEMENT_THRESHOLDS: MovementThresholds = {
  fastDays: 30,
  mediumDays: 60,
  slowDays: 90,
  stagnantDays: 180,
};

/** يرتب العتبات تصاعدياً ويمنع تداخلها. */
export function normalizeThresholds(input: Partial<MovementThresholds> = {}): MovementThresholds {
  const pick = (value: number | undefined, fallback: number) =>
    value != null && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
  const fast = pick(input.fastDays, DEFAULT_MOVEMENT_THRESHOLDS.fastDays);
  const medium = Math.max(fast + 1, pick(input.mediumDays, DEFAULT_MOVEMENT_THRESHOLDS.mediumDays));
  const slow = Math.max(medium + 1, pick(input.slowDays, DEFAULT_MOVEMENT_THRESHOLDS.slowDays));
  const stagnant = Math.max(
    slow + 1,
    pick(input.stagnantDays, DEFAULT_MOVEMENT_THRESHOLDS.stagnantDays),
  );
  return { fastDays: fast, mediumDays: medium, slowDays: slow, stagnantDays: stagnant };
}

export function classifyMovement(
  idleDays: number | null,
  thresholds: MovementThresholds,
): MovementClass {
  if (idleDays == null) return "never_moved";
  if (idleDays <= thresholds.fastDays) return "fast";
  if (idleDays <= thresholds.mediumDays) return "medium";
  if (idleDays <= thresholds.slowDays) return "slow";
  if (idleDays <= thresholds.stagnantDays) return "stagnant";
  return "dead";
}

/** الأصناف التي تعد مخزوناً مجمّداً في المؤشرات المالية. */
export const IMMOBILIZED_CLASSES: MovementClass[] = ["stagnant", "dead", "never_moved"];

/* ------------------------------------------------------------------ */
/*  التوصيات الإدارية                                                    */
/* ------------------------------------------------------------------ */

export type SlowMovingRecommendation =
  | "stop_reorder"
  | "review_purchasing"
  | "transfer_to_active_warehouse"
  | "promote"
  | "review_pricing"
  | "review_impairment"
  | "review_negative_balance"
  | "add_cost";

export const RECOMMENDATION_LABELS_AR: Record<SlowMovingRecommendation, string> = {
  stop_reorder: "إيقاف إعادة الطلب",
  review_purchasing: "مراجعة سياسة الشراء",
  transfer_to_active_warehouse: "نقل إلى مستودع يتحرك فيه",
  promote: "عرض ترويجي",
  review_pricing: "مراجعة التسعير",
  review_impairment: "مراجعة انخفاض القيمة",
  review_negative_balance: "مراجعة الرصيد السالب",
  add_cost: "استكمال التكلفة",
};

export interface RecommendationInput {
  movementClass: MovementClass;
  quantity: number;
  stats: PositionMovementStats;
  /** يتحرك الصنف نفسه في مستودع آخر ضمن النطاق. */
  activeElsewhere: boolean;
  isSellable: boolean;
  costSource: CostSource;
}

/** توصيات للمراجعة فقط؛ لا تغيّر سعراً ولا تكلفة ولا رصيداً. */
export function slowMovingRecommendations(input: RecommendationInput): SlowMovingRecommendation[] {
  const out: SlowMovingRecommendation[] = [];
  if (input.quantity < 0) out.push("review_negative_balance");
  if (input.costSource === "NO_COST" && input.quantity !== 0) out.push("add_cost");
  if (input.quantity <= 0) return out;
  const cls = input.movementClass;
  const immobile = IMMOBILIZED_CLASSES.includes(cls);
  const { lastPurchaseAt, lastUsageAt, sales180, sales90 } = input.stats;
  if (immobile) out.push("stop_reorder");
  if (
    (immobile || cls === "slow") &&
    lastPurchaseAt &&
    (!lastUsageAt || lastPurchaseAt > lastUsageAt)
  )
    out.push("review_purchasing");
  if ((immobile || cls === "slow") && input.activeElsewhere)
    out.push("transfer_to_active_warehouse");
  if ((cls === "slow" || cls === "stagnant") && sales180 > 0) out.push("promote");
  if (immobile && input.isSellable && sales90 === 0) out.push("review_pricing");
  if (cls === "dead" || cls === "never_moved") out.push("review_impairment");
  return out;
}
