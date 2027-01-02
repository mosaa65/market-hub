import { useCallback, useMemo, useState } from "react";
import { useReportQuery } from "../shared/use-report-query";
import {
  AlertTriangle,
  Ban,
  Clock3,
  FileWarning,
  MinusCircle,
  PackageX,
  Percent,
  ShoppingCart,
  Skull,
  Tags,
  Undo2,
  Wallet,
} from "lucide-react";
import type { ReportDefinition } from "@/lib/reports/types";
import { executeExceptionsReport } from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import { loadAllReportPages } from "@/lib/reports/load-all-pages";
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
import { InventoryHealthPanel, type HealthSettingSpec } from "./inventory-health-panel";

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
  /** إعدادات رقمية قابلة للتعديل (تُحفظ في الرابط وفي التقرير المحفوظ). */
  settings?: HealthSettingSpec[];
  /** شرح التعريفات والافتراضات المعروض فوق الجدول. */
  notes?: string[];
  /** التقرير المرتبط (منتهية ↔ راكدة) بنفس الفلاتر. */
  related?: { reportId: string; label: string };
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
    filterSet: "inventory_low_stock",
    showPeriod: false,
    showSearch: true,
    counts: [
      { key: "negativeCount", label: "أرصدة سالبة", tone: "rose", icon: <MinusCircle /> },
      { key: "outOfStockCount", label: "أصناف نافدة", tone: "rose", icon: <PackageX /> },
      { key: "lowStockCount", label: "أصناف منخفضة", tone: "amber", icon: <AlertTriangle /> },
      { key: "needsReorderCount", label: "تحتاج طلب شراء", tone: "sky", icon: <ShoppingCart /> },
      {
        key: "suggestedOrderValue",
        label: "قيمة الطلب المقترح",
        kind: "money",
        tone: "primary",
        icon: <Wallet />,
      },
      {
        key: "negativeExposureValue",
        label: "قيمة العجز السالب",
        kind: "money",
        tone: "rose",
        icon: <Wallet />,
      },
    ],
    settings: [
      { key: "consumptionDays", label: "نافذة الاستهلاك (يوم)", placeholder: "90" },
      { key: "leadTimeDays", label: "مدة التوريد (يوم)", placeholder: "غير محددة" },
      { key: "safetyDays", label: "مخزون الأمان (يوم)", placeholder: "غير محدد" },
      { key: "coverDays", label: "التغطية المستهدفة (يوم)", placeholder: "غير محددة" },
    ],
    notes: [
      "الحالة بالترتيب: رصيد سالب (أقل من صفر)، نافد (صفر مع حد أدنى)، منخفض (لا يتجاوز الحد الأدنى)، متوفر، بلا حد أدنى. الافتراضي يعرض السالب والنافد والمنخفض.",
      "النقص = الحد الأدنى − الرصيد الفعلي، فالرصيد السالب يُحسب عجزه كاملاً. الكمية المقترحة = الرصيد المستهدف − الرصيد المتوقع (المتاح + شراء مسودة + تحويل وارد غير مكتمل).",
      "بدون مدة توريد أو أمان أو تغطية يكون المستهدف هو الحد الأدنى. لا يوجد في النظام حجز كميات ولا أوامر شراء مؤكدة منفصلة، فالشراء المفتوح هو فواتير شراء مسودة غير مرحّلة.",
      "التكلفة من طبقة التكلفة الفعلية للمستودع (متوسطها، ثم آخر تكلفة وحدة)، ولا تُخترع تكلفة لصنف بلا طبقة. التقرير قراءة فقط ولا يعدّل أي رصيد أو تكلفة.",
    ],
    related: { reportId: "rep-inventory-slow-moving", label: "عرض الأصناف الراكدة بنفس الفلاتر" },
    emptyTitle: "لا توجد أصناف نافدة أو منخفضة أو سالبة",
    emptyDescription:
      "كل الأرصدة المطابقة فوق حدها الأدنى. غيّر الحالة لعرض المتوفر أو ما بلا حد أدنى.",
  },
  "rep-inventory-slow-moving": {
    source: "inventory_slow_moving",
    filterSet: "inventory_slow_moving",
    showPeriod: true,
    showSearch: true,
    counts: [
      { key: "exceptionCount", label: "أرصدة معروضة", tone: "amber", icon: <Clock3 /> },
      {
        key: "immobilizedValue",
        label: "القيمة المجمّدة",
        kind: "money",
        tone: "rose",
        icon: <Wallet />,
      },
      {
        key: "immobilizedPct",
        label: "نسبة المجمّد من المخزون",
        kind: "percent",
        tone: "amber",
        icon: <Percent />,
      },
      { key: "deadValue", label: "قيمة الميت", kind: "money", tone: "rose", icon: <Skull /> },
      {
        key: "neverMovedValue",
        label: "قيمة ما لم يتحرك أبداً",
        kind: "money",
        tone: "violet",
        icon: <PackageX />,
      },
    ],
    settings: [
      { key: "fastDays", label: "سريع حتى (يوم)", placeholder: "30" },
      { key: "mediumDays", label: "متوسط حتى (يوم)", placeholder: "60" },
      { key: "slowDays", label: "بطيء حتى (يوم)", placeholder: "90" },
      { key: "stagnantDays", label: "راكد حتى (يوم)", placeholder: "180" },
      { key: "consumptionDays", label: "نافذة الصرف (يوم)", placeholder: "90" },
      { key: "minValue", label: "أقل قيمة رصيد", placeholder: "بلا حد" },
      { key: "maxValue", label: "أعلى قيمة رصيد", placeholder: "بلا حد" },
    ],
    notes: [
      "تاريخ الاحتساب هو نهاية الفترة (اليوم إن لم تُحدد). أيام بلا صرف = من آخر صرف مؤثر حتى تاريخ الاحتساب؛ وما بعد «راكد» يُصنَّف ميتاً.",
      "الصرف المؤثر: البيع والصرف للإنتاج والطحن والتحويل الصادر ومرتجع الشراء، بعد خصم عكوسات تعديل الفواتير. الشراء والمرتجع الوارد والتسويات والرصيد الافتتاحي لا تُحسب حركة صرف.",
      "آخر بيع وآخر شراء يُعرضان منفصلين عن آخر حركة. الافتراضي يعرض البطيء والراكد والميت وما لم يتحرك والرصيد السالب.",
      "القيمة من طبقة التكلفة الفعلية للمستودع. التوصيات إدارية للمراجعة فقط ولا يغيّر التقرير أي سعر أو تكلفة أو رصيد.",
    ],
    related: { reportId: "rep-inventory-low-stock", label: "عرض الأصناف المنتهية بنفس الفلاتر" },
    emptyTitle: "لا توجد أرصدة بطيئة أو راكدة",
    emptyDescription: "كل الأرصدة المطابقة لها صرف مؤثر ضمن العتبات المحددة.",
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
const many = (ids: string[]) => (ids.length ? ids : undefined);

/** عارض تقارير الاستثناءات: بطاقات عدّ من الخادم وجدول بشارات حالة عربية. */
export function ExceptionsTemplate({ definition }: { definition: ReportDefinition }) {
  const config = configFor(definition);
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { state, filters, update, resetFilters } = useReportUrlState();
  const isInventoryHealth =
    config.source === "inventory_low_stock" || config.source === "inventory_slow_moving";
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortField, setSortField] = useState(definition.defaultSortField || "created_at");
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

  const healthSettings = useMemo(() => {
    if (!isInventoryHealth) return {};
    const allowed = new Set((config.settings ?? []).map((spec) => spec.key));
    return Object.fromEntries(
      Object.entries(state.params).filter(([key, value]) => allowed.has(key) && value >= 0),
    );
  }, [isInventoryHealth, config.settings, state.params]);

  const baseRequest = useMemo(
    () => ({
      reportId: definition.id,
      source: config.source,
      filters: {
        startDate: config.showPeriod ? (filters.startDate as string | undefined) : undefined,
        endDate: config.showPeriod ? (filters.endDate as string | undefined) : undefined,
        search: config.showSearch ? (filters.search as string | undefined) : undefined,
        customerId: only(state.customerIds),
        supplierId: only(state.supplierIds),
        ...(isInventoryHealth
          ? {
              // تقارير صحة المخزون تقبل اختياراً متعدداً للمستودعات والأصناف والتصنيفات.
              warehouseIds: many(state.warehouseIds),
              productIds: many(state.productIds),
              categoryIds: many(state.categoryIds),
              statuses: many(state.statuses),
              ...healthSettings,
            }
          : {
              productId: only(state.productIds),
              warehouseId: only(state.warehouseIds),
            }),
      },
      sort: { field: sortField, order: sortOrder },
    }),
    [
      definition.id,
      config,
      filters,
      state,
      isInventoryHealth,
      healthSettings,
      sortField,
      sortOrder,
    ],
  );
  const request = useMemo(
    () => ({ ...baseRequest, pagination: { page, pageSize } }),
    [baseRequest, page, pageSize],
  );

  const { data, rows, metrics, totalRowCount, loading, error, refetch } = useReportQuery({
    definition,
    kind: "exceptions",
    request,
    errorMessage: "تعذر تحميل تقرير الاستثناءات",
    fetcher: (data) => executeExceptionsReport({ data }),
  });

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;
  const kpis: ReportKpi[] = config.counts
    .filter(
      (spec) =>
        (spec.kind !== "money" && spec.kind !== "percent") ||
        canViewCost ||
        spec.key === "exceptionValue",
    )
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

  /** التصدير والطباعة الكاملة: كل الصفوف المطابقة لا الصفحة المعروضة فقط. */
  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    if (isInventoryHealth) {
      const full: any = await executeExceptionsReport({
        data: { ...baseRequest, pagination: { page: 1, pageSize: 500 }, allRows: true } as any,
      });
      return { ...exportPayload, rows: full?.rows ?? [], metrics: full?.metrics ?? metrics };
    }
    const full = await loadAllReportPages((pagination) =>
      executeExceptionsReport({ data: { ...baseRequest, pagination } as any }) as Promise<any>,
    );
    return { ...exportPayload, rows: full.rows, metrics: full.metrics || metrics };
  }, [isInventoryHealth, baseRequest, exportPayload, metrics]);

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
      loadFullExportPayload={loadFullExportPayload}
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
      {isInventoryHealth ? (
        <InventoryHealthPanel
          settings={config.settings ?? []}
          values={state.params}
          onApply={(params) => {
            update({ params });
            setPage(1);
          }}
          notes={config.notes ?? []}
          meta={(data as any)?.meta}
          canViewCost={canViewCost}
          currencySymbol={currencySymbol}
          related={config.related}
        />
      ) : null}
      {error ? (
        <ReportErrorState error={error} onRetry={refetch} />
      ) : rows.length === 0 && !loading ? (
        <ReportEmptyState
          title={config.emptyTitle}
          description={config.emptyDescription}
          onResetFilters={
            state.customerIds.length ||
            state.productIds.length ||
            state.warehouseIds.length ||
            state.categoryIds.length ||
            state.statuses.length
              ? resetFilters
              : undefined
          }
        />
      ) : (
        <ReportDataTable
          drillFrom={definition}
          columns={visibleColumns}
          rows={rows}
          loading={loading}
          totals={metrics}
          totalRowCount={totalRowCount}
          sortField={config.source !== "item_classification_gaps" ? sortField : undefined}
          sortOrder={sortOrder}
          onSort={config.source !== "item_classification_gaps" ? handleSort : undefined}
          currencySymbol={currencySymbol}
        />
      )}
    </ReportLayout>
  );
}
