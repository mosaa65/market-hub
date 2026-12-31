/**
 * إخفاء التكلفة والهامش في التقارير عمّن لا يملك صلاحية رؤيتها.
 *
 * نفس قاعدة شاشات الأصناف وفاتورة البيع: يرى التكلفة المالك والمدير والمحاسب ومشرفو المنصة.
 * الخادم يحذف الحقول من الاستجابة نفسها، والواجهة تخفي أعمدتها؛ فلا تصل التكلفة إلى
 * المتصفح أصلًا لمن لا يملك الصلاحية.
 */

/** أعمدة الصفوف التي تكشف التكلفة أو الهامش. */
export const COST_ROW_FIELDS = new Set([
  "item_cogs",
  "item_gross_profit",
  "item_margin_pct",
  "exclusive_cogs",
  "exclusive_gross_profit",
  "line_cost",
  "total_cost",
  "unit_cost",
  "min_unit_cost",
  "max_unit_cost",
  "last_unit_cost",
  "price_change_pct",
  "entered_unit_cost",
  "additional_costs",
  "inventory_cost",
  "inventory_cost_after_returns",
  "gross_margin",
  "margin_percentage",
  "reference_valuation",
  "reference_unit_cost",
  "returned_cost",
  "cost_after_returns",
  "profit_share",
  "profit_per_invoice",
  "inbound_value",
  "outbound_value",
  "cost_layer_ref",
  "opening_value",
  "closing_value",
  "journal_total_debit",
  "journal_total_credit",
  "total_shortage_value",
  "total_surplus_value",
  "net_value_variance",
  "gross_value",
  "value_variance",
  "value_signed",
  "stock_vs_cost_diff",
  "stock_vs_journal_diff",
  "cost_val_before",
  "cost_val_after",
  "shortage_value",
  "surplus_value",
  "net_value",
  "avg_unit_cost",
  "stock_value",
  "negative_exposure_value",
  "suggested_order_value",
]);

/** مفاتيح الإجماليات التي تكشف التكلفة أو الهامش. */
const COST_METRIC_FIELDS = new Set([
  "totalCogs",
  "grossProfit",
  "grossMarginPct",
  "costedNetSales",
  "totalCost",
  "additionalCosts",
  "inventoryCost",
  "returnedAdditionalCosts",
  "returnedInventoryCost",
  "inventoryCostAfterReturns",
  "grossMargin",
  "marginPercentage",
  "inventoryValue",
  "returnedCost",
  "costAfterReturns",
  "grossMarginAfterReturns",
  "marginPercentageAfterReturns",
  "uncostedNetSales",
  "openingInventoryValue",
  "totalInboundValue",
  "totalOutboundValue",
  "closingInventoryValue",
  "reconciledInventoryValue",
  "totalShortageValue",
  "totalSurplusValue",
  "netValueVariance",
  "totalJournalDebit",
  "totalJournalCredit",
  "totalStockVsJournalDiff",
  "stockValue",
  "shortageValue",
  "suggestedOrderValue",
  "negativeExposureValue",
  "totalStockValue",
  "immobilizedValue",
  "slowValue",
  "deadValue",
  "neverMovedValue",
  "filteredStockValue",
  "immobilizedPct",
]);

/** الأدوار التي ترى التكلفة (المالك ومشرف المنصة الأعلى يرثان كل الأدوار في has_role). */
export const COST_VIEWER_ROLES = ["manager", "accountant"] as const;

export function isCostColumn(key: string): boolean {
  return COST_ROW_FIELDS.has(key) || COST_METRIC_FIELDS.has(key);
}

function omitKeys<T extends Record<string, any>>(source: T, keys: Set<string>): T {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!keys.has(key)) result[key] = value;
  }
  return result as T;
}

/** يحذف حقول التكلفة من صفوف التقرير وإجمالياته عندما لا يملك المستخدم الصلاحية. */
export function applyCostVisibility<
  R extends { rows: Array<Record<string, any>>; metrics: Record<string, any>; meta?: any },
>(canViewCost: boolean, result: R): R {
  if (canViewCost) return result;
  return {
    ...result,
    rows: result.rows.map((row) => omitKeys(row, COST_ROW_FIELDS)),
    metrics: omitKeys(result.metrics, COST_METRIC_FIELDS),
    meta: result.meta ? { ...result.meta, costHidden: true } : result.meta,
  };
}
