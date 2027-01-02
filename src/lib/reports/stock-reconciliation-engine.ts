/**
 * Vortex ERP — محرك حسابات تقرير التسويات والجرد المخزني (Stock Reconciliation Engine)
 *
 * تصميم صِرف (Pure & Deterministic) بدون اعتماد على المتصفح أو قاعدة البيانات أو Backend:
 *  - يستخدم حسابات عشرية ثابتة بدقة 9 منازل عبر BigInt (Fixed9) لتفادي فقدان الدقة
 *    وانجراف الأعداد العشرية في JavaScript عند جمع آلاف المستندات وتكاليف الوحدة
 *    (numeric(24,9)) وقيم التسويات (numeric(28,9)).
 *  - لا يخترع أرصدة أو تكاليف أو حالات غير موجودة:
 *      • المستندات القديمة (counted_qty IS NULL) تُعلَّم صراحة بـ legacy_no_snapshot.
 *      • لا يُستخدم products.cost_price مطلقاً لتقييم فروقات تاريخية.
 *      • لا تُتوقع قيود يومية لبنود قيمتها صفرية (وفق سياسة StockService).
 *      • تُحسب فروق التقريب بين دقة المخزون (9 منازل) ودقة العملة في القيد (منزلتان)
 *        وتُعرض بشفافية للمدقق.
 *  - يمنع دمج كميات منتجات ذات وحدات قياس مختلفة دون تنبيه صريح (hasMixedUnits).
 */

export const RECON_SCALE_DIGITS = 9;
const RECON_SCALE = 10n ** BigInt(RECON_SCALE_DIGITS);

export type Fixed9 = bigint;

function divRoundHalfAway(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new RangeError("Division by zero");
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  if ((n % d) * 2n >= d) q += 1n;
  return negative ? -q : q;
}

/** يحوّل نص numeric أو رقم أو null إلى Fixed9 (بدقة 9 منازل عشرية). */
export function rfx(value: string | number | bigint | null | undefined): Fixed9 {
  if (value === null || value === undefined || value === "") return 0n;
  if (typeof value === "bigint") return value * RECON_SCALE;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0n;
    return parseDecimal(String(value));
  }
  return parseDecimal(value);
}

