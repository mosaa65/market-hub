import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Clock3,
  FileWarning,
  PackageX,
  Tags,
  Undo2,
  Wallet,
} from "lucide-react";
import type { ReportDefinition } from "@/lib/reports/types";
import { executeExceptionsReport } from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import type { ReportKpi, ReportKpiKind, ReportKpiTone } from "@/lib/reports/report-kpis";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { useReportUrlState } from "../shared/use-report-url-state";
import { ReportLayout } from "../shared/report-layout";
import { ReportDataTable } from "../shared/report-data-table";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { ReportKpiCards } from "../shared/report-kpi-cards";
import type { ReportFilterSet } from "../shared/report-toolbar";

type ExceptionSource =
  | "sales_register"
  | "purchase_register"
  | "inventory_low_stock"
  | "inventory_slow_moving"
  | "item_classification_gaps";

interface CountSpec {
  key: string;
  label: string;
  kind?: ReportKpiKind;
  tone: ReportKpiTone;
  icon: React.ReactNode;
}

interface ExceptionConfig {
  source: ExceptionSource;
  filterSet: ReportFilterSet;
  showPeriod: boolean;
  showSearch: boolean;
  counts: CountSpec[];
  emptyTitle: string;
  emptyDescription: string;
}

const CONFIGS: Record<string, ExceptionConfig> = {
  "rep-inventory-low-stock": {
    source: "inventory_low_stock",
    filterSet: "inventory",
    showPeriod: false,
    showSearch: true,
    counts: [
      { key: "outOfStockCount", label: "أصناف نافدة", tone: "rose", icon: <PackageX /> },
      { key: "lowStockCount", label: "أصناف منخفضة", tone: "amber", icon: <AlertTriangle /> },
      {
        key: "totalValue",
        label: "قيمة الرصيد المتبقي",
        kind: "money",
        tone: "primary",
        icon: <Wallet />,
      },
    ],
    emptyTitle: "لا توجد أصناف نافدة أو منخفضة",
    emptyDescription: "كل الأصناف فوق حدها الأدنى في المستودعات المحددة.",
  },
  "rep-inventory-slow-moving": {
    source: "inventory_slow_moving",
    filterSet: "inventory",
    showPeriod: true,
    showSearch: true,
    counts: [
      { key: "exceptionCount", label: "أصناف راكدة", tone: "amber", icon: <Clock3 /> },
      {
        key: "totalValue",
        label: "قيمة المخزون الراكد",
        kind: "money",
        tone: "rose",
        icon: <Wallet />,
      },
    ],
    emptyTitle: "لا توجد أصناف راكدة في الفترة",
    emptyDescription: "كل صنف له رصيد خرجت منه حركة واحدة على الأقل خلال الفترة.",
  },
  "rep-item-classification-gaps": {
    source: "item_classification_gaps",
    filterSet: "none",
    showPeriod: false,
    showSearch: false,
    counts: [{ key: "gapCount", label: "أصناف تحتاج تصنيفًا", tone: "amber", icon: <Tags /> }],
    emptyTitle: "كل الأصناف مصنّفة تصنيفًا صحيحًا",
    emptyDescription: "لا يوجد صنف نشط بلا تصنيف أو بتصنيف يخالف طبيعته.",
  },
  "rep-operations-exceptions": {
    source: "sales_register",
    filterSet: "customers_only",
    showPeriod: true,
    showSearch: true,
    counts: [
      { key: "cancelledCount", label: "بنود ملغاة", tone: "rose", icon: <Ban /> },
      { key: "returnedCount", label: "بنود مرتجعة", tone: "amber", icon: <Undo2 /> },
      { key: "draftCount", label: "مسودات معلقة", tone: "sky", icon: <FileWarning /> },
      {
        key: "exceptionValue",
        label: "قيمة الاستثناءات",
        kind: "money",
        tone: "primary",
        icon: <Wallet />,
      },
    ],
    emptyTitle: "لا توجد استثناءات في الفترة",
    emptyDescription: "لا فواتير ملغاة أو مرتجعة أو مسودات معلقة ضمن الفلاتر الحالية.",
  },
};

