/**
 * حسابات وفلاتر تقرير المبيعات حسب العميل (دوال نقية قابلة للاختبار).
 */
import { round2 } from "../../rules";

export type CustomerCollectionStatus = "settled" | "partial" | "unpaid" | "no_balance";
export type CustomerCollectionFilter =
  | "all"
  | "has_remaining"
  | "settled"
  | "partial"
  | "unpaid"
  | "has_returns";

/** ترميز رقمي مختصر للاستخدام داخل معامل الرابط `rp` بدون كسر مخطط الروابط. */
export const COLLECTION_FILTER_CODES: Record<CustomerCollectionFilter, number> = {
  all: 0,
  has_remaining: 1,
  settled: 2,
  partial: 3,
  unpaid: 4,
  has_returns: 5,
};

export const COLLECTION_FILTER_FROM_CODE: Record<number, CustomerCollectionFilter> = {
  1: "has_remaining",
  2: "settled",
  3: "partial",
  4: "unpaid",
  5: "has_returns",
};

const EPS = 0.01;

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** حالة تحصيل فواتير العميل خلال الفترة. */
export function customerCollectionStatus(
  invoicesTotal: number,
  paidAmount: number,
  remainingAmount: number,
): CustomerCollectionStatus {
  if (invoicesTotal <= EPS) return "no_balance";
  if (remainingAmount <= EPS) return "settled";
  if (paidAmount > EPS) return "partial";
  return "unpaid";
}

/**
 * يضيف لكل صف عميل: رقم الهاتف، الحصة من صافي المبيعات بعد المرتجع، وحالة التحصيل.
 * تُحسب الحصة على أساس إجمالي صافي المبيعات بعد المرتجعات للعملاء الظاهرين.
 */
export function enrichCustomerSalesRows(
  rows: Record<string, any>[],
  customerInfo: ReadonlyMap<string, { phone?: string | null; name?: string | null }>,
): Record<string, any>[] {
  const totalNet = rows.reduce((sum, row) => sum + Math.max(0, num(row.net_after_returns)), 0);
  return rows.map((row) => {
    const id = String(row.id ?? "");
    const info = id && id !== "walk-in" ? customerInfo.get(id) : undefined;
    const invoicesTotal = num(row.invoices_total);
    const paidAmount = num(row.paid_amount);
    const remainingAmount = num(row.remaining_amount);
    const netAfterReturns = Math.max(0, num(row.net_after_returns));
    return {
      ...row,
      phone: info?.phone ?? null,
      sales_share: totalNet > EPS ? round2((netAfterReturns / totalNet) * 100) : 0,
      collection_status: customerCollectionStatus(invoicesTotal, paidAmount, remainingAmount),
    };
  });
}

export interface CustomerSalesPostFilter {
  collectionStatus?: CustomerCollectionFilter | string | null;
  excludeWalkIn?: boolean | null;
  minNetSales?: number | null;
  search?: string | null;
}

/** هل يوجد أي فلتر بعد التجميع مفعّل فعلياً؟ */
export function hasCustomerPostFilter(opts: CustomerSalesPostFilter): boolean {
  const status = (opts.collectionStatus ?? "all").toString().trim();
  const hasStatus = Boolean(status && status !== "all");
  const hasMin = opts.minNetSales != null && Number.isFinite(opts.minNetSales) && opts.minNetSales > 0;
  const hasSearch = Boolean((opts.search ?? "").trim());
  return hasStatus || Boolean(opts.excludeWalkIn) || hasMin || hasSearch;
}

