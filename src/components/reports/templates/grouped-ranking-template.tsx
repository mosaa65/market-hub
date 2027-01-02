import { useState, useMemo, useEffect, useCallback } from "react";
import { useReportQuery } from "../shared/use-report-query";
import type {
  ReportColumnDefinition,
  ReportDefinition,
  ReportViewTemplateType,
} from "@/lib/reports/types";
import {
  executeSalesGroupedReport,
  executePurchasesGroupedReport,
} from "@/lib/reports/report-execution.functions";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportKpiSection } from "../shared/report-kpi-cards";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { loadAllReportPages } from "@/lib/reports/load-all-pages";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import {
  getDomainDimensions,
  type ReportDimensionKey,
} from "@/lib/reports/registry/groupby-registry";
import { isPurchasesReport, resolveFixedDimension } from "../shared/report-dimension";

interface GroupedRankingTemplateProps {
  definition: ReportDefinition;
  currentView?: ReportViewTemplateType;
  onViewChange?: (view: ReportViewTemplateType) => void;
  isCustomMultiMethod?: boolean;
}

export function GroupedRankingTemplate({
  definition,
  currentView = "grouped",
  onViewChange,
}: GroupedRankingTemplateProps) {
  const { companyName, currencySymbol } = useReportCompanyInfo();

  // الفترة والفلاتر محفوظة في الرابط ومشتركة بين الجدول والتجميع والرسم.
  const { filters, resetFilters } = useReportUrlState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortField, setSortField] = useState(definition.defaultSortField || "net_sales");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(definition.defaultSortOrder || "desc");

  // التجميع ثابت من تعريف التقرير؛ لا يختار المستخدم أبعادًا.
  const fixedDimension = useMemo(() => resolveFixedDimension(definition), [definition]);
  const selectedDimensions = useMemo<ReportDimensionKey[]>(
    () => [fixedDimension],
    [fixedDimension],
  );

  // حساب الأعمدة الديناميكية: أعمدة الأبعاد المختارة أولاً، ثم أعمدة المؤشرات والحسابات
  const computedColumns = useMemo<ReportColumnDefinition[]>(() => {
    const domainDimensions = getDomainDimensions(definition.domain || "sales");
    const activeDimensionConfigs = domainDimensions.filter((d) =>
      selectedDimensions.includes(d.key),
    );
    const dimensionColumns = activeDimensionConfigs.flatMap((d) => d.columns);

    // استخراج أعمدة المقاييس الحسابية من تعريف التقرير
    const metricColumns = definition.columns.filter(
      (col) =>
        ![
          "customer_name",
          "product_name",
          "sku",
          "payment_method_name",
          "branch_name",
          "warehouse_name",
          "supplier_name",
        ].includes(col.key),
    );

    return [...dimensionColumns, ...metricColumns];
  }, [definition.columns, definition.domain, selectedDimensions]);

  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, computedColumns),
    [definition.id, computedColumns],
  );

  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() =>
    defaultVisibility(columnRegistry),
  );

  // تحديث رؤية الأعمدة عند تغير الأعمدة المجمعة
  useEffect(() => {
    setColumnVisibility((prev) => {
      const next = defaultVisibility(columnRegistry);
      return { ...next, ...prev };
    });
  }, [columnRegistry]);

  const request = useMemo(
    () => ({
      reportId: definition.id,
      filters,
      pagination: { page, pageSize },
      sort: { field: sortField, order: sortOrder },
      dimensions: selectedDimensions,
    }),
    [definition.id, filters, page, pageSize, sortField, sortOrder, selectedDimensions],
  );
  const { data, rows, metrics, totalRowCount, loading, error, refetch } = useReportQuery({
    definition,
    kind: "grouped",
    request,
    errorMessage: "حدث خطأ أثناء تحميل بيانات التقرير التجميعي",
    fetcher: (req) =>
      isPurchasesReport(definition)
        ? executePurchasesGroupedReport({
            data: {
              ...req,
              dimensions: req.dimensions as Array<
                "supplier" | "product" | "warehouse" | "payment_method"
              >,
            },
          })
        : executeSalesGroupedReport({
            data: {
              ...req,
              dimensions: req.dimensions as Array<
                "product" | "customer" | "branch" | "warehouse" | "payment_method"
              >,
            },
          }),
  });
  const costBasisNotice =
    (data.costBasisNotice as "ACTUAL" | "REFERENCE_ONLY" | "MIXED" | undefined) ?? "ACTUAL";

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
    return computedColumns.filter(
      (c) =>
        columnVisibility[c.key] !== false && !shouldHideCostColumn(definition, c.key, canViewCost),
    );
  }, [computedColumns, columnVisibility, definition, canViewCost]);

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
      isPurchasesReport(definition)
        ? executePurchasesGroupedReport({
            data: {
              ...request,
              pagination,
              dimensions: request.dimensions as Array<
                "supplier" | "product" | "warehouse" | "payment_method"
              >,
            },
          })
        : executeSalesGroupedReport({
            data: {
              ...request,
              pagination,
              dimensions: request.dimensions as Array<
                "product" | "customer" | "branch" | "warehouse" | "payment_method"
              >,
            },
          }),
    );
    return { ...exportPayload, rows: full.rows, metrics: full.metrics || metrics };
  }, [definition, request, exportPayload, metrics]);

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
        filterSet:
          definition.id === "rep-sales-customer"
            ? "sales_by_customer"
            : isPurchasesReport(definition)
              ? "purchases"
              : "sales",
        searchPlaceholder:
          definition.id === "rep-sales-customer"
            ? "ابحث باسم العميل أو رقم الهاتف..."
            : "بحث بالاسم...",
        loading,
        columns: computedColumns,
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