function configFor(definition: ReportDefinition): ExceptionConfig {
  return (
    CONFIGS[definition.id] ?? {
      ...CONFIGS["rep-operations-exceptions"],
      source:
        definition.dataSourceName === "purchase_register" ? "purchase_register" : "sales_register",
      filterSet: "none",
    }
  );
}

const only = (ids: string[]) => (ids.length === 1 ? ids[0] : undefined);

/** عارض تقارير الاستثناءات: بطاقات عدّ من الخادم وجدول بشارات حالة عربية. */
export function ExceptionsTemplate({ definition }: { definition: ReportDefinition }) {
  const config = configFor(definition);
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { state, filters, resetFilters } = useReportUrlState();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortField, setSortField] = useState(definition.defaultSortField || "created_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(definition.defaultSortOrder || "desc");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, any>[]>([]);
  const [metrics, setMetrics] = useState<Record<string, number | null>>({});
  const [totalRowCount, setTotalRowCount] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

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
      source: config.source,
      filters: {
        startDate: config.showPeriod ? (filters.startDate as string | undefined) : undefined,
        endDate: config.showPeriod ? (filters.endDate as string | undefined) : undefined,
        search: config.showSearch ? (filters.search as string | undefined) : undefined,
        customerId: only(state.customerIds),
        supplierId: only(state.supplierIds),
        productId: only(state.productIds),
        warehouseId: only(state.warehouseIds),
      },
      pagination: { page, pageSize },
      sort: { field: sortField, order: sortOrder },
    }),
    [definition.id, config, filters, state, page, pageSize, sortField, sortOrder],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    executeExceptionsReport({ data: request })
      .then((result: any) => {
        if (!active) return;
        setRows(result?.rows ?? []);
        setMetrics(result?.metrics ?? {});
        setTotalRowCount(result?.totalRowCount ?? 0);
      })
      .catch((err: Error) => {
        if (!active) return;
        setRows([]);
        setMetrics({});
        setError(err?.message || "تعذر تحميل تقرير الاستثناءات");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [request, reloadKey]);

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;
  const kpis: ReportKpi[] = config.counts
    .filter((spec) => spec.kind !== "money" || canViewCost || spec.key === "exceptionValue")
    .map((spec) => ({
      key: spec.key,
      label: spec.label,
      kind: spec.kind ?? "count",
      tone: spec.tone,
      value: typeof metrics[spec.key] === "number" ? (metrics[spec.key] as number) : null,
      previous: null,
      changePct: null,
      direction: "neutral",
      isPositive: true,
    }));
  const icons = Object.fromEntries(config.counts.map((spec) => [spec.key, spec.icon]));

  const exportPayload: ReportExportPayload = useMemo(
    () => ({ definition, rows, metrics, appliedFilters: filters, currencySymbol }),
    [definition, rows, metrics, filters, currencySymbol],
  );

  const handleSort = (field: string) => {
    if (sortField === field) setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
    else {
      setSortField(field);
      setSortOrder("desc");
    }
  };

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
      toolbar={{
        filterSet: config.filterSet,
        showPeriod: config.showPeriod,
        showCompare: false,
        showSearch: config.showSearch,
        searchPlaceholder: "رمز الصنف أو اسمه أو رقم الفاتورة...",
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
        <ReportErrorState error={error} onRetry={() => setReloadKey((n) => n + 1)} />
      ) : rows.length === 0 && !loading ? (
        <ReportEmptyState
          title={config.emptyTitle}
          description={config.emptyDescription}
          onResetFilters={
            state.customerIds.length || state.productIds.length || state.warehouseIds.length
              ? resetFilters
              : undefined
          }
        />
      ) : (
        <ReportDataTable
          columns={visibleColumns}
          rows={rows}
          loading={loading}
          totals={metrics}
          totalRowCount={totalRowCount}
          sortField={config.source.endsWith("_register") ? sortField : undefined}
          sortOrder={sortOrder}
          onSort={config.source.endsWith("_register") ? handleSort : undefined}
          currencySymbol={currencySymbol}
        />
      )}
    </ReportLayout>
  );
}
