import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CalendarRange } from "lucide-react";
import type { ReportColumnDefinition, ReportDefinition } from "@/lib/reports/types";
import { executeComparisonReport } from "@/lib/reports/report-execution.functions";
import { formatAmountNumber } from "@/lib/format-preferences";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import type { ReportKpi, ReportKpiKind } from "@/lib/reports/report-kpis";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { ReportKpiCards } from "../shared/report-kpi-cards";

const METRIC_KEYS = [
  "netSales",
  "grossSales",
  "itemDiscounts",
  "invoiceCount",
  "totalQuantity",
  "totalCost",
  "grossMargin",
  "marginPercentage",
];
const KPI_KEYS = ["netSales", "invoiceCount", "grossMargin", "marginPercentage"];
const CHART_KEYS = new Set(["netSales", "grossSales", "itemDiscounts", "totalCost", "grossMargin"]);

interface ComparisonRow {
  metricKey: string;
  metricLabelAr: string;
  format: "money" | "quantity" | "percentage" | "integer";
  currentValue: number | null;
  previousValue: number | null;
  absoluteDelta: number | null;
  percentChange: number | null;
}

const KIND: Record<ComparisonRow["format"], ReportKpiKind> = {
  money: "money",
  quantity: "count",
  percentage: "percent",
  integer: "count",
};

function columnsFor(): ReportColumnDefinition[] {
  const base = { defaultVisible: true, align: "left" as const };
  return [
    {
      key: "label",
      labelAr: "المؤشر",
      labelEn: "",
      dataType: "text",
      essential: true,
      defaultVisible: true,
      align: "right",
    },
    {
      key: "current",
      labelAr: "الفترة الحالية",
      labelEn: "",
      dataType: "text",
      essential: true,
      ...base,
    },
    { key: "previous", labelAr: "فترة المقارنة", labelEn: "", dataType: "text", ...base },
    { key: "delta", labelAr: "الفرق", labelEn: "", dataType: "text", ...base },
    { key: "change", labelAr: "نسبة التغير", labelEn: "", dataType: "text", ...base },
  ];
}

/** مقارنة المبيعات بفترة سابقة: كل القيم والفروق تأتي من الخادم، والواجهة تنسّقها فقط. */
export function PeriodComparisonTemplate({ definition }: { definition: ReportDefinition }) {
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { state, filters } = useReportUrlState();
  const comparisonMode = state.compare === "last_year" ? "previous_year" : "previous_period";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [comparisons, setComparisons] = useState<ComparisonRow[]>([]);
  const [period, setPeriod] = useState<Record<string, string | null>>({});
  const [reloadKey, setReloadKey] = useState(0);
  const hasPeriod = Boolean(state.from && state.to);

  useEffect(() => {
    if (!hasPeriod) {
      setComparisons([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    executeComparisonReport({
      data: {
        reportId: definition.id,
        filters,
        metricKey: "netSales",
        metricKeys: METRIC_KEYS,
        comparisonMode,
      },
    })
      .then((result: any) => {
        if (!active) return;
        setComparisons(result?.comparisons ?? []);
        setPeriod(result?.period ?? {});
      })
      .catch((err: Error) => {
        if (!active) return;
        setComparisons([]);
        setError(err?.message || "تعذر تحميل المقارنة");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [definition.id, filters, comparisonMode, hasPeriod, reloadKey]);

  const format = (value: number | null, row: ComparisonRow) => {
    if (value === null) return "—";
    if (row.format === "percentage") return `${formatAmountNumber(value)}%`;
    if (row.format === "money") return `${formatAmountNumber(value)} ${currencySymbol}`;
    return formatAmountNumber(value);
  };

  const tableRows = comparisons.map((row) => ({
    id: row.metricKey,
    label: row.metricLabelAr,
    current: format(row.currentValue, row),
    previous: format(row.previousValue, row),
    delta:
      row.absoluteDelta === null
        ? "—"
        : `${row.absoluteDelta > 0 ? "+" : ""}${format(row.absoluteDelta, row)}`,
    change:
      row.percentChange === null
        ? "—"
        : `${row.percentChange > 0 ? "+" : ""}${formatAmountNumber(row.percentChange)}%`,
  }));

  const kpis: ReportKpi[] = comparisons
    .filter((row) => KPI_KEYS.includes(row.metricKey))
    .map((row) => ({
      key: row.metricKey,
      label: row.metricLabelAr,
      kind: KIND[row.format],
      tone: "primary",
      value: row.currentValue,
      previous: row.previousValue,
      changePct: row.percentChange,
      direction:
        row.percentChange === null
          ? "neutral"
          : row.percentChange > 0
            ? "up"
            : row.percentChange < 0
              ? "down"
              : "neutral",
      isPositive:
        row.metricKey === "itemDiscounts" || row.metricKey === "totalCost"
          ? (row.percentChange ?? 0) <= 0
          : (row.percentChange ?? 0) >= 0,
    }));

  const chartRows = comparisons
    .filter((row) => CHART_KEYS.has(row.metricKey))
    .map((row) => ({
      name: row.metricLabelAr,
      current: row.currentValue,
      previous: row.previousValue,
    }));

  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition: { ...definition, columns: columnsFor() },
      rows: tableRows,
      metrics: {},
      appliedFilters: filters,
      currencySymbol,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [definition, comparisons, filters, currencySymbol],
  );

  const previousLabel =
    period.previousStartDate && period.previousEndDate
      ? `${period.previousStartDate} — ${period.previousEndDate}`
      : null;

  return (
    <ReportLayout
      definition={definition}
      companyName={companyName}
      kpis={
        hasPeriod ? (
          <ReportKpiCards
            kpis={kpis}
            currencySymbol={currencySymbol}
            loading={loading && !comparisons.length}
          />
        ) : null
      }
      exportPayload={exportPayload}
      toolbar={{
        filterSet: "sales",
        showCompare: true,
        showSearch: false,
        loading,
        columns: columnsFor(),
        columnVisibility: {},
        onChangeVisibility: () => undefined,
        onResetVisibility: () => undefined,
        visibleColumnsCount: columnsFor().length,
      }}
    >
      {!hasPeriod ? (
        <ReportEmptyState
          icon={<CalendarRange className="h-6 w-6" />}
          title="اختر فترة للمقارنة"
          description="حدّد تاريخ البداية والنهاية، ثم اختر المقارنة بالفترة السابقة أو بنفس الفترة من العام الماضي."
        />
      ) : error ? (
        <ReportErrorState error={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {previousLabel ? (
            <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
              فترة المقارنة: <span className="font-semibold text-foreground">{previousLabel}</span>
            </p>
          ) : null}
          {chartRows.length ? (
            <div className="h-56 shrink-0 border-b border-border px-2 pt-3" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRows} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="hsl(var(--border))"
                  />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => formatAmountNumber(v)}
                    width={64}
                  />
                  <Tooltip
                    formatter={(value: number) => `${formatAmountNumber(value)} ${currencySymbol}`}
                  />
                  <Legend />
                  <Bar
                    name="الفترة الحالية"
                    dataKey="current"
                    fill="hsl(var(--primary))"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    name="فترة المقارنة"
                    dataKey="previous"
                    fill="hsl(var(--muted-foreground) / 0.45)"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
          <ReportDataTable
            columns={columnsFor()}
            rows={tableRows}
            loading={loading}
            currencySymbol={currencySymbol}
          />
        </div>
      )}
    </ReportLayout>
  );
}