function parseDecimal(raw: string): Fixed9 {
  const s = raw.trim();
  if (!s) return 0n;
  const m = /^([+-])?(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return 0n;
  const negative = m[1] === "-";
  let digits = (m[2] || "0") + (m[3] ?? "");
  let pointPos = (m[2] || "0").length + Number(m[4] ?? 0);
  if (pointPos < 0) {
    digits = "0".repeat(-pointPos) + digits;
    pointPos = 0;
  }
  if (pointPos > digits.length) {
    digits += "0".repeat(pointPos - digits.length);
  }
  const intPart = digits.slice(0, pointPos) || "0";
  const fracAll = digits.slice(pointPos);
  const frac = fracAll.slice(0, RECON_SCALE_DIGITS).padEnd(RECON_SCALE_DIGITS, "0");
  let units = BigInt(intPart) * RECON_SCALE + BigInt(frac);
  if (fracAll.length > RECON_SCALE_DIGITS && fracAll.charCodeAt(RECON_SCALE_DIGITS) >= 53) {
    units += 1n;
  }
  return negative ? -units : units;
}

export function rfxAbs(a: Fixed9): Fixed9 {
  return a < 0n ? -a : a;
}

export function rfxMul(a: Fixed9, b: Fixed9): Fixed9 {
  return divRoundHalfAway(a * b, RECON_SCALE);
}

export function rfxDiv(a: Fixed9, b: Fixed9): Fixed9 {
  return divRoundHalfAway(a * RECON_SCALE, b);
}

export function rfxRound(a: Fixed9, decimals: number): Fixed9 {
  if (decimals >= RECON_SCALE_DIGITS) return a;
  const factor = 10n ** BigInt(RECON_SCALE_DIGITS - decimals);
  return divRoundHalfAway(a, factor) * factor;
}

export function rfxToString(a: Fixed9): string {
  const negative = a < 0n;
  const abs = negative ? -a : a;
  const intPart = abs / RECON_SCALE;
  const frac = (abs % RECON_SCALE).toString().padStart(RECON_SCALE_DIGITS, "0").replace(/0+$/, "");
  const body = frac ? `${intPart}.${frac}` : intPart.toString();
  return negative && abs !== 0n ? `-${body}` : body;
}

export function rfxToNumber(a: Fixed9): number {
  return Number(rfxToString(a));
}

// ── الأنواع الخام من قاعدة البيانات ──────────────────────────────────────────

export type VarianceKind = "shortage" | "surplus" | "matched";
export type ReconciliationDocStatus = "POSTED" | "REVERSED";
export type ReconciliationHealthFlag =
  | "MISSING_MOVEMENT"
  | "DUPLICATE_MOVEMENT"
  | "MISSING_JOURNAL"
  | "DUPLICATE_JOURNAL"
  | "UNBALANCED_JOURNAL"
  | "VALUE_MISMATCH"
  | "LEGACY_NO_SNAPSHOT";

export interface RawStockAdjustment {
  id: string;
  document_number: string;
  warehouse_id: string;
  warehouse_name?: string | null;
  effective_date: string;
  reason: string;
  note?: string | null;
  total_value: string | number;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  idempotency_key?: string | null;
}

export interface RawStockAdjustmentItem {
  id: string;
  adjustment_id: string;
  product_id: string;
  sku?: string | null;
  barcode?: string | null;
  product_name?: string | null;
  category_id?: string | null;
  category_name?: string | null;
  base_uom_id?: string | null;
  base_uom_name?: string | null;
  item_class?: string | null;
  quantity: string | number;
  counted_qty?: string | number | null;
  system_qty?: string | number | null;
  unit_cost: string | number;
  total_cost: string | number;
  valuation_source?: string | null;
  note?: string | null;
}

export interface RawAdjustmentMovement {
  id: string;
  source_id: string;
  product_id: string;
  warehouse_id: string;
  movement_type: string;
  movement_kind?: string | null;
  quantity: string | number;
  unit_cost?: string | number | null;
  total_cost?: string | number | null;
  uom_id?: string | null;
  uom_name?: string | null;
  entered_quantity?: string | number | null;
  uom_conversion_factor?: string | number | null;
  created_at: string;
  created_by?: string | null;
}

export interface RawAdjustmentCostTx {
  id: string;
  source_id: string;
  product_id: string;
  warehouse_id: string;
  direction: string;
  quantity: string | number;
  unit_cost: string | number;
  value: string | number;
  method: string;
  quantity_before: string | number;
  value_before: string | number;
  quantity_after: string | number;
  value_after: string | number;
  created_at: string;
}

export interface RawAdjustmentJournalLine {
  id: string;
  entry_id: string;
  account_id: string;
  account_code: string;
  account_name_ar: string;
  debit: string | number;
  credit: string | number;
  memo?: string | null;
  currency_code?: string | null;
  exchange_rate?: string | number | null;
  original_debit?: string | number | null;
  original_credit?: string | number | null;
}

export interface RawAdjustmentJournalEntry {
  id: string;
  source_id: string;
  entry_number: string;
  entry_date: string;
  memo: string;
  status: string;
  total_debit: string | number;
  total_credit: string | number;
  currency_code?: string | null;
  exchange_rate?: string | number | null;
  base_currency_code?: string | null;
  reverses_id?: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  posted_by?: string | null;
  posted_by_name?: string | null;
  posted_at?: string | null;
  lines?: RawAdjustmentJournalLine[];
}

export interface ConcurrentMovementRow {
  id: string;
  product_id: string;
  warehouse_id: string;
  movement_type: string;
  source_type?: string | null;
  source_id?: string | null;
  quantity: string | number;
  created_at: string;
  note?: string | null;
  relation: "before" | "after";
  minutes_offset: number;
}

// ── الصفوف المعالجة والملخصات ────────────────────────────────────────────────

export interface ReconciliationLineRow {
  id: string;
  adjustment_id: string;
  document_number: string;
  effective_date: string;
  created_at: string;
  warehouse_id: string;
  warehouse_name: string;
  created_by: string | null;
  created_by_name: string;
  doc_status: ReconciliationDocStatus;
  reason: string;
  reason_category: string;
  product_id: string;
  sku: string;
  barcode: string;
  product_name: string;
  category_id: string | null;
  category_name: string;
  item_class: string | null;
  base_uom_id: string | null;
  base_uom_name: string;
  count_uom_name: string | null;
  entered_quantity: number | null;
  uom_conversion_factor: number | null;
  system_qty: number | null;
  counted_qty: number | null;
  qty_variance: number;
  qty_variance_text: string;
  qty_abs: number;
  post_balance: number | null;
  variance_type: VarianceKind;
  unit_cost: number;
  unit_cost_text: string;
  value_variance: number;
  value_variance_text: string;
  value_signed: number;
  valuation_source: string;
  valuation_method: string;
  note: string | null;
  legacy_no_snapshot: boolean;
  movement_id: string | null;
  cost_tx_id: string | null;
  cost_qty_before: number | null;
  cost_val_before: number | null;
  cost_qty_after: number | null;
  cost_val_after: number | null;
  currency_code: string;
  exchange_rate: number;
  health_flags: ReconciliationHealthFlag[];
}

export interface ReconciliationDocumentRow {
  id: string;
  document_number: string;
  effective_date: string;
  created_at: string;
  warehouse_id: string;
  warehouse_name: string;
  branch_name: string;
  reason: string;
  reason_category: string;
  note: string | null;
  created_by: string | null;
  created_by_name: string;
  status: ReconciliationDocStatus;
  has_idempotency_key: boolean;
  item_count: number;
  matched_count: number;
  shortage_count: number;
  surplus_count: number;
  legacy_line_count: number;
  distinct_uom_count: number;
  total_shortage_qty: number;
  total_surplus_qty: number;
  net_qty_variance: number;
  total_shortage_value: number;
  total_surplus_value: number;
  net_value_variance: number;
  gross_value: number;
  currency_code: string;
  exchange_rate: number;
  costing_method: string;
  primary_entry_id: string | null;
  primary_entry_number: string | null;
  primary_entry_status: string | null;
  linked_movement_count: number;
  duplicate_movement_count: number;
  linked_cost_tx_count: number;
  linked_journal_count: number;
  duplicate_journal_count: number;
  journal_total_debit: number;
  journal_total_credit: number;
  accounting_balanced: boolean;
  stock_vs_cost_diff: number;
  stock_vs_journal_diff: number;
  health: "healthy" | "attention";
  health_flags: ReconciliationHealthFlag[];
}

export interface ReconciliationProductBreakdown {
  product_id: string;
  sku: string;
  product_name: string;
  warehouse_id: string;
  warehouse_name: string;
  base_uom_name: string;
  quantity: number;
  avg_unit_cost: number;
  total_value: number;
  occurrences: number;
  reasons: string[];
}

export interface ReconciliationWarehouseBreakdown {
  warehouse_id: string;
  warehouse_name: string;
  document_count: number;
  item_count: number;
  shortage_qty: number;
  surplus_qty: number;
  shortage_value: number;
  surplus_value: number;
  net_value: number;
  has_mixed_units: boolean;
}

export interface ReconciliationReasonBreakdown {
  reason: string;
  reason_category: string;
  occurrences: number;
  document_count: number;
  product_count: number;
  shortage_qty: number;
  surplus_qty: number;
  net_qty: number;
  shortage_value: number;
  surplus_value: number;
  net_value: number;
  has_mixed_units: boolean;
}

export interface ReconciliationPerformanceSummary {
  total_documents: number;
  posted_documents: number;
  reversed_documents: number;
  attention_documents: number;
  legacy_documents: number;
  idempotency_protected_count: number;
  avg_items_per_document: number;
  total_shortage_lines: number;
  total_surplus_lines: number;
  /** غير متاح لعدم وجود جدول جلسات جرد بأوقات بدء/انتهاء/إعادة مراجعة مستقلة. */
  avg_count_duration_minutes: number | null;
  delayed_documents: number | null;
  returned_for_review_documents: number | null;
}

export interface ReconciliationAccountingSummary {
  entry_count: number;
  posted_count: number;
  reversed_count: number;
  draft_count: number;
  unbalanced_count: number;
  duplicate_count: number;
  missing_journal_docs: number;
  total_debit: number;
  total_credit: number;
  net_balance_diff: number;
  total_stock_vs_journal_diff: number;
  shortage_account_5921_debit: number;
  surplus_account_5911_credit: number;
  inventory_accounts_net: number;
  account_totals: Array<{
    account_code: string;
    account_name_ar: string;
    debit: number;
    credit: number;
    net: number;
  }>;
  entries: Array<{
    id: string;
    adjustment_id: string;
    document_number: string;
    entry_number: string;
    entry_date: string;
    memo: string;
    status: string;
    total_debit: number;
    total_credit: number;
    is_balanced: boolean;
    currency_code: string;
    exchange_rate: number;
    reverses_id: string | null;
    posted_at: string | null;
    posted_by_name: string | null;
    lines: Array<{
      id: string;
      account_code: string;
      account_name_ar: string;
      debit: number;
      credit: number;
      memo: string | null;
    }>;
  }>;
}

export interface ReconciliationMetrics {
  totalDocuments: number;
  completedDocuments: number;
  postedDocuments: number;
  inReviewDocuments: number | null;
  approvedDocuments: number | null;
  reversedDocuments: number;
  attentionDocuments: number;
  legacyDocuments: number;
  totalItems: number;
  shortageItems: number;
  surplusItems: number;
  matchedItems: number;
  totalShortageQty: number;
  totalSurplusQty: number;
  netQtyVariance: number;
  hasMixedUnits: boolean;
  distinctUomCount: number;
  totalShortageValue: number;
  totalSurplusValue: number;
  netValueVariance: number;
  totalJournalDebit: number;
  totalJournalCredit: number;
  totalStockVsJournalDiff: number;
  unbalancedJournals: number;
  missingJournals: number;
  duplicateMovements: number;
}

export interface ReconciliationFilterInput {
  startDate?: string;
  endDate?: string;
  warehouseId?: string;
  productId?: string;
  categoryId?: string;
  createdBy?: string;
  reason?: string;
  varianceType?: "all" | "shortage" | "surplus" | "matched";
  healthFilter?: "all" | "healthy" | "attention" | "legacy";
  docStatus?: "all" | "POSTED" | "REVERSED";
  costingMethod?: string;
  currencyCode?: string;
  search?: string;
}

export interface BuildReconciliationInput {
  adjustments: RawStockAdjustment[];
  items: RawStockAdjustmentItem[];
  movements: RawAdjustmentMovement[];
  costTransactions: RawAdjustmentCostTx[];
  journalEntries: RawAdjustmentJournalEntry[];
  baseCurrencyCode?: string;
  filters?: ReconciliationFilterInput;
}

export interface BuildReconciliationOutput {
  documentRows: ReconciliationDocumentRow[];
  lineRows: ReconciliationLineRow[];
  metrics: ReconciliationMetrics;
  shortageByProduct: ReconciliationProductBreakdown[];
  surplusByProduct: ReconciliationProductBreakdown[];
  varianceByWarehouse: ReconciliationWarehouseBreakdown[];
  varianceByReason: ReconciliationReasonBreakdown[];
  performance: ReconciliationPerformanceSummary;
  accounting: ReconciliationAccountingSummary;
  availableReasons: string[];
  availableCostingMethods: string[];
  availableCurrencies: string[];
  baseCurrencyCode: string;
}

// ── تصنيف أسباب الفروقات بناءً على النصوص الفعلية في النظام ──────────────────

export function categorizeAdjustmentReason(reason: string | null | undefined): string {
  const r = (reason ?? "").trim().toLowerCase();
  if (!r) return "غير محدد";
  if (/تلف|كسر|منتهي|صلاحي|فساد|damag|expir|scrap|waste/.test(r)) return "تلف البضاعة";
  if (/سرق|فقد|ضياع|اختلاس|lost|theft|miss/.test(r)) return "فقدان أو سرقة";
  if (/تحويل وحدة|معامل|وحدات|uom|unit/.test(r)) return "خطأ في تحويل الوحدات";
  if (/استلام|مشتري|شراء|purchase|receiv/.test(r)) return "خطأ في استلام المشتريات";
  if (/صرف|بيع|مبيعات|issue|sale/.test(r)) return "خطأ في تسجيل الصرف";
  if (/استهلاك|إنتاج|تصنيع|consum|prod/.test(r)) return "استهلاك غير مسجل";
  if (/مختلط|mixed/.test(r)) return "جرد مختلط";
  if (/عجز|نقص|short/.test(r)) return "عجز جردي";
  if (/فائض|زيادة|surplus|over/.test(r)) return "فائض جردي";
  if (/دوري|جرد|stocktake|count/.test(r)) return "جرد دوري";
  if (/سابق|تصحيح|prior/.test(r)) return "خطأ سابق في الجرد";
  return "أسباب أخرى";
}

export function classifyVariance(diffFixed: Fixed9): VarianceKind {
  if (diffFixed < 0n) return "shortage";
  if (diffFixed > 0n) return "surplus";
  return "matched";
}

function matchesSearch(needle: string, values: Array<string | null | undefined>): boolean {
  if (!needle) return true;
  return values.some((v) => v && v.toLowerCase().includes(needle));
}

function pushUnique(arr: string[], value: string) {
  if (value && !arr.includes(value)) arr.push(value);
}

/**
 * كشف الحركات المخزنية القريبة زمنياً (غير التسوية نفسها) لنفس الصنف والمستودع
 * حول وقت تسجيل المستند — لمساعدة المدقق على رؤية أي حركة بيع/شراء حدثت أثناء الجرد.
 */
export function classifyConcurrentMovement(
  adjustmentCreatedAt: string,
  movementCreatedAt: string,
): { relation: "before" | "after"; minutesOffset: number } | null {
  const adjMs = Date.parse(adjustmentCreatedAt);
  const mvMs = Date.parse(movementCreatedAt);
  if (!Number.isFinite(adjMs) || !Number.isFinite(mvMs)) return null;
  const diffMin = Math.round((mvMs - adjMs) / 60000);
  if (Math.abs(diffMin) > 24 * 60) return null;
  return {
    relation: diffMin < 0 ? "before" : "after",
    minutesOffset: Math.abs(diffMin),
  };
}

/**
 * بناء تقرير التسويات والجرد المخزني الكامل من البيانات الفعلية بدقة Fixed9.
 */
export function buildStockReconciliationReport(
  input: BuildReconciliationInput,
): BuildReconciliationOutput {
  const baseCurrency = (input.baseCurrencyCode || "YER").toUpperCase();
  const filters = input.filters ?? {};
  const needle = (filters.search ?? "").trim().toLowerCase();
  const reasonNeedle = (filters.reason ?? "").trim().toLowerCase();
  const varianceFilter =
    filters.varianceType && filters.varianceType !== "all" ? filters.varianceType : null;
  const healthFilter =
    filters.healthFilter && filters.healthFilter !== "all" ? filters.healthFilter : null;
  const docStatusFilter =
    filters.docStatus && filters.docStatus !== "all" ? filters.docStatus : null;
  const methodFilter = filters.costingMethod?.trim().toUpperCase() || null;
  const currencyFilter = filters.currencyCode?.trim().toUpperCase() || null;

  // فهرسة الحركات وطبقات التكلفة والقيود والبنود حسب adjustment_id
  const itemsByAdj = new Map<string, RawStockAdjustmentItem[]>();
  for (const item of input.items) {
    const list = itemsByAdj.get(item.adjustment_id) ?? [];
    list.push(item);
    itemsByAdj.set(item.adjustment_id, list);
  }

  const movementsByAdj = new Map<string, RawAdjustmentMovement[]>();
  for (const mv of input.movements) {
    const list = movementsByAdj.get(mv.source_id) ?? [];
    list.push(mv);
    movementsByAdj.set(mv.source_id, list);
  }

  const costTxByAdj = new Map<string, RawAdjustmentCostTx[]>();
  for (const ctx of input.costTransactions) {
    const list = costTxByAdj.get(ctx.source_id) ?? [];
    list.push(ctx);
    costTxByAdj.set(ctx.source_id, list);
  }

  const journalsByAdj = new Map<string, RawAdjustmentJournalEntry[]>();
  for (const je of input.journalEntries) {
    const list = journalsByAdj.get(je.source_id) ?? [];
    list.push(je);
    journalsByAdj.set(je.source_id, list);
  }

  const allReasonsSet = new Set<string>();
  const allMethodsSet = new Set<string>();
  const allCurrenciesSet = new Set<string>([baseCurrency]);

  const documentRows: ReconciliationDocumentRow[] = [];
  const lineRows: ReconciliationLineRow[] = [];

  // مجاميع دقيقة (Fixed9)
  let totalShortageQtyFx = 0n;
  let totalSurplusQtyFx = 0n;
  let netQtyFx = 0n;
  let totalShortageValFx = 0n;
  let totalSurplusValFx = 0n;
  let totalJournalDebitFx = 0n;
  let totalJournalCreditFx = 0n;
  let totalStockVsJournalDiffFx = 0n;

  let totalItems = 0;
  let shortageItems = 0;
  let surplusItems = 0;
  let matchedItems = 0;
  let postedDocuments = 0;
  let reversedDocuments = 0;
  let attentionDocuments = 0;
  let legacyDocuments = 0;
  let idempotencyProtectedCount = 0;
  let unbalancedJournals = 0;
  let missingJournals = 0;
  let duplicateMovementsTotal = 0;
  let duplicateJournalsTotal = 0;

  const globalUoms = new Set<string>();

  // خرائط التحليلات الفرعية
  type ProdAgg = {
    product_id: string;
    sku: string;
    product_name: string;
    warehouse_id: string;
    warehouse_name: string;
    base_uom_name: string;
    qtyFx: Fixed9;
    valFx: Fixed9;
    occurrences: number;
    reasons: string[];
  };
  const shortageProdMap = new Map<string, ProdAgg>();
  const surplusProdMap = new Map<string, ProdAgg>();

  type WhAgg = {
    warehouse_id: string;
    warehouse_name: string;
    docs: Set<string>;
    itemCount: number;
    shortageQtyFx: Fixed9;
    surplusQtyFx: Fixed9;
    shortageValFx: Fixed9;
    surplusValFx: Fixed9;
    uoms: Set<string>;
  };
  const whMap = new Map<string, WhAgg>();

  type ReasonAgg = {
    reason: string;
    reason_category: string;
    occurrences: number;
    docs: Set<string>;
    products: Set<string>;
    shortageQtyFx: Fixed9;
    surplusQtyFx: Fixed9;
    shortageValFx: Fixed9;
    surplusValFx: Fixed9;
    uoms: Set<string>;
  };
  const reasonMap = new Map<string, ReasonAgg>();

  const accountTotalsMap = new Map<
    string,
    { account_code: string; account_name_ar: string; debitFx: Fixed9; creditFx: Fixed9 }
  >();
  let shortage5921DebitFx = 0n;
  let surplus5911CreditFx = 0n;
  let inventoryAccountsNetFx = 0n;
  let jeCount = 0;
  let jePostedCount = 0;
  let jeReversedCount = 0;
  let jeDraftCount = 0;
  const accountedEntries: ReconciliationAccountingSummary["entries"] = [];

  for (const adj of input.adjustments) {
    const rawReason = (adj.reason || "").trim() || "غير محدد";
    const reasonCat = categorizeAdjustmentReason(rawReason);
    allReasonsSet.add(rawReason);

    if (filters.startDate && adj.effective_date < filters.startDate) continue;
    if (filters.endDate && adj.effective_date > filters.endDate) continue;
    if (filters.warehouseId && adj.warehouse_id !== filters.warehouseId) continue;
    if (filters.createdBy && adj.created_by !== filters.createdBy) continue;
    if (
      reasonNeedle &&
      !rawReason.toLowerCase().includes(reasonNeedle) &&
      !reasonCat.toLowerCase().includes(reasonNeedle)
    ) {
      continue;
    }

    const adjItemsAll = itemsByAdj.get(adj.id) ?? [];
    const adjMovements = movementsByAdj.get(adj.id) ?? [];
    const adjCostTxs = costTxByAdj.get(adj.id) ?? [];
    const adjJournals = journalsByAdj.get(adj.id) ?? [];

    // تصفية البنود بالصنف / التصنيف عند تفعيل الفلاتر
    const adjItems = adjItemsAll.filter((it) => {
      if (filters.productId && it.product_id !== filters.productId) return false;
      if (filters.categoryId && it.category_id !== filters.categoryId) return false;
      return true;
    });
    if ((filters.productId || filters.categoryId) && adjItems.length === 0) continue;

    // بحث نصي شامل على المستند أو البنود
    if (needle) {
      const docHit = matchesSearch(needle, [
        adj.document_number,
        adj.reason,
        adj.note,
        adj.warehouse_name,
        adj.created_by_name,
      ]);
      const lineHit = adjItems.some((it) =>
        matchesSearch(needle, [it.sku, it.barcode, it.product_name, it.category_name, it.note]),
      );
      if (!docHit && !lineHit) continue;
    }

    // تحديد العملة وسعر الصرف وطريقة التقييم
    const primaryJe = adjJournals.find((j) => j.status === "POSTED") ?? adjJournals[0] ?? null;
    const currencyCode = (primaryJe?.currency_code || baseCurrency).toUpperCase();
    const exchangeRateFx = rfx(primaryJe?.exchange_rate ?? 1);
    const exchangeRate = exchangeRateFx > 0n ? rfxToNumber(exchangeRateFx) : 1;
    allCurrenciesSet.add(currencyCode);

    const docMethods = Array.from(
      new Set(adjCostTxs.map((c) => (c.method || "MOVING_AVERAGE").toUpperCase())),
    );
    const costingMethod = docMethods[0] ?? "MOVING_AVERAGE";
    for (const m of docMethods.length ? docMethods : ["MOVING_AVERAGE"]) allMethodsSet.add(m);

    if (currencyFilter && currencyCode !== currencyFilter) continue;
    if (methodFilter && costingMethod !== methodFilter) continue;

    // حالة المستند (مستمدة فعلياً من القيود المرتبطة — لا نختلق draft/in_review)
    const activeJournals = adjJournals.filter((j) => j.status !== "REVERSED");
    const reversedJournals = adjJournals.filter((j) => j.status === "REVERSED");
    const draftJournals = adjJournals.filter((j) => j.status === "DRAFT");
    const docStatus: ReconciliationDocStatus =
      adjJournals.length > 0 &&
      activeJournals.length === 0 &&
      reversedJournals.length === adjJournals.length
        ? "REVERSED"
        : "POSTED";

    if (docStatusFilter && docStatus !== docStatusFilter) continue;

    // مطابقة الحركة وطبقة التكلفة لكل منتج في المستند
    const mvByProd = new Map<string, RawAdjustmentMovement[]>();
    for (const m of adjMovements) {
      const list = mvByProd.get(m.product_id) ?? [];
      list.push(m);
      mvByProd.set(m.product_id, list);
    }
    const costByProd = new Map<string, RawAdjustmentCostTx[]>();
    for (const c of adjCostTxs) {
      const list = costByProd.get(c.product_id) ?? [];
      list.push(c);
      costByProd.set(c.product_id, list);
    }

    let docDuplicateMv = 0;
    for (const list of mvByProd.values()) {
      if (list.length > 1) docDuplicateMv += list.length - 1;
    }

    const activePostedJournals = activeJournals.filter((j) => j.status === "POSTED");
    const docDuplicateJe = Math.max(0, activePostedJournals.length - 1);

    let docShortageCount = 0;
    let docSurplusCount = 0;
    let docMatchedCount = 0;
    let docLegacyCount = 0;
    let docShortageQtyFx = 0n;
    let docSurplusQtyFx = 0n;
    let docNetQtyFx = 0n;
    let docShortageValFx = 0n;
    let docSurplusValFx = 0n;
    let docGrossValFx = 0n;
    let docExpectedJournalFx = 0n;
    const docUoms = new Set<string>();
    const docFlags = new Set<ReconciliationHealthFlag>();
    const docLines: ReconciliationLineRow[] = [];

    for (const it of adjItems) {
      const hasSnapshot =
        it.counted_qty !== null &&
        it.counted_qty !== undefined &&
        it.system_qty !== null &&
        it.system_qty !== undefined;
      const sysFx = hasSnapshot ? rfx(it.system_qty) : null;
      const cntFx = hasSnapshot ? rfx(it.counted_qty) : null;
      // المعادلة الرسمية الدقيقة: الفرق الكمي = الكمية الفعلية - رصيد النظام المرجعي
      const diffFx = hasSnapshot ? cntFx! - sysFx! : rfx(it.quantity);
      const vKind = classifyVariance(diffFx);

      if (varianceFilter && vKind !== varianceFilter) continue;

      const absQtyFx = rfxAbs(diffFx);
      const unitCostFx = rfx(it.unit_cost);
      const lineTotalFx = rfxAbs(rfx(it.total_cost));
      const postBalFx = sysFx !== null ? sysFx + diffFx : null;

      const mvList = mvByProd.get(it.product_id) ?? [];
      const mv = mvList[0] ?? null;
      const cList = costByProd.get(it.product_id) ?? [];
      const ctx = cList[0] ?? null;

      const lineFlags: ReconciliationHealthFlag[] = [];
      if (!hasSnapshot) {
        lineFlags.push("LEGACY_NO_SNAPSHOT");
        docFlags.add("LEGACY_NO_SNAPSHOT");
        docLegacyCount += 1;
      }
      if (!mv) {
        lineFlags.push("MISSING_MOVEMENT");
        docFlags.add("MISSING_MOVEMENT");
      } else if (mvList.length > 1) {
        lineFlags.push("DUPLICATE_MOVEMENT");
        docFlags.add("DUPLICATE_MOVEMENT");
      }

      if (vKind === "shortage") {
        docShortageCount += 1;
        docShortageQtyFx += absQtyFx;
        docShortageValFx += lineTotalFx;
      } else if (vKind === "surplus") {
        docSurplusCount += 1;
        docSurplusQtyFx += absQtyFx;
        docSurplusValFx += lineTotalFx;
      } else {
        docMatchedCount += 1;
      }
      docNetQtyFx += diffFx;
      docGrossValFx += lineTotalFx;
      // كل سطر يولّد قيداً بدقة العملة (منزلتان) فقط إذا لم تكن قيمته صفرية
      const roundedLineAmtFx = rfxRound(lineTotalFx, 2);
      if (roundedLineAmtFx > 0n) {
        docExpectedJournalFx += roundedLineAmtFx;
      }

      const uomKey = it.base_uom_id || it.base_uom_name || "unknown";
      docUoms.add(uomKey);
      globalUoms.add(uomKey);

      const lineRow: ReconciliationLineRow = {
        id: it.id,
        adjustment_id: adj.id,
        document_number: adj.document_number,
        effective_date: adj.effective_date,
        created_at: adj.created_at,
        warehouse_id: adj.warehouse_id,
        warehouse_name: adj.warehouse_name || "—",
        created_by: adj.created_by ?? null,
        created_by_name: adj.created_by_name || "غير محدد",
        doc_status: docStatus,
        reason: rawReason,
        reason_category: reasonCat,
        product_id: it.product_id,
        sku: it.sku || "—",
        barcode: it.barcode || "—",
        product_name: it.product_name || "—",
        category_id: it.category_id ?? null,
        category_name: it.category_name || "غير مصنف",
        item_class: it.item_class ?? null,
        base_uom_id: it.base_uom_id ?? null,
        base_uom_name: it.base_uom_name || "وحدة",
        count_uom_name: mv?.uom_name ?? null,
        entered_quantity:
          mv?.entered_quantity !== null && mv?.entered_quantity !== undefined
            ? rfxToNumber(rfx(mv.entered_quantity))
            : null,
        uom_conversion_factor:
          mv?.uom_conversion_factor !== null && mv?.uom_conversion_factor !== undefined
            ? rfxToNumber(rfx(mv.uom_conversion_factor))
            : null,
        system_qty: sysFx !== null ? rfxToNumber(sysFx) : null,
        counted_qty: cntFx !== null ? rfxToNumber(cntFx) : null,
        qty_variance: rfxToNumber(diffFx),
        qty_variance_text: rfxToString(diffFx),
        qty_abs: rfxToNumber(absQtyFx),
        post_balance: postBalFx !== null ? rfxToNumber(postBalFx) : null,
        variance_type: vKind,
        unit_cost: rfxToNumber(unitCostFx),
        unit_cost_text: rfxToString(unitCostFx),
        value_variance: rfxToNumber(lineTotalFx),
        value_variance_text: rfxToString(lineTotalFx),
        value_signed: rfxToNumber(vKind === "shortage" ? -lineTotalFx : lineTotalFx),
        valuation_source: it.valuation_source || (hasSnapshot ? "LAYER_AVERAGE" : "LEGACY"),
        valuation_method: ctx?.method || costingMethod,
        note: it.note ?? null,
        legacy_no_snapshot: !hasSnapshot,
        movement_id: mv?.id ?? null,
        cost_tx_id: ctx?.id ?? null,
        cost_qty_before: ctx ? rfxToNumber(rfx(ctx.quantity_before)) : null,
        cost_val_before: ctx ? rfxToNumber(rfx(ctx.value_before)) : null,
        cost_qty_after: ctx ? rfxToNumber(rfx(ctx.quantity_after)) : null,
        cost_val_after: ctx ? rfxToNumber(rfx(ctx.value_after)) : null,
        currency_code: currencyCode,
        exchange_rate: exchangeRate,
        health_flags: lineFlags,
      };
      docLines.push(lineRow);
    }

    // إذا كان هناك فلتر نوع الفرق ولم يطابق أي بند في المستند نتجاهل المستند
    if (varianceFilter && docLines.length === 0) continue;

    // فحص القيود والحسابات على مستوى المستند
    let docJeDebitFx = 0n;
    let docJeCreditFx = 0n;
    let docAccountingBalanced = true;
    for (const je of adjJournals) {
      const dFx = rfx(je.total_debit);
      const cFx = rfx(je.total_credit);
      const balanced = dFx === cFx && (je.status !== "POSTED" || dFx > 0n);
      if (!balanced) {
        docAccountingBalanced = false;
        docFlags.add("UNBALANCED_JOURNAL");
      }
      if (je.status !== "REVERSED") {
        docJeDebitFx += dFx;
        docJeCreditFx += cFx;
      }
    }

    if (docDuplicateMv > 0) docFlags.add("DUPLICATE_MOVEMENT");
    if (docDuplicateJe > 0) docFlags.add("DUPLICATE_JOURNAL");

    // لا يُطلب قيد محاسبي إذا كانت قيمة التسوية الصافية/الإجمالية صفراً (حالة S6)
    const needsJournal = docExpectedJournalFx > 0n;
    if (needsJournal && adjJournals.length === 0) {
      docFlags.add("MISSING_JOURNAL");
      missingJournals += 1;
    }

    // مطابقة القيمة مع طبقات التكلفة والقيود (سماحية تقريب منزلتين × عدد البنود)
    const costGrossFx = adjCostTxs.reduce((acc, c) => acc + rfxAbs(rfx(c.value)), 0n);
    const stockVsCostDiffFx =
      filters.productId || filters.categoryId ? 0n : docGrossValFx - costGrossFx;
    const isPartialLineFilter = Boolean(filters.productId || filters.categoryId || varianceFilter);
    const stockVsJournalDiffFx = isPartialLineFilter ? 0n : docExpectedJournalFx - docJeDebitFx;

    const roundingToleranceFx = rfx("0.01") * BigInt(Math.max(1, docLines.length));
    if (
      !isPartialLineFilter &&
      docStatus === "POSTED" &&
      needsJournal &&
      adjJournals.length > 0 &&
      rfxAbs(stockVsJournalDiffFx) > roundingToleranceFx
    ) {
      docFlags.add("VALUE_MISMATCH");
    }

    const healthFlagsArr = Array.from(docFlags);
    const isAttention = healthFlagsArr.some((f) => f !== "LEGACY_NO_SNAPSHOT");
    const docHealth: "healthy" | "attention" = isAttention ? "attention" : "healthy";

    if (healthFilter === "healthy" && docHealth !== "healthy") continue;
    if (healthFilter === "attention" && docHealth !== "attention") continue;
    if (healthFilter === "legacy" && docLegacyCount === 0) continue;

    // الآن فقط (بعد مرور كل الفلاتر) نضيف المستند والبنود إلى المجاميع والتحليلات!
    lineRows.push(...docLines);

    for (const lr of docLines) {
      const pKey = `${lr.product_id}::${lr.warehouse_id}`;
      const qFx = rfx(lr.qty_abs);
      const vFx = rfx(lr.value_variance);
      if (lr.variance_type === "shortage") {
        const cur = shortageProdMap.get(pKey) ?? {
          product_id: lr.product_id,
          sku: lr.sku,
          product_name: lr.product_name,
          warehouse_id: lr.warehouse_id,
          warehouse_name: lr.warehouse_name,
          base_uom_name: lr.base_uom_name,
          qtyFx: 0n,
          valFx: 0n,
          occurrences: 0,
          reasons: [],
        };
        cur.qtyFx += qFx;
        cur.valFx += vFx;
        cur.occurrences += 1;
        pushUnique(cur.reasons, lr.reason);
        shortageProdMap.set(pKey, cur);
      } else if (lr.variance_type === "surplus") {
        const cur = surplusProdMap.get(pKey) ?? {
          product_id: lr.product_id,
          sku: lr.sku,
          product_name: lr.product_name,
          warehouse_id: lr.warehouse_id,
          warehouse_name: lr.warehouse_name,
          base_uom_name: lr.base_uom_name,
          qtyFx: 0n,
          valFx: 0n,
          occurrences: 0,
          reasons: [],
        };
        cur.qtyFx += qFx;
        cur.valFx += vFx;
        cur.occurrences += 1;
        pushUnique(cur.reasons, lr.reason);
        surplusProdMap.set(pKey, cur);
      }

      // تجميع المستودع
      const wh = whMap.get(lr.warehouse_id) ?? {
        warehouse_id: lr.warehouse_id,
        warehouse_name: lr.warehouse_name,
        docs: new Set<string>(),
        itemCount: 0,
        shortageQtyFx: 0n,
        surplusQtyFx: 0n,
        shortageValFx: 0n,
        surplusValFx: 0n,
        uoms: new Set<string>(),
      };
      wh.docs.add(adj.id);
      wh.itemCount += 1;
      wh.uoms.add(lr.base_uom_id || lr.base_uom_name);
      if (lr.variance_type === "shortage") {
        wh.shortageQtyFx += qFx;
        wh.shortageValFx += vFx;
      } else if (lr.variance_type === "surplus") {
        wh.surplusQtyFx += qFx;
        wh.surplusValFx += vFx;
      }
      whMap.set(lr.warehouse_id, wh);

      // تجميع السبب
      const rsKey = rawReason;
      const rs = reasonMap.get(rsKey) ?? {
        reason: rawReason,
        reason_category: reasonCat,
        occurrences: 0,
        docs: new Set<string>(),
        products: new Set<string>(),
        shortageQtyFx: 0n,
        surplusQtyFx: 0n,
        shortageValFx: 0n,
        surplusValFx: 0n,
        uoms: new Set<string>(),
      };
      rs.occurrences += 1;
      rs.docs.add(adj.id);
      rs.products.add(lr.product_id);
      rs.uoms.add(lr.base_uom_id || lr.base_uom_name);
      if (lr.variance_type === "shortage") {
        rs.shortageQtyFx += qFx;
        rs.shortageValFx += vFx;
      } else if (lr.variance_type === "surplus") {
        rs.surplusQtyFx += qFx;
        rs.surplusValFx += vFx;
      }
      reasonMap.set(rsKey, rs);
    }

    // تجميع الأثر المحاسبي الفعلي للقيود المرتبطة
    for (const je of adjJournals) {
      jeCount += 1;
      if (je.status === "POSTED") jePostedCount += 1;
      else if (je.status === "REVERSED") jeReversedCount += 1;
      else if (je.status === "DRAFT") jeDraftCount += 1;

      const dFx = rfx(je.total_debit);
      const cFx = rfx(je.total_credit);
      const isBalanced = dFx === cFx && (je.status !== "POSTED" || dFx > 0n);
      if (!isBalanced) unbalancedJournals += 1;

      const lines = (je.lines ?? []).map((l) => {
        const ldFx = rfx(l.debit);
        const lcFx = rfx(l.credit);
        if (je.status !== "REVERSED") {
          const acc = accountTotalsMap.get(l.account_code) ?? {
            account_code: l.account_code,
            account_name_ar: l.account_name_ar || l.account_code,
            debitFx: 0n,
            creditFx: 0n,
          };
          acc.debitFx += ldFx;
          acc.creditFx += lcFx;
          accountTotalsMap.set(l.account_code, acc);

          if (l.account_code === "5921") shortage5921DebitFx += ldFx;
          if (l.account_code === "5911") surplus5911CreditFx += lcFx;
          if (/^131\d/.test(l.account_code)) inventoryAccountsNetFx += ldFx - lcFx;
        }
        return {
          id: l.id,
          account_code: l.account_code,
          account_name_ar: l.account_name_ar || l.account_code,
          debit: rfxToNumber(ldFx),
          credit: rfxToNumber(lcFx),
          memo: l.memo ?? null,
        };
      });

      accountedEntries.push({
        id: je.id,
        adjustment_id: adj.id,
        document_number: adj.document_number,
        entry_number: je.entry_number,
        entry_date: je.entry_date,
        memo: je.memo,
        status: je.status,
        total_debit: rfxToNumber(dFx),
        total_credit: rfxToNumber(cFx),
        is_balanced: isBalanced,
        currency_code: (je.currency_code || baseCurrency).toUpperCase(),
        exchange_rate: rfxToNumber(rfx(je.exchange_rate ?? 1)),
        reverses_id: je.reverses_id ?? null,
        posted_at: je.posted_at ?? null,
        posted_by_name: je.posted_by_name ?? null,
        lines,
      });
    }

    const docNetValFx = docSurplusValFx - docShortageValFx;

    documentRows.push({
      id: adj.id,
      document_number: adj.document_number,
      effective_date: adj.effective_date,
      created_at: adj.created_at,
      warehouse_id: adj.warehouse_id,
      warehouse_name: adj.warehouse_name || "—",
      branch_name: "غير مفعّل",
      reason: rawReason,
      reason_category: reasonCat,
      note: adj.note ?? null,
      created_by: adj.created_by ?? null,
      created_by_name: adj.created_by_name || "غير محدد",
      status: docStatus,
      has_idempotency_key: Boolean(adj.idempotency_key),
      item_count: docLines.length,
      matched_count: docMatchedCount,
      shortage_count: docShortageCount,
      surplus_count: docSurplusCount,
      legacy_line_count: docLegacyCount,
      distinct_uom_count: docUoms.size,
      total_shortage_qty: rfxToNumber(docShortageQtyFx),
      total_surplus_qty: rfxToNumber(docSurplusQtyFx),
      net_qty_variance: rfxToNumber(docNetQtyFx),
      total_shortage_value: rfxToNumber(docShortageValFx),
      total_surplus_value: rfxToNumber(docSurplusValFx),
      net_value_variance: rfxToNumber(docNetValFx),
      gross_value: rfxToNumber(docGrossValFx),
      currency_code: currencyCode,
      exchange_rate: exchangeRate,
      costing_method: costingMethod,
      primary_entry_id: primaryJe?.id ?? null,
      primary_entry_number: primaryJe?.entry_number ?? null,
      primary_entry_status: primaryJe?.status ?? null,
      linked_movement_count: adjMovements.length,
      duplicate_movement_count: docDuplicateMv,
      linked_cost_tx_count: adjCostTxs.length,
      linked_journal_count: adjJournals.length,
      duplicate_journal_count: docDuplicateJe,
      journal_total_debit: rfxToNumber(docJeDebitFx),
      journal_total_credit: rfxToNumber(docJeCreditFx),
      accounting_balanced: docAccountingBalanced,
      stock_vs_cost_diff: rfxToNumber(stockVsCostDiffFx),
      stock_vs_journal_diff: rfxToNumber(stockVsJournalDiffFx),
      health: docHealth,
      health_flags: healthFlagsArr,
    });

    totalShortageQtyFx += docShortageQtyFx;
    totalSurplusQtyFx += docSurplusQtyFx;
    netQtyFx += docNetQtyFx;
    totalShortageValFx += docShortageValFx;
    totalSurplusValFx += docSurplusValFx;
    totalJournalDebitFx += docJeDebitFx;
    totalJournalCreditFx += docJeCreditFx;
    totalStockVsJournalDiffFx += stockVsJournalDiffFx;
    totalItems += docLines.length;
    shortageItems += docShortageCount;
    surplusItems += docSurplusCount;
    matchedItems += docMatchedCount;
    if (docStatus === "REVERSED") reversedDocuments += 1;
    else postedDocuments += 1;
    if (docHealth === "attention") attentionDocuments += 1;
    if (docLegacyCount > 0) legacyDocuments += 1;
    if (adj.idempotency_key) idempotencyProtectedCount += 1;
    duplicateMovementsTotal += docDuplicateMv;
    duplicateJournalsTotal += docDuplicateJe;
  }

  // ترتيب المستندات والبنود (الأحدث أولاً بشكل حتمي)
  documentRows.sort((a, b) => {
    if (a.effective_date !== b.effective_date) return a.effective_date < b.effective_date ? 1 : -1;
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });

  const shortageByProduct: ReconciliationProductBreakdown[] = Array.from(shortageProdMap.values())
    .map((p) => ({
      product_id: p.product_id,
      sku: p.sku,
      product_name: p.product_name,
      warehouse_id: p.warehouse_id,
      warehouse_name: p.warehouse_name,
      base_uom_name: p.base_uom_name,
      quantity: rfxToNumber(p.qtyFx),
      avg_unit_cost: p.qtyFx > 0n ? rfxToNumber(rfxDiv(p.valFx, p.qtyFx)) : 0,
      total_value: rfxToNumber(p.valFx),
      occurrences: p.occurrences,
      reasons: p.reasons,
    }))
    .sort((a, b) => b.total_value - a.total_value);

  const surplusByProduct: ReconciliationProductBreakdown[] = Array.from(surplusProdMap.values())
    .map((p) => ({
      product_id: p.product_id,
      sku: p.sku,
      product_name: p.product_name,
      warehouse_id: p.warehouse_id,
      warehouse_name: p.warehouse_name,
      base_uom_name: p.base_uom_name,
      quantity: rfxToNumber(p.qtyFx),
      avg_unit_cost: p.qtyFx > 0n ? rfxToNumber(rfxDiv(p.valFx, p.qtyFx)) : 0,
      total_value: rfxToNumber(p.valFx),
      occurrences: p.occurrences,
      reasons: p.reasons,
    }))
    .sort((a, b) => b.total_value - a.total_value);

  const varianceByWarehouse: ReconciliationWarehouseBreakdown[] = Array.from(whMap.values())
    .map((w) => ({
      warehouse_id: w.warehouse_id,
      warehouse_name: w.warehouse_name,
      document_count: w.docs.size,
      item_count: w.itemCount,
      shortage_qty: rfxToNumber(w.shortageQtyFx),
      surplus_qty: rfxToNumber(w.surplusQtyFx),
      shortage_value: rfxToNumber(w.shortageValFx),
      surplus_value: rfxToNumber(w.surplusValFx),
      net_value: rfxToNumber(w.surplusValFx - w.shortageValFx),
      has_mixed_units: w.uoms.size > 1,
    }))
    .sort((a, b) => Math.abs(b.net_value) - Math.abs(a.net_value));

  const varianceByReason: ReconciliationReasonBreakdown[] = Array.from(reasonMap.values())
    .map((r) => ({
      reason: r.reason,
      reason_category: r.reason_category,
      occurrences: r.occurrences,
      document_count: r.docs.size,
      product_count: r.products.size,
      shortage_qty: rfxToNumber(r.shortageQtyFx),
      surplus_qty: rfxToNumber(r.surplusQtyFx),
      net_qty: rfxToNumber(r.surplusQtyFx - r.shortageQtyFx),
      shortage_value: rfxToNumber(r.shortageValFx),
      surplus_value: rfxToNumber(r.surplusValFx),
      net_value: rfxToNumber(r.surplusValFx - r.shortageValFx),
      has_mixed_units: r.uoms.size > 1,
    }))
    .sort((a, b) => b.occurrences - a.occurrences);

  const netValueVarianceFx = totalSurplusValFx - totalShortageValFx;

  return {
    documentRows,
    lineRows,
    metrics: {
      totalDocuments: documentRows.length,
      completedDocuments: postedDocuments,
      postedDocuments,
      inReviewDocuments: null,
      approvedDocuments: null,
      reversedDocuments,
      attentionDocuments,
      legacyDocuments,
      totalItems,
      shortageItems,
      surplusItems,
      matchedItems,
      totalShortageQty: rfxToNumber(totalShortageQtyFx),
      totalSurplusQty: rfxToNumber(totalSurplusQtyFx),
      netQtyVariance: rfxToNumber(netQtyFx),
      hasMixedUnits: globalUoms.size > 1,
      distinctUomCount: globalUoms.size,
      totalShortageValue: rfxToNumber(totalShortageValFx),
      totalSurplusValue: rfxToNumber(totalSurplusValFx),
      netValueVariance: rfxToNumber(netValueVarianceFx),
      totalJournalDebit: rfxToNumber(totalJournalDebitFx),
      totalJournalCredit: rfxToNumber(totalJournalCreditFx),
      totalStockVsJournalDiff: rfxToNumber(totalStockVsJournalDiffFx),
      unbalancedJournals,
      missingJournals,
      duplicateMovements: duplicateMovementsTotal,
    },
    shortageByProduct,
    surplusByProduct,
    varianceByWarehouse,
    varianceByReason,
    performance: {
      total_documents: documentRows.length,
      posted_documents: postedDocuments,
      reversed_documents: reversedDocuments,
      attention_documents: attentionDocuments,
      legacy_documents: legacyDocuments,
      idempotency_protected_count: idempotencyProtectedCount,
      avg_items_per_document:
        documentRows.length > 0 ? Number((totalItems / documentRows.length).toFixed(2)) : 0,
      total_shortage_lines: shortageItems,
      total_surplus_lines: surplusItems,
      avg_count_duration_minutes: null,
      delayed_documents: null,
      returned_for_review_documents: null,
    },
    accounting: {
      entry_count: jeCount,
      posted_count: jePostedCount,
      reversed_count: jeReversedCount,
      draft_count: jeDraftCount,
      unbalanced_count: unbalancedJournals,
      duplicate_count: duplicateJournalsTotal,
      missing_journal_docs: missingJournals,
      total_debit: rfxToNumber(totalJournalDebitFx),
      total_credit: rfxToNumber(totalJournalCreditFx),
      net_balance_diff: rfxToNumber(totalJournalDebitFx - totalJournalCreditFx),
      total_stock_vs_journal_diff: rfxToNumber(totalStockVsJournalDiffFx),
      shortage_account_5921_debit: rfxToNumber(shortage5921DebitFx),
      surplus_account_5911_credit: rfxToNumber(surplus5911CreditFx),
      inventory_accounts_net: rfxToNumber(inventoryAccountsNetFx),
      account_totals: Array.from(accountTotalsMap.values())
        .map((a) => ({
          account_code: a.account_code,
          account_name_ar: a.account_name_ar,
          debit: rfxToNumber(a.debitFx),
          credit: rfxToNumber(a.creditFx),
          net: rfxToNumber(a.debitFx - a.creditFx),
        }))
        .sort((a, b) => a.account_code.localeCompare(b.account_code)),
      entries: accountedEntries,
    },
    availableReasons: Array.from(allReasonsSet).sort(),
    availableCostingMethods: Array.from(allMethodsSet).sort(),
    availableCurrencies: Array.from(allCurrenciesSet).sort(),
    baseCurrencyCode: baseCurrency,
  };
}
