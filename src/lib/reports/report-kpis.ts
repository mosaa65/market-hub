/**
 * بطاقات المؤشرات أعلى التقرير — منطق صِرف قابل للاختبار.
 *
 * تُبنى من إجماليات الخادم (metrics) للفترة الحالية وفترة المقارنة، فتطابق
 * أرقامها تذييل الجدول وقيود اليومية. القيمة المجهولة (تكلفة غير محسوبة)
 * تبقى null ولا تُعرض صفرًا ولا يُحسب لها اتجاه.
 */
export type ReportKpiKind = "money" | "count" | "percent";
export type ReportKpiTone = "primary" | "emerald" | "amber" | "violet" | "sky" | "rose";

export interface ReportKpi {
  key: string;
  label: string;
  kind: ReportKpiKind;
  tone: ReportKpiTone;
  value: number | null;
  previous: number | null;
  /** نسبة التغير %؛ null عند غياب المقارنة أو كون السابق صفرًا. */
  changePct: number | null;
  direction: "up" | "down" | "neutral";
  /** هل الاتجاه جيد للمنشأة (ارتفاع المبيعات جيد، ارتفاع الخصومات ليس جيدًا). */
  isPositive: boolean;
  hint?: string;
}

type Metrics = Record<string, unknown> | null | undefined;

interface KpiSpec {
  key: string;
  label: string;
  kind: ReportKpiKind;
  tone: ReportKpiTone;
  /** true: الارتفاع جيد. */
  higherIsBetter: boolean;
  requiresCost?: boolean;
}

const SALES: KpiSpec[] = [
  { key: "netSales", label: "صافي المبيعات", kind: "money", tone: "primary", higherIsBetter: true },
  { key: "invoiceCount", label: "عدد الفواتير", kind: "count", tone: "sky", higherIsBetter: true },
  {
    key: "itemDiscounts",
    label: "الخصومات",
    kind: "money",
    tone: "amber",
    higherIsBetter: false,
  },
  {
    key: "grossMargin",
    label: "مجمل الربح",
    kind: "money",
    tone: "emerald",
    higherIsBetter: true,
    requiresCost: true,
  },
  {
    key: "marginPercentage",
    label: "هامش الربح",
    kind: "percent",
    tone: "violet",
    higherIsBetter: true,
    requiresCost: true,
  },
];

const PURCHASES: KpiSpec[] = [
  {
    key: "netPurchases",
    label: "صافي المشتريات",
    kind: "money",
    tone: "primary",
    higherIsBetter: true,
  },
  { key: "invoiceCount", label: "عدد الفواتير", kind: "count", tone: "sky", higherIsBetter: true },
  {
    key: "additionalCosts",
    label: "مصاريف الشراء",
    kind: "money",
    tone: "amber",
    higherIsBetter: false,
  },
  {
    key: "inventoryCost",
    label: "تكلفة المخزون المحمّلة",
    kind: "money",
    tone: "emerald",
    higherIsBetter: true,
  },
];

/**
 * العملاء: الذمم والمحصّل ونسبة التحصيل والمتأخر تأتي من حسابات العملاء في الخادم (R4).
 * حتى يعيدها الخادم تُتخطى تلقائيًا ويبقى للتقرير بطاقات المبيعات.
 */
const CUSTOMERS: KpiSpec[] = [
  {
    key: "receivables",
    label: "الذمم المستحقة",
    kind: "money",
    tone: "primary",
    higherIsBetter: false,
  },
  { key: "collected", label: "المحصّل", kind: "money", tone: "emerald", higherIsBetter: true },
  {
    key: "collectionRate",
    label: "نسبة التحصيل",
    kind: "percent",
    tone: "violet",
    higherIsBetter: true,
  },
  { key: "overdueAmount", label: "المتأخر", kind: "money", tone: "rose", higherIsBetter: false },
  ...SALES,
];

/** الموردون: المستحق والمسدّد والمتأخر من حسابات الموردين في الخادم (R5). */
const SUPPLIERS: KpiSpec[] = [
  {
    key: "payables",
    label: "المستحق للموردين",
    kind: "money",
    tone: "primary",
    higherIsBetter: false,
  },
  { key: "paid", label: "المسدّد", kind: "money", tone: "emerald", higherIsBetter: true },
  { key: "overdueAmount", label: "المتأخر", kind: "money", tone: "rose", higherIsBetter: false },
  ...PURCHASES,
];

