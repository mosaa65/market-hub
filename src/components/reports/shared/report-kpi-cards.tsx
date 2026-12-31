import { withCurrencySymbol } from "@/lib/format";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BadgePercent,
  Coins,
  FileText,
  Package,
  PackageCheck,
  PackageOpen,
  TicketPercent,
  Activity,
  TrendingUp,
  Users,
  RotateCcw,
  Wallet,
} from "lucide-react";
import { DashboardStatCard } from "@/components/dashboard/dashboard-sections";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { compareModeLabel, type ReportCompareMode } from "@/lib/reports/report-period";
import type { ReportKpi } from "@/lib/reports/report-kpis";
import type { ReportDefinition } from "@/lib/reports/types";
import { useReportKpis } from "./use-report-kpis";

const KPI_ICONS: Record<string, React.ReactNode> = {
  customerCount: <Users />,
  netSales: <Coins />,
  netSalesAfterReturns: <Coins />,
  paidAmount: <Wallet />,
  remainingAmount: <Coins />,
  collectionRate: <BadgePercent />,
  averageInvoice: <FileText />,
  salesReturns: <RotateCcw />,
  grossMarginAfterReturns: <TrendingUp />,
  netPurchases: <Coins />,
  invoiceCount: <FileText />,
  itemDiscounts: <TicketPercent />,
  grossMargin: <TrendingUp />,
  marginPercentage: <BadgePercent />,
  additionalCosts: <TicketPercent />,
  inventoryCost: <Package />,
  openingBalance: <PackageOpen />,
  totalInbound: <ArrowDownToLine />,
  totalOutbound: <ArrowUpFromLine />,
  netMovement: <Activity />,
  closingBalance: <PackageCheck />,
  totalInboundValue: <Wallet />,
  totalOutboundValue: <Coins />,
  closingInventoryValue: <Package />,
};

export function formatKpi(kpi: Pick<ReportKpi, "value" | "kind">, currency: string): string {
  if (kpi.value === null) return "—";
  if (kpi.kind === "count") return toSystemDigits(String(Math.round(kpi.value)));
  if (kpi.kind === "percent") return `${toSystemDigits(kpi.value.toFixed(1))}%`;
  return `${withCurrencySymbol(formatAmountNumber(kpi.value), currency)}`.trim();
}

interface ReportKpiCardsProps {
  kpis: ReportKpi[];
  currencySymbol: string;
  loading?: boolean;
  /** فترة المقارنة مفعّلة (تُعرض قيمة السابقة واتجاه التغير). */
  comparing?: boolean;
  compare?: ReportCompareMode;
  icons?: Record<string, React.ReactNode>;
  /** تنسيق بديل للقيمة (الكميات بوحدتها مثلًا). */
  formatValue?: (kpi: ReportKpi) => string;
}

/** صف بطاقات المؤشرات أعلى التقرير. يتمرر مع الصفحة ولا يلتصق. */
export function ReportKpiCards({
  kpis,
  currencySymbol,
  loading,
  comparing = false,
  compare = "none",
  icons = KPI_ICONS,
  formatValue,
}: ReportKpiCardsProps) {
  if (!kpis.length) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
      {kpis.map((kpi) => (
        <DashboardStatCard
          key={kpi.key}
          title={kpi.label}
          value={formatValue ? formatValue(kpi) : formatKpi(kpi, currencySymbol)}
          subtitle={
            kpi.hint ??
            (comparing && kpi.previous !== null
              ? `${compareModeLabel(compare)}: ${formatKpi(
                  { ...kpi, value: kpi.previous },
                  currencySymbol,
                )}`
              : undefined)
          }
          icon={icons[kpi.key]}
          tone={kpi.tone}
          loading={loading}
          trend={
            comparing && kpi.direction !== "neutral"
              ? {
                  value:
                    kpi.changePct === null
                      ? kpi.direction === "up"
                        ? "جديد"
                        : "—"
                      : `${toSystemDigits(Math.abs(kpi.changePct).toFixed(1))}%`,
                  direction: kpi.direction,
                  isPositive: kpi.isPositive,
                  label: `عن ${compareModeLabel(compare)}`,
                }
              : undefined
          }
        />
      ))}
    </div>
  );
}

/** بطاقات مؤشرات تقرير المبيعات أو المشتريات كما يحسبها الخادم للفترة الحالية والمقارنة. */
export function ReportKpiSection({
  definition,
  currencySymbol,
  serverMetrics,
}: {
  definition: ReportDefinition;
  currencySymbol: string;
  serverMetrics?: Record<string, unknown> | null;
}) {
  const { kpis, loading, hasCurrent, compareRange, compare } = useReportKpis(
    definition,
    serverMetrics,
  );
  return (
    <ReportKpiCards
      kpis={kpis}
      currencySymbol={currencySymbol}
      loading={loading && !hasCurrent}
      comparing={Boolean(compareRange)}
      compare={compare}
    />
  );
}
