import { useState, useMemo, useEffect, useCallback } from "react";
import { useReportQuery } from "../shared/use-report-query";
import type { ReportDefinition, ReportViewTemplateType } from "@/lib/reports/types";
import { getReportDataProvider } from "@/lib/reports/data-providers/registry";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportKpiSection } from "../shared/report-kpi-cards";
import { isPurchasesReport } from "../shared/report-dimension";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { loadAllReportPages } from "@/lib/reports/load-all-pages";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";

interface DetailedTableTemplateProps {
  definition: ReportDefinition;
  currentView?: ReportViewTemplateType;
  onViewChange?: (view: ReportViewTemplateType) => void;
  isCustomMultiMethod?: boolean;
}

export function DetailedTableTemplate({
  definition,
  currentView = "detailed_table",
  onViewChange,
}: DetailedTableTemplateProps) {
  const { companyName, currencySymbol } = useReportCompanyInfo();

  // الفترة والفلاتر محفوظة في الرابط ومشتركة بين الجدول والتجميع والرسم.
  const { filters, resetFilters } = useReportUrlState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortField, setSortField] = useState(definition.defaultSortField || "created_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(definition.defaultSortOrder || "desc");

  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, definition.columns),
    [definition.id, definition.columns],
  );

  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() =>
    defaultVisibility(columnRegistry),
  );

  // تحديث الأعمدة عند تغيير التقرير
  useEffect(() => {
    setColumnVisibility(
      defaultVisibility(createReportColumnRegistry(definition.id, definition.columns)),
    );
  }, [definition.id]);

  const dataProvider = useMemo(
    () => getReportDataProvider(definition.dataProviderId),
    [definition.dataProviderId],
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
    kind: "detailed",
    request,
    fetcher: (req) => dataProvider.execute(req),
  });

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;

  function handleSort(field: string) {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
  }

  const canViewCost = useCanViewReportCost();
  const visibleColumns = useMemo(() => {
    return definition.columns.filter(
      (c) =>
        columnVisibility[c.key] !== false && !shouldHideCostColumn(definition, c.key, canViewCost),
    );
  }, [definition, columnVisibility, canViewCost]);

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

  const costBasisNotice =
    typeof metrics.uncostedLines === "number" && typeof metrics.costedLines === "number"
      ? metrics.uncostedLines === 0
        ? "ACTUAL"
        : metrics.costedLines === 0
          ? "REFERENCE_ONLY"
          : "MIXED"
      : definition.costBasisNotice;

  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    const full = await loadAllReportPages((pagination) =>
      dataProvider.execute({ ...request, pagination }),
    );
    return { ...exportPayload, rows: full.rows, metrics: full.metrics || metrics };
  }, [dataProvider, request, exportPayload, metrics]);

  return (
    <ReportLayout
      definition={definition}
      companyName={companyName}
      costBasisNotice={costBasisNotice}
      uncostedLines={metrics.uncostedLines ?? undefined}
      kpis={<ReportKpiSection definition={definition} currencySymbol={currencySymbol} serverMetrics={metrics} />}
      exportPayload={exportPayload}
      loadFullExportPayload={loadFullExportPayload}
      toolbar={{
        filterSet: isPurchasesReport(definition) ? "purchases" : "sales",
        loading,
        columns: definition.columns,
        columnVisibility,
        onChangeVisibility: setColumnVisibility,
        onResetVisibility: () => setColumnVisibility(defaultVisibility(columnRegistry)),
        visibleColumnsCount: visibleColumns.length,
        currentView,
        onViewChange,
      }}
      footer={
        totalRowCount > 0 ? (
          <ReportPagination
            page={page}
            pageSize={pageSize}
            totalPages={totalPages}
            totalRowCount={totalRowCount}
            onPageChange={setPage}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize);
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
          onResetFilters={resetFilters}
          context={{
            hasAnyFilters: Object.keys(filters).some((k) => Boolean(filters[k])),
            hasRequiredFilter: true,
          }}
        />
      ) : (
        <ReportDataTable
          drillFrom={definition}
          totals={metrics}
          totalRowCount={totalRowCount}
          columns={visibleColumns}
          rows={rows}
          loading={loading}
          sortField={sortField}
          sortOrder={sortOrder}
          onSort={handleSort}
          currencySymbol={currencySymbol}
        />
      )}
    </ReportLayout>
  );
}
