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

export type ReportKpiDomain = "sales" | "purchases";

export function reportKpiDomain(definition: {
  domain?: string;
  dataProviderId?: string;
}): ReportKpiDomain | null {
  if (
    definition.dataProviderId === "dp-purchase-register" ||
    definition.domain === "purchases" ||
    definition.domain === "suppliers"
  ) {
    return "purchases";
  }
  if (definition.domain === "sales" || definition.domain === "customers") return "sales";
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
  const specs = domain === "sales" ? SALES : PURCHASES;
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