const CUSTOMER_SALES: KpiSpec[] = [
  { key: "customerCount", label: "عدد العملاء", kind: "count", tone: "sky", higherIsBetter: true },
  {
    key: "invoiceCount",
    label: "عدد الفواتير",
    kind: "count",
    tone: "primary",
    higherIsBetter: true,
  },
  {
    key: "netSalesAfterReturns",
    label: "الصافي بعد المرتجع",
    kind: "money",
    tone: "primary",
    higherIsBetter: true,
  },
  { key: "paidAmount", label: "المحصّل", kind: "money", tone: "emerald", higherIsBetter: true },
  { key: "remainingAmount", label: "المتبقي", kind: "money", tone: "rose", higherIsBetter: false },
  {
    key: "collectionRate",
    label: "نسبة التحصيل",
    kind: "percent",
    tone: "violet",
    higherIsBetter: true,
  },
  {
    key: "averageInvoice",
    label: "متوسط الفاتورة",
    kind: "money",
    tone: "sky",
    higherIsBetter: true,
  },
  {
    key: "salesReturns",
    label: "المرتجعات",
    kind: "money",
    tone: "amber",
    higherIsBetter: false,
  },
  {
    key: "grossMarginAfterReturns",
    label: "مجمل الربح",
    kind: "money",
    tone: "emerald",
    higherIsBetter: true,
    requiresCost: true,
  },
];

const SPECS = {
  sales: SALES,
  customer_sales: CUSTOMER_SALES,
  purchases: PURCHASES,
  customers: CUSTOMERS,
  suppliers: SUPPLIERS,
} as const;

export type ReportKpiDomain = keyof typeof SPECS;

/** مصدر الإجماليات في الخادم لكل مجال بطاقات. */
export function kpiSource(domain: ReportKpiDomain): "sales" | "purchases" {
  return domain === "sales" || domain === "customer_sales" || domain === "customers"
    ? "sales"
    : "purchases";
}

export function reportKpiDomain(definition: {
  id?: string;
  domain?: string;
  dataProviderId?: string;
}): ReportKpiDomain | null {
  if (definition.id === "rep-sales-customer") return "customer_sales";
  if (definition.domain === "suppliers") return "suppliers";
  if (definition.dataProviderId === "dp-purchase-register" || definition.domain === "purchases") {
    return "purchases";
  }
  if (definition.domain === "customers") return "customers";
  if (definition.domain === "sales") return "sales";
  // المخزون والرقابة: بطاقاتها من استجابة العارض نفسه (الاستثناءات وكشف الحركة).
  return null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function changeBetween(
  current: number | null,
  previous: number | null,
  higherIsBetter: boolean,
): Pick<ReportKpi, "changePct" | "direction" | "isPositive"> {
  if (current === null || previous === null) {
    return { changePct: null, direction: "neutral", isPositive: true };
  }
  const diff = current - previous;
  const direction = Math.abs(diff) < 0.005 ? "neutral" : diff > 0 ? "up" : "down";
  const changePct = previous === 0 ? null : Math.round((diff / Math.abs(previous)) * 1000) / 10;
  const isPositive = direction === "neutral" || (direction === "up") === higherIsBetter;
  return { changePct, direction, isPositive };
}

export function buildReportKpis(
  domain: ReportKpiDomain,
  current: Metrics,
  previous: Metrics,
  options: { canViewCost: boolean },
): ReportKpi[] {
  const specs = SPECS[domain];
  const out: ReportKpi[] = [];
  for (const spec of specs) {
    if (spec.requiresCost && !options.canViewCost) continue;
    const value = num(current?.[spec.key]);
    // مؤشر لا يعيده الخادم لهذا التقرير لا يُعرض أصلًا (مثل عدد الفواتير في بعض المصادر).
    if (current && !(spec.key in current)) continue;
    const prev = previous ? num(previous[spec.key]) : null;
    let hint: string | undefined;
    if (spec.requiresCost) {
      const uncosted = num(current?.uncostedLines) ?? 0;
      if (value === null) hint = "التكلفة غير محسوبة";
      else if (uncosted > 0) hint = `يستبعد ${uncosted} بندًا بلا تكلفة`;
    }
    out.push({
      key: spec.key,
      label: spec.label,
      kind: spec.kind,
      tone: spec.tone,
      value,
      previous: previous ? prev : null,
      ...changeBetween(value, previous ? prev : null, spec.higherIsBetter),
      hint,
    });
  }
  return out;
}