/** تصفية صفوف العملاء بعد التجميع وإثرائها بالحقول المشتقة. */
export function filterCustomerSalesRows(
  rows: Record<string, any>[],
  opts: CustomerSalesPostFilter,
): Record<string, any>[] {
  const status = (opts.collectionStatus ?? "all").toString().trim();
  const excludeWalkIn = Boolean(opts.excludeWalkIn);
  const minNetSales =
    opts.minNetSales != null && Number.isFinite(opts.minNetSales) && opts.minNetSales > 0
      ? opts.minNetSales
      : null;
  const term = (opts.search ?? "").trim().toLowerCase();

  return rows.filter((row) => {
    if (excludeWalkIn && String(row.id ?? "") === "walk-in") return false;
    if (minNetSales !== null && num(row.net_after_returns) < minNetSales) return false;
    if (status === "has_remaining" && num(row.remaining_amount) <= EPS) return false;
    if (status === "has_returns" && num(row.sales_returns) <= EPS) return false;
    if (
      (status === "settled" || status === "partial" || status === "unpaid") &&
      row.collection_status !== status
    ) {
      return false;
    }
    if (term) {
      const hay = [row.customer_name, row.phone]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

/** يعيد حساب إجماليات ومؤشرات تقرير العملاء بعد التصفية حتى تتطابق البطاقات والتذييل مع الصفوف المعروضة. */
export function recomputeCustomerSalesMetrics(
  rows: Record<string, any>[],
  baseMetrics: Record<string, number | null>,
): Record<string, number | null> {
  let invoiceCount = 0;
  let grossSales = 0;
  let itemDiscounts = 0;
  let netSales = 0;
  let salesReturns = 0;
  let netSalesAfterReturns = 0;
  let totalTax = 0;
  let grandTotal = 0;
  let invoicesTotal = 0;
  let paidAmount = 0;
  let remainingAmount = 0;
  let totalQuantity = 0;
  let returnedQuantity = 0;
  let uncostedLines = 0;
  let uncostedNetSales = 0;
  let costAfterReturns = 0;
  let grossMarginAfterReturns = 0;
  let hasCostRow = false;

  for (const row of rows) {
    invoiceCount += num(row.invoice_count);
    grossSales += num(row.gross_sales);
    itemDiscounts += num(row.discounts);
    netSales += num(row.net_sales);
    salesReturns += num(row.sales_returns);
    netSalesAfterReturns += num(row.net_after_returns);
    totalTax += num(row.tax);
    grandTotal += num(row.total_with_tax);
    invoicesTotal += num(row.invoices_total);
    paidAmount += num(row.paid_amount);
    remainingAmount += num(row.remaining_amount);
    totalQuantity += num(row.quantity);
    returnedQuantity += num(row.returned_quantity);
    uncostedLines += num(row.uncosted_lines);
    uncostedNetSales += num(row.uncosted_net_sales);
    if (row.total_cost != null && row.gross_margin != null) {
      hasCostRow = true;
      costAfterReturns += num(row.total_cost);
      grossMarginAfterReturns += num(row.gross_margin);
    }
  }

  const costedNet = round2(netSalesAfterReturns - uncostedNetSales);
  const roundedInvoicesTotal = round2(invoicesTotal);
  const roundedPaid = round2(paidAmount);
  const roundedRemaining = round2(remainingAmount);
  const roundedNetAfter = round2(netSalesAfterReturns);

  return {
    ...baseMetrics,
    customerCount: rows.length,
    invoiceCount,
    grossSales: round2(grossSales),
    itemDiscounts: round2(itemDiscounts),
    netSales: round2(netSales),
    salesReturns: round2(salesReturns),
    netSalesAfterReturns: roundedNetAfter,
    totalTax: round2(totalTax),
    grandTotal: round2(grandTotal),
    invoicesTotal: roundedInvoicesTotal,
    paidAmount: roundedPaid,
    remainingAmount: roundedRemaining,
    collectionRate:
      roundedInvoicesTotal > 0 ? round2((roundedPaid / roundedInvoicesTotal) * 100) : null,
    averageInvoice: invoiceCount > 0 ? round2(roundedNetAfter / invoiceCount) : null,
    totalQuantity: round2(totalQuantity),
    returnedQuantity: round2(returnedQuantity),
    uncostedLines,
    uncostedNetSales: round2(uncostedNetSales),
    costAfterReturns: hasCostRow ? round2(costAfterReturns) : null,
    grossMarginAfterReturns: hasCostRow ? round2(grossMarginAfterReturns) : null,
    marginPercentageAfterReturns:
      hasCostRow && costedNet > 0
        ? round2((grossMarginAfterReturns / costedNet) * 100)
        : null,
  };
}
