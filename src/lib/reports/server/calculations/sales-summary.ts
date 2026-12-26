/**
 * حسابات الملخص اليومي ومقارنة الفترات (R7). دوال نقية تُختبر دون قاعدة بيانات.
 */
import { BUSINESS_UTC_OFFSET_MINUTES, round2 } from "../../rules";

type Num = number | null | undefined;

function dayOf(iso: string): string {
  return new Date(Date.parse(iso) + BUSINESS_UTC_OFFSET_MINUTES * 60_000)
    .toISOString()
    .slice(0, 10);
}

const num = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/**
 * النقدي والآجل من رؤوس الفواتير (الآجل = طريقة الدفع `credit`، وغيره فوري بأي وسيلة)،
 * والمحصّل من الديون = سندات القبض بتاريخ السند، والاسترداد يُطرح.
 * لا يُستخدم `paid` في رأس الفاتورة لأنه يتغير بالسداد اللاحق فيُكرر سندات القبض.
 */
export function summarizeDailySettlement(
  headers: Iterable<{ created_at: string; payment_method?: string | null; total?: unknown }>,
  receipts: Iterable<{ payment_date: string; amount?: unknown; transaction_type?: string | null }>,
) {
  const days = new Map<string, { cash: number; credit: number; collected: number }>();
  const get = (day: string) => {
    let entry = days.get(day);
    if (!entry) days.set(day, (entry = { cash: 0, credit: 0, collected: 0 }));
    return entry;
  };
  for (const header of headers) {
    const entry = get(dayOf(header.created_at));
    if (header.payment_method === "credit") entry.credit += num(header.total);
    else entry.cash += num(header.total);
  }
  for (const receipt of receipts) {
    const sign = receipt.transaction_type === "refund" ? -1 : 1;
    get(String(receipt.payment_date).slice(0, 10)).collected += sign * num(receipt.amount);
  }
  for (const entry of days.values()) {
    entry.cash = round2(entry.cash);
    entry.credit = round2(entry.credit);
    entry.collected = round2(entry.collected);
  }
  return days;
}

/** مؤشرات الفترة من إجماليات محرك المبيعات، مع متوسط الفاتورة بعد المرتجعات. */
export function periodMetrics(metrics: Record<string, Num>): Record<string, number | null> {
  const invoiceCount = num(metrics.invoiceCount);
  const netAfter = metrics.netSalesAfterReturns ?? metrics.netSales ?? 0;
  return {
    ...(metrics as Record<string, number | null>),
    invoiceCount,
    averageInvoice: invoiceCount ? round2(num(netAfter) / invoiceCount) : null,
  };
}

export const PERIOD_METRIC_LABELS: Record<
  string,
  { labelAr: string; format: "money" | "quantity" | "percentage" | "integer" }
> = {
  netSalesAfterReturns: { labelAr: "صافي المبيعات بعد المرتجع", format: "money" },
  netSales: { labelAr: "صافي المبيعات قبل المرتجع", format: "money" },
  grossSales: { labelAr: "إجمالي المبيعات قبل الخصم", format: "money" },
  itemDiscounts: { labelAr: "الخصومات", format: "money" },
  salesReturns: { labelAr: "المرتجعات", format: "money" },
  invoiceCount: { labelAr: "عدد الفواتير", format: "integer" },
  averageInvoice: { labelAr: "متوسط الفاتورة", format: "money" },
  totalQuantity: { labelAr: "الكمية المباعة", format: "quantity" },
  totalTax: { labelAr: "الضريبة", format: "money" },
  totalCost: { labelAr: "إجمالي التكلفة", format: "money" },
  costAfterReturns: { labelAr: "التكلفة بعد المرتجع", format: "money" },
  grossMargin: { labelAr: "مجمل الربح قبل المرتجع", format: "money" },
  grossMarginAfterReturns: { labelAr: "مجمل الربح", format: "money" },
  marginPercentage: { labelAr: "نسبة الهامش قبل المرتجع", format: "percentage" },
  marginPercentageAfterReturns: { labelAr: "نسبة الهامش", format: "percentage" },
};

/** الفرق ونسبة التغير؛ النسبة فارغة إذا كانت القيمة السابقة صفراً أو غير محسوبة. */
export function comparePeriodMetric(key: string, current: Num, previous: Num) {
  const info = PERIOD_METRIC_LABELS[key] ?? { labelAr: "مؤشر", format: "money" as const };
  const currentValue = current == null ? null : num(current);
  const previousValue = previous == null ? null : num(previous);
  const absoluteDelta =
    currentValue === null || previousValue === null ? null : round2(currentValue - previousValue);
  // الفرق في نسبة مئوية يُعرض بالنقاط، ونسبة التغير عليه مضللة فلا تُحسب.
  const percentChange =
    absoluteDelta === null || !previousValue || info.format === "percentage"
      ? null
      : round2((absoluteDelta / Math.abs(previousValue)) * 100);
  return {
    metricKey: key,
    metricLabelAr: info.labelAr,
    format: info.format,
    currentValue,
    previousValue,
    absoluteDelta,
    percentChange,
  };
}
