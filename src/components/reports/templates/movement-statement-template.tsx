import { useEffect, useMemo, useState } from "react";
import { useReportQuery } from "../shared/use-report-query";
import { PackageSearch } from "lucide-react";
import type { ReportDefinition } from "@/lib/reports/types";
import { executeInventoryMovementsReport } from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { formatAmountNumber } from "@/lib/format-preferences";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportDataTable, type ReportEdgeRow } from "../shared/report-data-table";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { ReportKpiCards } from "../shared/report-kpi-cards";
import type { ReportKpi } from "@/lib/reports/report-kpis";

type Metrics = {
  openingBalance?: number;
  totalInbound?: number;
  totalOutbound?: number;
  closingBalance?: number;
};

function quantityKpi(
  key: string,
  label: string,
  value: number | undefined,
  tone: ReportKpi["tone"],
): ReportKpi {
  return {
    key,
    label,
    value: value ?? null,
    previous: null,
    changePct: null,
    direction: "neutral",
    isPositive: true,
    kind: "count",
    tone,
  };
}

/**
 * كشف حركة الصنف (بطاقة الصنف): رصيد أول المدة، ثم الحركات بالرصيد المتراكم
 * كما يحسبه الخادم، ثم رصيد آخر المدة. الصنف إلزامي؛ المستودع اختياري.
 */
export function MovementStatementTemplate({ definition }: { definition: ReportDefinition }) {
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { state, filters, update } = useReportUrlState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const productId = state.productIds.length === 1 ? state.productIds[0] : null;
  const warehouseId = state.warehouseIds.length === 1 ? state.warehouseIds[0] : undefined;
  const tooManyProducts = state.productIds.length > 1;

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
    () =>
      productId
        ? {
            reportId: definition.id,
            filters: {
              startDate: filters.startDate as string | undefined,
              endDate: filters.endDate as string | undefined,
              search: filters.search as string | undefined,
              productId,
              warehouseId,
            },
            pagination: { page, pageSize },
          }
        : null,
    [definition.id, filters, productId, warehouseId, page, pageSize],
  );

  const query = useReportQuery({
    definition,
    kind: "movement-statement",
    request,
    enabled: Boolean(request),
    errorMessage: "تعذر تحميل كشف حركة الصنف",
    fetcher: (data) => executeInventoryMovementsReport({ data: data! }),
  });
  const { loading, error, refetch } = query;
  // بلا صنف مختار لا نعرض بيانات صنف سابق محفوظة كبيانات مؤقتة.
  const rows = useMemo(() => (request ? query.rows : []), [request, query.rows]);
  const metrics = useMemo(
    () => (request ? query.metrics : {}) as Metrics,
    [request, query.metrics],
  );
  const totalRowCount = request ? query.totalRowCount : 0;

  useEffect(() => setPage(1), [productId, warehouseId, filters]);

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;
  const leadingRows: ReportEdgeRow[] =
    page === 1 && metrics.openingBalance !== undefined
      ? [
          {
            key: "opening",
            label: "رصيد أول المدة",
            values: { running_balance: metrics.openingBalance },
          },
        ]
      : [];
  const trailingRows: ReportEdgeRow[] =
    page === totalPages && metrics.closingBalance !== undefined
      ? [
          {
            key: "closing",
            label: "رصيد آخر المدة",
            values: {
              inbound_quantity: metrics.totalInbound,
              outbound_quantity: metrics.totalOutbound,
              running_balance: metrics.closingBalance,
            },
          },
        ]
      : [];

  const kpis = productId
    ? [
        quantityKpi("openingBalance", "رصيد أول المدة", metrics.openingBalance, "primary"),
        quantityKpi("totalInbound", "إجمالي الوارد", metrics.totalInbound, "emerald"),
        quantityKpi("totalOutbound", "إجمالي الصادر", metrics.totalOutbound, "rose"),
        quantityKpi("closingBalance", "رصيد آخر المدة", metrics.closingBalance, "sky"),
      ]
    : [];

  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition,
      rows,
      metrics: metrics as Record<string, number>,
      appliedFilters: filters,
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    }),
    [definition, rows, metrics, filters, currencySymbol, visibleColumns],
  );

  const unit = rows[0]?.base_uom_name_ar as string | undefined;
  const formatQuantity = (value: number | null) =>
    value === null ? "—" : `${formatAmountNumber(value)}${unit ? ` ${unit}` : ""}`;

  return (
    <ReportLayout
      definition={definition}
      companyName={companyName}
      kpis={
        kpis.length ? (
          <ReportKpiCards
            kpis={kpis}
            currencySymbol=""
            loading={loading && !rows.length}
            formatValue={(kpi) => formatQuantity(kpi.value)}
          />
        ) : null
      }
      exportPayload={productId ? exportPayload : undefined}
      toolbar={{
        filterSet: "inventory",
        searchPlaceholder: "المرجع أو الملاحظة...",
        showCompare: false,
        loading,
        columns: definition.columns,
        columnVisibility,
        onChangeVisibility: setColumnVisibility,
        onResetVisibility: () => setColumnVisibility(defaultVisibility(columnRegistry)),
        visibleColumnsCount: visibleColumns.length,
      }}
      footer={
        productId && totalRowCount > 0 ? (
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
      {!productId ? (
        <ReportEmptyState
          icon={<PackageSearch className="size-6" />}
          title={tooManyProducts ? "اختر صنفًا واحدًا فقط" : "اختر الصنف لعرض كشف حركته"}
          description={
            tooManyProducts
              ? "كشف الحركة يعرض رصيدًا متراكمًا لصنف واحد. أبقِ صنفًا واحدًا في الفلترة."
              : "افتح «فلترة» واختر الصنف، ويمكنك تحديد مستودع واحد لعرض حركته فيه فقط."
          }
          onResetFilters={tooManyProducts ? () => update({ productIds: [] }) : undefined}
        />
      ) : error ? (
        <ReportErrorState error={error} onRetry={refetch} />
      ) : rows.length === 0 && !loading ? (
        <ReportEmptyState
          title="لا توجد حركات لهذا الصنف في الفترة"
          description={`رصيد الصنف في هذه الفترة ثابت عند ${formatQuantity(
            metrics.closingBalance ?? null,
          )}.`}
        />
      ) : (
        <ReportDataTable
          columns={visibleColumns}
          rows={rows}
          loading={loading}
          totals={metrics as Record<string, number>}
          totalRowCount={totalRowCount}
          leadingRows={leadingRows}
          trailingRows={trailingRows}
          currencySymbol={currencySymbol}
        />
      )}
    </ReportLayout>
  );
}
