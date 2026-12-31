import { withCurrencySymbol } from "@/lib/format";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useReportQuery } from "../shared/use-report-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarDays, Receipt, TrendingUp, Wallet } from "lucide-react";
import type { ReportDefinition } from "@/lib/reports/types";
import { executeSalesDailySummaryReport } from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import { formatAmountNumber } from "@/lib/format-preferences";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { loadAllReportPages } from "@/lib/reports/load-all-pages";
import type { ReportKpi } from "@/lib/reports/report-kpis";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { ReportKpiCards } from "../shared/report-kpi-cards";

const KPI_SPECS = [
  {
    key: "netSalesAfterReturns",
    label: "صافي المبيعات",
    kind: "money",
    tone: "primary",
    icon: <Wallet />,
  },
  { key: "invoiceCount", label: "عدد الفواتير", kind: "count", tone: "sky", icon: <Receipt /> },
  {
    key: "averageDailySales",
    label: "متوسط اليوم",
    kind: "money",
    tone: "violet",
    icon: <CalendarDays />,
  },
  {
    key: "grossMarginAfterReturns",
    label: "مجمل الربح",
    kind: "money",
    tone: "emerald",
    icon: <TrendingUp />,
  },
  {
    key: "bestDayNetSales",
    label: "أفضل يوم",
    kind: "money",
    tone: "violet",
    icon: <CalendarDays />,
  },
] as const;

/** الملخص اليومي: صف لكل يوم عمل بإجماليات محسوبة على الخادم، ورسم لصافي مبيعات الأيام المعروضة. */
export function DailySummaryTemplate({ definition }: { definition: ReportDefinition }) {
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { filters, resetFilters, state } = useReportUrlState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(31);
  const [sortField, setSortField] = useState(definition.defaultSortField || "business_date");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(definition.defaultSortOrder || "desc");

  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, definition.columns),
    [definition.id, definition.columns],
  );
  const [columnVisibility, setColumnVisibility] = useState(() => defaultVisibility(columnRegistry));
  const canViewCost = useCanViewReportCost();
  const visibleColumns = useMemo(
    () =>
      definition.columns.filter(
        (c) =>
          columnVisibility[c.key] !== false &&
          !shouldHideCostColumn(definition, c.key, canViewCost),
      ),
    [definition, columnVisibility, canViewCost],
  );

  const request = useMemo(
    () => ({
      reportId: definition.id,
      filters,
      pagination: { page, pageSize },
      sort: { field: sortField, order: sortOrder },
    }),
    [definition.id, filters, page, pageSize, sortField, sortOrder],
  );
  const { rows, metrics, totalRowCount, loading, error, refetch } = useReportQuery({
    definition,
    kind: "daily-summary",
    request,
    errorMessage: "تعذر تحميل الملخص اليومي",
    fetcher: (data) => executeSalesDailySummaryReport({ data }),
  });

  const kpis: ReportKpi[] = KPI_SPECS.filter(
    (spec) => spec.key !== "grossMarginAfterReturns" || canViewCost,
  ).map((spec) => ({
    key: spec.key,
    label: spec.label,
    kind: spec.kind,
    tone: spec.tone,
    value: typeof metrics[spec.key] === "number" ? (metrics[spec.key] as number) : null,
    previous: null,
    changePct: null,
    direction: "neutral",
    isPositive: true,
  }));
  const icons = Object.fromEntries(KPI_SPECS.map((spec) => [spec.key, spec.icon]));
  const chartRows = useMemo(
    () =>
      [...rows]
        .sort((a, b) => String(a.business_date).localeCompare(String(b.business_date)))
        .map((row) => ({ day: String(row.business_date).slice(5), value: row.net_after_returns })),
    [rows],
  );

  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition,
      rows,
      metrics,
      appliedFilters: filters,
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    }),
    [definition, rows, metrics, filters, currencySymbol, visibleColumns],
  );
  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    const full = await loadAllReportPages((pagination) =>
      executeSalesDailySummaryReport({ data: { ...request, pagination } }),
    );
    return { ...exportPayload, rows: full.rows, metrics: full.metrics || metrics };
  }, [request, exportPayload, metrics]);

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;

  return (
    <ReportLayout
      definition={definition}
      companyName={companyName}
      kpis={
        <ReportKpiCards
          kpis={kpis}
          icons={icons}
          currencySymbol={currencySymbol}
          loading={loading && !rows.length}
        />
      }
      exportPayload={exportPayload}
      loadFullExportPayload={loadFullExportPayload}
      toolbar={{
        filterSet: "sales",
        showCompare: false,
        searchPlaceholder: "رقم الفاتورة أو الصنف...",
        loading,
        columns: definition.columns,
        columnVisibility,
        onChangeVisibility: setColumnVisibility,
        onResetVisibility: () => setColumnVisibility(defaultVisibility(columnRegistry)),
        visibleColumnsCount: visibleColumns.length,
      }}
      footer={
        totalRowCount > 0 ? (
          <ReportPagination
            page={page}
            pageSize={pageSize}
            totalPages={totalPages}
            totalRowCount={totalRowCount}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        ) : null
      }
    >
      {error ? (
        <ReportErrorState error={error} onRetry={refetch} />
      ) : rows.length === 0 && !loading ? (
        <ReportEmptyState
          title="لا توجد مبيعات في الفترة"
          description="غيّر الفترة أو الفلاتر لعرض أيام فيها مبيعات."
          onResetFilters={state.search || state.paymentMethods.length ? resetFilters : undefined}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {chartRows.length > 1 ? (
            <div className="h-48 shrink-0 border-b border-border px-2 pt-3" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRows} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="hsl(var(--border))"
                  />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => formatAmountNumber(v)}
                    width={60}
                  />
                  <Tooltip
                    formatter={(value: number) => [
                      `${withCurrencySymbol(formatAmountNumber(value), currencySymbol)}`,
                      "صافي المبيعات",
                    ]}
                  />
                  <Bar dataKey="value" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : null}
          <ReportDataTable
            columns={visibleColumns}
            rows={rows}
            loading={loading}
            totals={metrics}
            totalRowCount={totalRowCount}
            sortField={sortField}
            sortOrder={sortOrder}
            onSort={(field) => {
              if (sortField === field) setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
              else {
                setSortField(field);
                setSortOrder("desc");
              }
            }}
            currencySymbol={currencySymbol}
          />
        </div>
      )}
    </ReportLayout>
  );
}
