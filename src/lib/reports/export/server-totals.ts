/**
 * مفاتيح إجماليات الخادم لأعمدة التقارير — مصدر واحد للشاشة والطباعة.
 *
 * الصفحة المعروضة قد تكون جزءًا من البيانات فقط، فجمع صفوفها محليًا يعطي
 * «إجمالي الصفحة» باسم «الإجمالي» وهو رقم مضلل؛ لذلك يُقرأ الإجمالي من
 * مؤشرات الخادم أولًا.
 */
/** مفتاح إجمالي الخادم لكل عمود قابل للجمع؛ أول مفتاح موجود يُستخدم. */
export const SERVER_TOTAL_KEYS: Record<string, string[]> = {
  gross_sales: ["grossSales"],
  discounts: ["itemDiscounts"],
  discount: ["itemDiscounts"],
  net_sales: ["netSales"],
  net_purchases: ["netPurchases"],
  // عمود «الإجمالي» في السجلات التفصيلية يشمل الضريبة؛ يقابله grandTotal لا الصافي.
  total: ["grandTotal", "totalValue"],
  total_with_tax: ["grandTotal"],
  additional_costs: ["additionalCosts"],
  inventory_cost: ["inventoryCost"],
  // صفوف التقارير المجمعة بعد المرتجعات، فإجماليها بعد المرتجعات أيضًا إن وُجد.
  total_cost: ["costAfterReturns", "totalCost"],
  line_cost: ["totalCost"],
  gross_margin: ["grossMarginAfterReturns", "grossMargin"],
  margin_percentage: ["marginPercentageAfterReturns", "marginPercentage"],
  sales_returns: ["salesReturns"],
  purchase_returns: ["purchaseReturns"],
  returned_quantity: ["returnedQuantity"],
  net_after_returns: ["netSalesAfterReturns", "netPurchasesAfterReturns"],
  inventory_cost_after_returns: ["inventoryCostAfterReturns"],
  invoices_total: ["invoicesTotal"],
  paid_amount: ["paidAmount"],
  remaining_amount: ["remainingAmount"],
  quantity: ["totalQuantity"],
  inbound_quantity: ["totalInbound"],
  outbound_quantity: ["totalOutbound"],
  inbound_value: ["totalInboundValue"],
  outbound_value: ["totalOutboundValue"],
  tax: ["totalTax"],
  invoice_count: ["invoiceCount"],
  gross_purchases: ["grossPurchases"],
  uncosted_lines: ["uncostedLines"],
  uncosted_net_sales: ["uncostedNetSales"],
  total_shortage_qty: ["totalShortageQty"],
  total_surplus_qty: ["totalSurplusQty"],
  net_qty_variance: ["netQtyVariance"],
  total_shortage_value: ["totalShortageValue"],
  total_surplus_value: ["totalSurplusValue"],
  net_value_variance: ["netValueVariance"],
  // صحة المخزون (المنتهية والراكدة): إجماليات كل الصفوف المطابقة لا الصفحة.
  stock_value: ["filteredStockValue", "stockValue"],
  shortage_value: ["shortageValue"],
  suggested_order_value: ["suggestedOrderValue"],
  negative_exposure_value: ["negativeExposureValue"],
  negative_quantity: ["totalNegativeQuantity"],
};

export function serverTotalFor(
  key: string,
  metrics: Record<string, number | null | undefined> | undefined,
): number | undefined {
  for (const metricKey of SERVER_TOTAL_KEYS[key] ?? []) {
    const value = metrics?.[metricKey];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}
