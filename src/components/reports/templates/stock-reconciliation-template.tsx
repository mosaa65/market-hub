/**
 * Vortex ERP — قالب تقرير التسويات والجرد المخزني (Stock Reconciliation Template)
 *
 * واجهة احترافية متكاملة بأربعة أقسام رئيسية:
 *  1) الملخص الإحصائي وعمليات الجرد.
 *  2) تفاصيل الفروقات والتسويات على مستوى الصنف.
 *  3) الأثر المالي والمحاسبي (القيود والحسابات والمطابقة).
 *  4) التحليلات والتقارير الفرعية (العجز/الزيادة حسب المنتج، المستودعات، الأسباب، الأداء).
 *
 * جميع النصوص الظاهرة عربية خالصة، وجميع القيم المالية تخضع لصلاحية عرض التكلفة في الخادم.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Coins,
  Equal,
  ExternalLink,
  EyeOff,
  FileText,
  Filter,
  Info,
  Package,
  Printer,
  RotateCcw,
  ShieldCheck,
  Warehouse,
} from "lucide-react";
import { BASE_CURRENCY_SYMBOL } from "@/lib/reports/execution/contract";
import type { ReportColumnDefinition, ReportDefinition } from "@/lib/reports/types";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import {
  executeStockReconciliationDetail,
  executeStockReconciliationReport,
  searchReportFilterOptions,
} from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { formatBusinessDateTime } from "@/lib/time/business-date";
import { reportValueLabel } from "@/lib/reports/labels-ar";
import type { ReportKpi } from "@/lib/reports/report-kpis";
import { printSingleStockReconciliationDocument } from "@/lib/reports/export/print-engine";
import { ReportDataTable, type ReportEdgeRow } from "../shared/report-data-table";
import { ReportKpiCards } from "../shared/report-kpi-cards";
import { ReportLayout } from "../shared/report-layout";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { useReportUrlState } from "../shared/use-report-url-state";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Ltr } from "@/components/ltr-value";

type SubReportKey = "shortage_product" | "surplus_product" | "warehouse" | "reason" | "performance";

interface OptionItem {
  id: string;
  label: string;
  secondaryLabel?: string | null;
}

function makeKpi(
  key: string,
  label: string,
  value: number | null | undefined,
  tone: ReportKpi["tone"],
  kind: ReportKpi["kind"] = "count",
  hint?: string,
): ReportKpi {
  return {
    key,
    label,
    kind,
    tone,
    value: typeof value === "number" && Number.isFinite(value) ? value : null,
    previous: null,
    changePct: null,
    direction: "neutral",
    isPositive: true,
    hint,
  };
}

function formatQty(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  return toSystemDigits(formatAmountNumber(num, { maxDecimals: 3 }));
}

function formatSignedQty(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const num = Number(value);
  if (!Number.isFinite(num)) return "—";
  const formatted = toSystemDigits(formatAmountNumber(Math.abs(num), { maxDecimals: 3 }));
  if (num > 0) return `+${formatted}`;
  if (num < 0) return `-${formatted}`;
  return formatted;
}

function VarianceBadge({ type }: { type: string }) {
  if (type === "shortage") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:text-rose-300">
        <ArrowDownRight className="h-3.5 w-3.5" />
        عجز
      </span>
    );
  }
  if (type === "surplus") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
        <ArrowUpRight className="h-3.5 w-3.5" />
        زيادة
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
      <Equal className="h-3.5 w-3.5" />
      مطابق
    </span>
  );
}

function HealthBadge({ health, flags }: { health: string; flags?: string[] }) {
  if (health === "attention") {
    const first = flags?.find((f) => f !== "LEGACY_NO_SNAPSHOT");
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
        title={flags?.map((f) => reportValueLabel("health", f)).join("، ")}
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        {first ? reportValueLabel("health", first) : "يحتاج مراجعة"}
      </span>
    );
  }
  if (flags?.includes("LEGACY_NO_SNAPSHOT")) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
        <Info className="h-3.5 w-3.5" />
        سليم (قديم)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
      <CheckCircle2 className="h-3.5 w-3.5" />
      سليم
    </span>
  );
}

export function StockReconciliationTemplate({ definition }: { definition: ReportDefinition }) {
  const navigate = useNavigate();
  const { state: urlState, update: updateUrlState } = useReportUrlState();
  const canViewCost = useCanViewReportCost();
  const companyInfo = useReportCompanyInfo();
  const currencySymbol = companyInfo.currencySymbol || BASE_CURRENCY_SYMBOL;

  // حالة الفلاتر
  const [startDate, setStartDate] = useState<string>(urlState.from || "");
  const [endDate, setEndDate] = useState<string>(urlState.to || "");
  const [warehouseId, setWarehouseId] = useState<string>("");
  const [productId, setProductId] = useState<string>("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [createdBy, setCreatedBy] = useState<string>("");
  const [reasonFilter, setReasonFilter] = useState<string>("");
  const [varianceType, setVarianceType] = useState<"all" | "shortage" | "surplus" | "matched">(
    "all",
  );
  const [healthFilter, setHealthFilter] = useState<"all" | "healthy" | "attention" | "legacy">(
    "all",
  );
  const [docStatus, setDocStatus] = useState<"all" | "POSTED" | "REVERSED">("all");
  const [costingMethod, setCostingMethod] = useState<string>("");
  const [currencyCode, setCurrencyCode] = useState<string>("");
  const [searchText, setSearchText] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);
  const [sortField, setSortField] = useState<string>(
    definition.defaultSortField || "effective_date",
  );
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(definition.defaultSortOrder || "desc");

  const [activeTab, setActiveTab] = useState<string>("operations");
  const [subReport, setSubReport] = useState<SubReportKey>("shortage_product");
  const [selectedAdjustmentId, setSelectedAdjustmentId] = useState<string | null>(null);
  const [lineSearch, setLineSearch] = useState<string>("");
  const [showFilters, setShowFilters] = useState<boolean>(false);

  // إعدادات إظهار وإخفاء الأعمدة
  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, definition.columns),
    [definition],
  );
  const [visibility, setVisibility] = useState<Record<string, boolean>>(() =>
    defaultVisibility(columnRegistry),
  );

  useEffect(() => {
    setVisibility(defaultVisibility(columnRegistry));
  }, [columnRegistry]);

  // تحميل خيارات الفلاتر الحقيقية
  const warehousesQ = useQuery({
    queryKey: ["rep-filter-opt", "warehouses"],
    queryFn: () => searchReportFilterOptions({ data: { source: "warehouses" } }),
    staleTime: 5 * 60_000,
  });
  const productsQ = useQuery({
    queryKey: ["rep-filter-opt", "products"],
    queryFn: () => searchReportFilterOptions({ data: { source: "products" } }),
    staleTime: 5 * 60_000,
  });
  const categoriesQ = useQuery({
    queryKey: ["rep-filter-opt", "categories"],
    queryFn: () => searchReportFilterOptions({ data: { source: "categories" } }),
    staleTime: 5 * 60_000,
  });
  const usersQ = useQuery({
    queryKey: ["rep-filter-opt", "users"],
    queryFn: () => searchReportFilterOptions({ data: { source: "users" } }),
    staleTime: 5 * 60_000,
  });

  const filtersPayload = useMemo(
    () => ({
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      warehouseId: warehouseId || undefined,
      productId: productId || undefined,
      categoryId: categoryId || undefined,
      createdBy: createdBy || undefined,
      reason: reasonFilter || undefined,
      varianceType,
      healthFilter,
      docStatus,
      costingMethod: costingMethod || undefined,
      currencyCode: currencyCode || undefined,
      search: searchText.trim() || undefined,
    }),
    [
      startDate,
      endDate,
      warehouseId,
      productId,
      categoryId,
      createdBy,
      reasonFilter,
      varianceType,
      healthFilter,
      docStatus,
      costingMethod,
      currencyCode,
      searchText,
    ],
  );

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (startDate) count += 1;
    if (endDate) count += 1;
    if (warehouseId) count += 1;
    if (productId) count += 1;
    if (categoryId) count += 1;
    if (createdBy) count += 1;
    if (reasonFilter) count += 1;
    if (varianceType !== "all") count += 1;
    if (healthFilter !== "all") count += 1;
    if (docStatus !== "all") count += 1;
    if (costingMethod) count += 1;
    if (currencyCode) count += 1;
    if (searchText.trim()) count += 1;
    return count;
  }, [
    startDate,
    endDate,
    warehouseId,
    productId,
    categoryId,
    createdBy,
    reasonFilter,
    varianceType,
    healthFilter,
    docStatus,
    costingMethod,
    currencyCode,
    searchText,
  ]);
  const hasActiveFilters = activeFiltersCount > 0;

  // الاستعلام الرئيسي للتقرير
  const reportQ = useQuery({
    queryKey: ["stock-reconciliation-report", filtersPayload, page, pageSize, sortField, sortOrder],
    queryFn: () =>
      executeStockReconciliationReport({
        data: {
          reportId: definition.id,
          filters: filtersPayload,
          pagination: { page, pageSize },
          sort: { field: sortField, order: sortOrder },
        },
      }),
    staleTime: 30_000,
  });

  // استعلام تفاصيل عملية جرد واحدة عند الضغط عليها
  const detailQ = useQuery({
    queryKey: ["stock-reconciliation-detail", selectedAdjustmentId],
    queryFn: () =>
      executeStockReconciliationDetail({
        data: { adjustmentId: selectedAdjustmentId! },
      }),
    enabled: Boolean(selectedAdjustmentId),
    staleTime: 30_000,
  });

  const data = reportQ.data as any;
  const rows: any[] = data?.rows ?? [];
  const lineRows: any[] = data?.lineRows ?? [];
  const totalCount: number = data?.totalCount ?? 0;
  const metrics = data?.metrics ?? {};
  const subReports = data?.subReports ?? {};
  const accounting = data?.accounting ?? null;
  const costHidden = Boolean(data?.meta?.costHidden || !canViewCost);

  const visibleColumns: ReportColumnDefinition[] = useMemo(() => {
    return definition.columns.filter((c) => {
      if (shouldHideCostColumn(definition, c.key, !costHidden)) return false;
      if (c.essential) return true;
      return visibility[c.key] ?? c.defaultVisible;
    });
  }, [definition.columns, visibility, costHidden]);

  const docKpis: ReportKpi[] = useMemo(
    () => [
      makeKpi(
        "totalDocuments",
        "إجمالي عمليات الجرد",
        metrics.totalDocuments ?? 0,
        "primary",
        "count",
      ),
      makeKpi(
        "postedDocuments",
        "العمليات المرحلة",
        metrics.postedDocuments ?? 0,
        "emerald",
        "count",
      ),
      makeKpi(
        "reversedDocuments",
        "العمليات المعكوسة",
        metrics.reversedDocuments ?? 0,
        "amber",
        "count",
      ),
      makeKpi(
        "attentionDocuments",
        "تحتاج مراجعة",
        metrics.attentionDocuments ?? 0,
        (metrics.attentionDocuments ?? 0) > 0 ? "rose" : "emerald",
        "count",
      ),
      makeKpi("totalItems", "الأصناف ذات الفروقات", metrics.totalItems ?? 0, "sky", "count"),
    ],
    [metrics],
  );

  const varianceKpis: ReportKpi[] = useMemo(() => {
    const items: ReportKpi[] = [
      makeKpi("shortageItems", "بنود بعجز", metrics.shortageItems ?? 0, "rose", "count"),
      makeKpi("surplusItems", "بنود بزيادة", metrics.surplusItems ?? 0, "emerald", "count"),
      makeKpi(
        "matchedItems",
        "بنود مطابقة مسجلة",
        metrics.matchedItems ?? 0,
        "primary",
        "count",
        "تُحفظ البنود ذات الفرق فقط عند الترحيل",
      ),
    ];
    if (!costHidden) {
      items.push(
        makeKpi(
          "totalShortageValue",
          "إجمالي قيمة العجز",
          metrics.totalShortageValue ?? 0,
          "rose",
          "money",
        ),
        makeKpi(
          "totalSurplusValue",
          "إجمالي قيمة الزيادة",
          metrics.totalSurplusValue ?? 0,
          "emerald",
          "money",
        ),
        makeKpi(
          "netValueVariance",
          "صافي القيمة المالية",
          metrics.netValueVariance ?? 0,
          (metrics.netValueVariance ?? 0) < 0
            ? "rose"
            : (metrics.netValueVariance ?? 0) > 0
              ? "emerald"
              : "primary",
          "money",
        ),
      );
    }
    return items;
  }, [metrics, costHidden]);

  const appliedFiltersRecord = useMemo(() => {
    const out: Record<string, string> = {};
    if (startDate) out["من تاريخ"] = startDate;
    if (endDate) out["إلى تاريخ"] = endDate;
    if (warehouseId) {
      const w = (warehousesQ.data as OptionItem[] | undefined)?.find((x) => x.id === warehouseId);
      out["المستودع"] = w?.label ?? warehouseId;
    }
    if (productId) {
      const p = (productsQ.data as OptionItem[] | undefined)?.find((x) => x.id === productId);
      out["المنتج"] = p?.label ?? productId;
    }
    if (categoryId) {
      const c = (categoriesQ.data as OptionItem[] | undefined)?.find((x) => x.id === categoryId);
      out["التصنيف"] = c?.label ?? categoryId;
    }
    if (reasonFilter) out["السبب"] = reasonFilter;
    if (varianceType !== "all") out["نوع الفرق"] = reportValueLabel("variance_type", varianceType);
    if (docStatus !== "all") out["الحالة"] = reportValueLabel("reconciliation_status", docStatus);
    if (searchText.trim()) out["بحث"] = searchText.trim();
    return out;
  }, [
    startDate,
    endDate,
    warehouseId,
    productId,
    categoryId,
    reasonFilter,
    varianceType,
    docStatus,
    searchText,
    warehousesQ.data,
    productsQ.data,
    categoriesQ.data,
  ]);

  const resetFilters = () => {
    setStartDate("");
    setEndDate("");
    setWarehouseId("");
    setProductId("");
    setCategoryId("");
    setCreatedBy("");
    setReasonFilter("");
    setVarianceType("all");
    setHealthFilter("all");
    setDocStatus("all");
    setCostingMethod("");
    setCurrencyCode("");
    setSearchText("");
    setPage(1);
    updateUrlState({ from: undefined, to: undefined });
  };

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder("desc");
    }
    setPage(1);
  };

  // تحميل كل النتائج عند التصدير / الطباعة (وليس الصفحة الحالية فقط)
  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    const full = (await executeStockReconciliationReport({
      data: {
        reportId: definition.id,
        filters: { ...filtersPayload, forExport: true },
        sort: { field: sortField, order: sortOrder },
      },
    })) as any;
    return {
      definition,
      rows: full.rows ?? [],
      metrics: full.metrics ?? {},
      appliedFilters: appliedFiltersRecord,
      titleAr: definition.titleAr,
      dateRangeText:
        startDate || endDate ? `${startDate || "البداية"} — ${endDate || "اليوم"}` : "كل الفترات",
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    };
  }, [
    definition,
    filtersPayload,
    sortField,
    sortOrder,
    appliedFiltersRecord,
    startDate,
    endDate,
    currencySymbol,
    visibleColumns,
  ]);

  const filteredLineRows = useMemo(() => {
    const needle = lineSearch.trim().toLowerCase();
    if (!needle) return lineRows;
    return lineRows.filter((l) =>
      [
        l.document_number,
        l.sku,
        l.barcode,
        l.product_name,
        l.category_name,
        l.warehouse_name,
        l.reason,
      ].some((v) => v && String(v).toLowerCase().includes(needle)),
    );
  }, [lineRows, lineSearch]);

  const renderDocCell = useCallback(
    (col: ReportColumnDefinition, row: Record<string, any>) => {
      if (col.key === "document_number") {
        return (
          <button
            type="button"
            className="font-semibold text-primary underline-offset-2 hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedAdjustmentId(row.id);
            }}
          >
            <Ltr>{String(row.document_number ?? "—")}</Ltr>
          </button>
        );
      }
      if (col.key === "primary_entry_number") {
        if (!row.primary_entry_number) {
          return <span className="text-xs text-muted-foreground">بدون قيد</span>;
        }
        return (
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              navigate({ to: "/daily-journal" });
            }}
          >
            <Ltr>{String(row.primary_entry_number)}</Ltr>
            <ExternalLink className="h-3 w-3" />
          </button>
        );
      }
      if (col.key === "health") {
        return <HealthBadge health={row.health} flags={row.health_flags} />;
      }
      if (col.key === "net_value_variance") {
        const val = Number(row.net_value_variance ?? 0);
        const cls =
          val < 0
            ? "font-semibold text-rose-700 dark:text-rose-300"
            : val > 0
              ? "font-semibold text-emerald-700 dark:text-emerald-300"
              : "text-muted-foreground";
        return (
          <span className={cls}>
            <Ltr>
              {val > 0 ? "+" : val < 0 ? "-" : ""}
              {formatAmountNumber(Math.abs(val))}
            </Ltr>
          </span>
        );
      }
      if (col.key === "total_shortage_value") {
        const val = Number(row.total_shortage_value ?? 0);
        return val > 0 ? (
          <span className="text-rose-700 dark:text-rose-300">
            <Ltr>{formatAmountNumber(val)}</Ltr>
          </span>
        ) : (
          <span className="text-muted-foreground">٠</span>
        );
      }
      if (col.key === "total_surplus_value") {
        const val = Number(row.total_surplus_value ?? 0);
        return val > 0 ? (
          <span className="text-emerald-700 dark:text-emerald-300">
            <Ltr>{formatAmountNumber(val)}</Ltr>
          </span>
        ) : (
          <span className="text-muted-foreground">٠</span>
        );
      }
      return undefined;
    },
    [navigate],
  );

  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition,
      rows,
      metrics,
      appliedFilters: appliedFiltersRecord,
      titleAr: definition.titleAr,
      dateRangeText:
        startDate || endDate ? `${startDate || "البداية"} — ${endDate || "اليوم"}` : "كل الفترات",
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    }),
    [
      definition,
      rows,
      metrics,
      appliedFiltersRecord,
      startDate,
      endDate,
      currencySymbol,
      visibleColumns,
      totalCount,
    ],
  );

  return (
    <ReportLayout
      definition={definition}
      companyName={companyInfo.companyName}
      exportPayload={exportPayload}
      loadFullExportPayload={loadFullExportPayload}
      toolbar={{
        filterSet: "inventory",
        showPeriod: false,
        showCompare: false,
        showSearch: false,
        loading: reportQ.isFetching,
        columns: definition.columns.filter(
          (c) => !shouldHideCostColumn(definition, c.key, !costHidden),
        ),
        columnVisibility: visibility,
        onChangeVisibility: setVisibility,
        onResetVisibility: () => setVisibility(defaultVisibility(columnRegistry)),
        visibleColumnsCount: visibleColumns.length,
      }}
      headerActions={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant={showFilters || hasActiveFilters ? "secondary" : "outline"}
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setShowFilters((v) => !v)}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>
              عوامل التصفية والبحث
              {hasActiveFilters ? ` (${toSystemDigits(activeFiltersCount)})` : ""}
            </span>
          </Button>
        </div>
      }
      kpis={
        !reportQ.isError || showFilters ? (
          <div className="flex flex-col gap-2.5">
            {!reportQ.isError && (
              <>
                {/* تنبيهات المعمارية الفعلية للنظام (شفافية كاملة دون بيانات وهمية) */}
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <Info className="h-4 w-4 shrink-0 text-primary" />
                  <span>
                    يعرض التقرير مستندات التسوية الجردية الفعلية المرحلة ذرياً مع ربطها بحركات
                    المخزون وطبقات التكلفة وقيود دفتر الأستاذ. البنود المطابقة (صفر فرق) لا تُحفظ
                    كحركات عند الترحيل.
                  </span>
                  {costHidden && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-700 dark:text-amber-300">
                      <EyeOff className="h-3.5 w-3.5" />
                      القيم المالية والتكاليف مخفية وفق صلاحيات حسابك
                    </span>
                  )}
                </div>
                <ReportKpiCards
                  kpis={docKpis}
                  currencySymbol={currencySymbol}
                  loading={reportQ.isLoading}
                />
                <ReportKpiCards
                  kpis={varianceKpis}
                  currencySymbol={currencySymbol}
                  loading={reportQ.isLoading}
                />

                {/* شريط الكميات مع حارس اختلاف الوحدات */}
                <div className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-3 sm:grid-cols-3">
                  <div className="flex items-center justify-between rounded-lg bg-rose-500/5 px-3 py-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      إجمالي كمية العجز
                    </span>
                    <span className="text-sm font-bold text-rose-700 dark:text-rose-300">
                      <Ltr>-{formatQty(metrics.totalShortageQty ?? 0)}</Ltr>
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-emerald-500/5 px-3 py-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      إجمالي كمية الزيادة
                    </span>
                    <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                      <Ltr>+{formatQty(metrics.totalSurplusQty ?? 0)}</Ltr>
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2">
                    <span className="text-xs font-medium text-muted-foreground">
                      صافي فرق الكميات
                    </span>
                    <span className="text-sm font-bold text-foreground">
                      <Ltr>{formatSignedQty(metrics.netQtyVariance ?? 0)}</Ltr>
                    </span>
                  </div>
                  {metrics.hasMixedUnits && (
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 sm:col-span-3">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      تنبيه دقة الوحدات: تشمل النتائج منتجات بوحدات قياس مختلفة (
                      {toSystemDigits(metrics.distinctUomCount ?? 2)} وحدات)؛ يُرجى عدم تفسير مجموع
                      الكميات كوحدة واحدة، والاعتماد على القيم المالية أو التصفية حسب الصنف.
                    </div>
                  )}
                </div>
              </>
            )}

            {/* لوحة عوامل التصفية والبحث القابلة للإظهار والإخفاء */}
            {showFilters && (
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Filter className="h-4 w-4 text-primary" />
                    عوامل التصفية والبحث
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    className="h-7 gap-1 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    مسح الفلاتر
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      من تاريخ
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      إلى تاريخ
                    </label>
                    <input
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      المستودع
                    </label>
                    <select
                      value={warehouseId}
                      onChange={(e) => {
                        setWarehouseId(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل المستودعات</option>
                      {((warehousesQ.data as OptionItem[]) ?? []).map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">المنتج</label>
                    <select
                      value={productId}
                      onChange={(e) => {
                        setProductId(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل المنتجات</option>
                      {((productsQ.data as OptionItem[]) ?? []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      تصنيف المنتج
                    </label>
                    <select
                      value={categoryId}
                      onChange={(e) => {
                        setCategoryId(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل التصنيفات</option>
                      {((categoriesQ.data as OptionItem[]) ?? []).map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      منفذ الجرد
                    </label>
                    <select
                      value={createdBy}
                      onChange={(e) => {
                        setCreatedBy(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل المستخدمين</option>
                      {((usersQ.data as OptionItem[]) ?? []).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      نوع الفرق
                    </label>
                    <select
                      value={varianceType}
                      onChange={(e) => {
                        setVarianceType(e.target.value as any);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="all">الكل</option>
                      <option value="shortage">عجز فقط</option>
                      <option value="surplus">زيادة فقط</option>
                      <option value="matched">مطابق فقط</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      سبب الفرق
                    </label>
                    <select
                      value={reasonFilter}
                      onChange={(e) => {
                        setReasonFilter(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل الأسباب</option>
                      {((data?.availableReasons as string[]) ?? []).map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      حالة المستند
                    </label>
                    <select
                      value={docStatus}
                      onChange={(e) => {
                        setDocStatus(e.target.value as any);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="all">كل الحالات</option>
                      <option value="POSTED">مرحّل</option>
                      <option value="REVERSED">معكوس</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      حالة المطابقة
                    </label>
                    <select
                      value={healthFilter}
                      onChange={(e) => {
                        setHealthFilter(e.target.value as any);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="all">الكل</option>
                      <option value="healthy">سليم</option>
                      <option value="attention">يحتاج مراجعة</option>
                      <option value="legacy">قديم بدون لقطة رصيد</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      طريقة التقييم
                    </label>
                    <select
                      value={costingMethod}
                      onChange={(e) => {
                        setCostingMethod(e.target.value);
                        setPage(1);
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="">كل الطرق</option>
                      {((data?.availableCostingMethods as string[]) ?? ["MOVING_AVERAGE"]).map(
                        (m) => (
                          <option key={m} value={m}>
                            {reportValueLabel("costing_method", m)}
                          </option>
                        ),
                      )}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      بحث شامل
                    </label>
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setPage(1);
                      }}
                      placeholder="رقم الجرد، الصنف، الباركود، الملاحظات..."
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : undefined
      }
    >
      {/* حالة الخطأ */}
      {reportQ.isError && (
        <ReportErrorState
          error={
            reportQ.error instanceof Error
              ? reportQ.error.message
              : "تعذّر تحميل تقرير التسويات والجرد"
          }
          onRetry={() => reportQ.refetch()}
        />
      )}

      {/* الأقسام الأربعة الرئيسية */}
      {!reportQ.isError && (
        <Tabs value={activeTab} onValueChange={setActiveTab} dir="rtl" className="space-y-3">
          <TabsList className="grid w-full grid-cols-2 gap-1 sm:grid-cols-4">
            <TabsTrigger value="operations" className="gap-1.5 text-xs">
              <FileText className="h-3.5 w-3.5" />
              عمليات الجرد
            </TabsTrigger>
            <TabsTrigger value="variances" className="gap-1.5 text-xs">
              <Package className="h-3.5 w-3.5" />
              تفاصيل الفروقات
            </TabsTrigger>
            <TabsTrigger value="accounting" className="gap-1.5 text-xs">
              <BookOpen className="h-3.5 w-3.5" />
              الأثر المحاسبي
            </TabsTrigger>
            <TabsTrigger value="analytics" className="gap-1.5 text-xs">
              <BarChart3 className="h-3.5 w-3.5" />
              التحليلات الفرعية
            </TabsTrigger>
          </TabsList>

          {/* القسم 1: جدول عمليات الجرد */}
          <TabsContent value="operations" className="space-y-3">
            {!reportQ.isLoading && rows.length === 0 ? (
              <ReportEmptyState
                title="لا توجد عمليات جرد مطابقة"
                description="جرّب تعديل الفترة أو إزالة بعض الفلاتر، أو أنشئ تسوية جردية جديدة."
              />
            ) : (
              <>
                <ReportDataTable
                  columns={visibleColumns}
                  rows={rows}
                  loading={reportQ.isLoading}
                  currencySymbol={currencySymbol}
                  sortField={sortField}
                  sortOrder={sortOrder}
                  onSort={handleSort}
                  onRowClick={(row) => setSelectedAdjustmentId(row.id)}
                  renderCell={renderDocCell}
                  totals={metrics}
                  totalRowCount={totalCount}
                />
                <ReportPagination
                  page={page}
                  pageSize={pageSize}
                  totalPages={Math.max(1, Math.ceil(totalCount / pageSize))}
                  totalRowCount={totalCount}
                  onPageChange={setPage}
                  onPageSizeChange={(next) => {
                    setPageSize(next);
                    setPage(1);
                  }}
                />
              </>
            )}
          </TabsContent>

          {/* القسم 2: تفاصيل الفروقات على مستوى المنتج */}
          <TabsContent value="variances" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-muted-foreground">
                إجمالي البنود المطابقة للفلاتر:{" "}
                <strong className="text-foreground">
                  {toSystemDigits(filteredLineRows.length)}
                </strong>
              </div>
              <input
                type="text"
                value={lineSearch}
                onChange={(e) => setLineSearch(e.target.value)}
                placeholder="تصفية البنود باسم الصنف أو الرمز أو رقم الجرد..."
                className="h-8 w-full max-w-sm rounded-md border border-input bg-background px-2.5 text-xs"
              />
            </div>

            {filteredLineRows.length === 0 ? (
              <ReportEmptyState
                title="لا توجد بنود فروقات"
                description="لا توجد تفاصيل أصناف مطابقة للفلاتر المحددة."
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full min-w-[980px] text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 text-right font-semibold">رقم الجرد</th>
                      <th className="px-3 py-2.5 text-right font-semibold">رمز الصنف</th>
                      <th className="px-3 py-2.5 text-right font-semibold">الصنف</th>
                      <th className="px-3 py-2.5 text-right font-semibold">التصنيف</th>
                      <th className="px-3 py-2.5 text-right font-semibold">المستودع</th>
                      <th className="px-3 py-2.5 text-center font-semibold">وحدة الأساس</th>
                      <th className="px-3 py-2.5 text-left font-semibold">رصيد النظام</th>
                      <th className="px-3 py-2.5 text-left font-semibold">العد الفعلي</th>
                      <th className="px-3 py-2.5 text-left font-semibold">الفرق</th>
                      <th className="px-3 py-2.5 text-center font-semibold">النوع</th>
                      {!costHidden && (
                        <>
                          <th className="px-3 py-2.5 text-left font-semibold">تكلفة الوحدة</th>
                          <th className="px-3 py-2.5 text-left font-semibold">قيمة الفرق</th>
                          <th className="px-3 py-2.5 text-center font-semibold">مصدر التكلفة</th>
                        </>
                      )}
                      <th className="px-3 py-2.5 text-right font-semibold">السبب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredLineRows.slice(0, 500).map((ln) => (
                      <tr
                        key={ln.id}
                        className="cursor-pointer transition-colors hover:bg-muted/40"
                        onClick={() => setSelectedAdjustmentId(ln.adjustment_id)}
                      >
                        <td className="px-3 py-2 font-semibold text-primary">
                          <Ltr>{ln.document_number}</Ltr>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          <Ltr>{ln.sku}</Ltr>
                        </td>
                        <td className="px-3 py-2 font-medium">{ln.product_name}</td>
                        <td className="px-3 py-2 text-muted-foreground">{ln.category_name}</td>
                        <td className="px-3 py-2">{ln.warehouse_name}</td>
                        <td className="px-3 py-2 text-center">
                          {ln.base_uom_name}
                          {ln.count_uom_name && ln.count_uom_name !== ln.base_uom_name && (
                            <span className="block text-[10px] text-muted-foreground">
                              العد: {ln.count_uom_name} × {formatQty(ln.uom_conversion_factor)}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-left">
                          {ln.legacy_no_snapshot ? (
                            <span className="text-[11px] text-sky-600 dark:text-sky-400">
                              غير متاح
                            </span>
                          ) : (
                            <Ltr>{formatQty(ln.system_qty)}</Ltr>
                          )}
                        </td>
                        <td className="px-3 py-2 text-left">
                          {ln.legacy_no_snapshot ? (
                            <span className="text-[11px] text-sky-600 dark:text-sky-400">
                              غير متاح
                            </span>
                          ) : (
                            <Ltr>{formatQty(ln.counted_qty)}</Ltr>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2 text-left font-semibold ${
                            ln.variance_type === "shortage"
                              ? "text-rose-700 dark:text-rose-300"
                              : ln.variance_type === "surplus"
                                ? "text-emerald-700 dark:text-emerald-300"
                                : ""
                          }`}
                        >
                          <Ltr>{formatSignedQty(ln.qty_variance)}</Ltr>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <VarianceBadge type={ln.variance_type} />
                        </td>
                        {!costHidden && (
                          <>
                            <td className="px-3 py-2 text-left">
                              <Ltr>
                                {formatAmountNumber(Number(ln.unit_cost ?? 0), { maxDecimals: 4 })}
                              </Ltr>
                            </td>
                            <td className="px-3 py-2 text-left font-medium">
                              <Ltr>{formatAmountNumber(Number(ln.value_variance ?? 0))}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-center text-[11px] text-muted-foreground">
                              {reportValueLabel("valuation_source", ln.valuation_source)}
                            </td>
                          </>
                        )}
                        <td className="px-3 py-2 text-muted-foreground">{ln.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filteredLineRows.length > 500 && (
                  <div className="border-t border-border bg-muted/30 px-3 py-2 text-center text-[11px] text-muted-foreground">
                    يُعرض أول ٥٠٠ بند لتحسين سرعة العرض؛ استخدم التصفية أو الطباعة للحصول على جميع
                    البنود ({toSystemDigits(filteredLineRows.length)}).
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          {/* القسم 3: الأثر المالي والمحاسبي */}
          <TabsContent value="accounting" className="space-y-3">
            {costHidden || !accounting ? (
              <ReportEmptyState
                title="القسم المحاسبي مخفي"
                description="عرض القيود المحاسبية وأرصدة الحسابات متاح فقط للأدوار المخولة بعرض التكلفة."
              />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">عدد القيود</div>
                    <div className="mt-1 text-lg font-bold">
                      {toSystemDigits(accounting.entry_count)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">إجمالي المدين</div>
                    <div className="mt-1 text-lg font-bold">
                      <Ltr>{formatAmountNumber(accounting.total_debit)}</Ltr>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">إجمالي الدائن</div>
                    <div className="mt-1 text-lg font-bold">
                      <Ltr>{formatAmountNumber(accounting.total_credit)}</Ltr>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">حساب عجز الجرد (٥٩٢١)</div>
                    <div className="mt-1 text-lg font-bold text-rose-700 dark:text-rose-300">
                      <Ltr>{formatAmountNumber(accounting.shortage_account_5921_debit)}</Ltr>
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">حساب زيادة الجرد (٥٩١١)</div>
                    <div className="mt-1 text-lg font-bold text-emerald-700 dark:text-emerald-300">
                      <Ltr>{formatAmountNumber(accounting.surplus_account_5911_credit)}</Ltr>
                    </div>
                  </div>
                </div>

                {/* ملخص الحسابات المتأثرة */}
                {accounting.account_totals?.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-border bg-card">
                    <div className="border-b border-border bg-muted/40 px-3 py-2 text-xs font-semibold">
                      ملخص الأثر حسب الحسابات المحاسبية
                    </div>
                    <table className="w-full text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 text-right">رمز الحساب</th>
                          <th className="px-3 py-2 text-right">اسم الحساب</th>
                          <th className="px-3 py-2 text-left">مدين</th>
                          <th className="px-3 py-2 text-left">دائن</th>
                          <th className="px-3 py-2 text-left">الصافي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {accounting.account_totals.map((acc: any) => (
                          <tr key={acc.account_code}>
                            <td className="px-3 py-2 font-semibold">
                              <Ltr>{acc.account_code}</Ltr>
                            </td>
                            <td className="px-3 py-2">{acc.account_name_ar}</td>
                            <td className="px-3 py-2 text-left">
                              <Ltr>{formatAmountNumber(acc.debit)}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left">
                              <Ltr>{formatAmountNumber(acc.credit)}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left font-medium">
                              <Ltr>{formatAmountNumber(acc.net)}</Ltr>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* قائمة القيود المرتبطة */}
                {accounting.entries?.length === 0 ? (
                  <ReportEmptyState
                    title="لا توجد قيود يومية مرتبطة"
                    description="قد تكون التسويات المحددة بقيمة صفرية أو لم تُنشأ لها قيود بعد."
                  />
                ) : (
                  <div className="space-y-2.5">
                    {accounting.entries.map((je: any) => (
                      <div
                        key={je.id}
                        className="overflow-hidden rounded-xl border border-border bg-card"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-primary">
                              قيد <Ltr>{je.entry_number}</Ltr>
                            </span>
                            <span className="text-muted-foreground">مستند الجرد:</span>
                            <button
                              type="button"
                              className="font-semibold text-foreground underline hover:text-primary"
                              onClick={() => setSelectedAdjustmentId(je.adjustment_id)}
                            >
                              <Ltr>{je.document_number}</Ltr>
                            </button>
                            <span className="text-muted-foreground">
                              التاريخ: <Ltr>{je.entry_date}</Ltr>
                            </span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
                              {reportValueLabel("reconciliation_status", je.status)}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                je.is_balanced
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300"
                              }`}
                            >
                              {je.is_balanced ? "متوازن" : "غير متوازن"}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 gap-1 text-xs"
                            onClick={() => navigate({ to: "/daily-journal" })}
                          >
                            فتح دفتر اليومية
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </div>
                        <table className="w-full text-xs">
                          <thead className="border-b border-border text-muted-foreground">
                            <tr>
                              <th className="px-3 py-1.5 text-right">رمز الحساب</th>
                              <th className="px-3 py-1.5 text-right">الحساب</th>
                              <th className="px-3 py-1.5 text-left">مدين</th>
                              <th className="px-3 py-1.5 text-left">دائن</th>
                              <th className="px-3 py-1.5 text-right">البيان</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {(je.lines ?? []).map((ln: any) => (
                              <tr key={ln.id}>
                                <td className="px-3 py-1.5 font-medium">
                                  <Ltr>{ln.account_code}</Ltr>
                                </td>
                                <td className="px-3 py-1.5">{ln.account_name_ar}</td>
                                <td className="px-3 py-1.5 text-left">
                                  {ln.debit > 0 ? <Ltr>{formatAmountNumber(ln.debit)}</Ltr> : "—"}
                                </td>
                                <td className="px-3 py-1.5 text-left">
                                  {ln.credit > 0 ? <Ltr>{formatAmountNumber(ln.credit)}</Ltr> : "—"}
                                </td>
                                <td className="px-3 py-1.5 text-muted-foreground">
                                  {ln.memo || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </TabsContent>

          {/* القسم 4: التحليلات والتقارير الفرعية */}
          <TabsContent value="analytics" className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["shortage_product", "العجز حسب المنتج"],
                  ["surplus_product", "الزيادة حسب المنتج"],
                  ["warehouse", "الفروقات حسب المستودع"],
                  ["reason", "الفروقات حسب الأسباب"],
                  ["performance", "أداء عمليات الجرد"],
                ] as Array<[SubReportKey, string]>
              ).map(([key, label]) => (
                <Button
                  key={key}
                  size="sm"
                  variant={subReport === key ? "default" : "outline"}
                  onClick={() => setSubReport(key)}
                  className="text-xs"
                >
                  {label}
                </Button>
              ))}
            </div>

            {(subReport === "shortage_product" || subReport === "surplus_product") && (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-right">رمز الصنف</th>
                      <th className="px-3 py-2 text-right">الصنف</th>
                      <th className="px-3 py-2 text-right">المستودع</th>
                      <th className="px-3 py-2 text-left">الكمية</th>
                      <th className="px-3 py-2 text-center">الوحدة</th>
                      {!costHidden && (
                        <>
                          <th className="px-3 py-2 text-left">متوسط التكلفة</th>
                          <th className="px-3 py-2 text-left">القيمة الإجمالية</th>
                        </>
                      )}
                      <th className="px-3 py-2 text-center">عدد المرات</th>
                      <th className="px-3 py-2 text-right">الأسباب</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(
                      (subReport === "shortage_product"
                        ? subReports.shortageByProduct
                        : subReports.surplusByProduct) ?? []
                    ).map((r: any) => (
                      <tr key={`${r.product_id}-${r.warehouse_id}`}>
                        <td className="px-3 py-2 text-muted-foreground">
                          <Ltr>{r.sku}</Ltr>
                        </td>
                        <td className="px-3 py-2 font-medium">{r.product_name}</td>
                        <td className="px-3 py-2">{r.warehouse_name}</td>
                        <td className="px-3 py-2 text-left font-semibold">
                          <Ltr>{formatQty(r.quantity)}</Ltr>
                        </td>
                        <td className="px-3 py-2 text-center">{r.base_uom_name}</td>
                        {!costHidden && (
                          <>
                            <td className="px-3 py-2 text-left">
                              <Ltr>
                                {formatAmountNumber(Number(r.avg_unit_cost ?? 0), {
                                  maxDecimals: 4,
                                })}
                              </Ltr>
                            </td>
                            <td className="px-3 py-2 text-left font-semibold">
                              <Ltr>{formatAmountNumber(Number(r.total_value ?? 0))}</Ltr>
                            </td>
                          </>
                        )}
                        <td className="px-3 py-2 text-center">{toSystemDigits(r.occurrences)}</td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {(r.reasons ?? []).join("، ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {subReport === "warehouse" && (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-right">المستودع</th>
                      <th className="px-3 py-2 text-center">عدد العمليات</th>
                      <th className="px-3 py-2 text-center">الأصناف المجردة</th>
                      <th className="px-3 py-2 text-left">إجمالي العجز (كمية)</th>
                      <th className="px-3 py-2 text-left">إجمالي الزيادة (كمية)</th>
                      {!costHidden && (
                        <>
                          <th className="px-3 py-2 text-left">قيمة العجز</th>
                          <th className="px-3 py-2 text-left">قيمة الزيادة</th>
                          <th className="px-3 py-2 text-left">صافي القيمة</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(subReports.varianceByWarehouse ?? []).map((w: any) => (
                      <tr key={w.warehouse_id}>
                        <td className="px-3 py-2 font-medium">
                          {w.warehouse_name}
                          {w.has_mixed_units && (
                            <span className="mr-1.5 text-[10px] text-amber-600">
                              (وحدات مختلطة)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {toSystemDigits(w.document_count)}
                        </td>
                        <td className="px-3 py-2 text-center">{toSystemDigits(w.item_count)}</td>
                        <td className="px-3 py-2 text-left text-rose-700 dark:text-rose-300">
                          <Ltr>{formatQty(w.shortage_qty)}</Ltr>
                        </td>
                        <td className="px-3 py-2 text-left text-emerald-700 dark:text-emerald-300">
                          <Ltr>{formatQty(w.surplus_qty)}</Ltr>
                        </td>
                        {!costHidden && (
                          <>
                            <td className="px-3 py-2 text-left text-rose-700 dark:text-rose-300">
                              <Ltr>{formatAmountNumber(Number(w.shortage_value ?? 0))}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left text-emerald-700 dark:text-emerald-300">
                              <Ltr>{formatAmountNumber(Number(w.surplus_value ?? 0))}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left font-semibold">
                              <Ltr>{formatAmountNumber(Number(w.net_value ?? 0))}</Ltr>
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {subReport === "reason" && (
              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-right">السبب المسجل</th>
                      <th className="px-3 py-2 text-right">التصنيف</th>
                      <th className="px-3 py-2 text-center">عدد التكرار</th>
                      <th className="px-3 py-2 text-center">الأصناف المتأثرة</th>
                      <th className="px-3 py-2 text-left">كمية العجز</th>
                      <th className="px-3 py-2 text-left">كمية الزيادة</th>
                      {!costHidden && (
                        <>
                          <th className="px-3 py-2 text-left">قيمة العجز</th>
                          <th className="px-3 py-2 text-left">قيمة الزيادة</th>
                          <th className="px-3 py-2 text-left">الصافي المالي</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(subReports.varianceByReason ?? []).map((r: any) => (
                      <tr key={r.reason}>
                        <td className="px-3 py-2 font-medium">{r.reason}</td>
                        <td className="px-3 py-2 text-muted-foreground">{r.reason_category}</td>
                        <td className="px-3 py-2 text-center">{toSystemDigits(r.occurrences)}</td>
                        <td className="px-3 py-2 text-center">{toSystemDigits(r.product_count)}</td>
                        <td className="px-3 py-2 text-left text-rose-700 dark:text-rose-300">
                          <Ltr>{formatQty(r.shortage_qty)}</Ltr>
                        </td>
                        <td className="px-3 py-2 text-left text-emerald-700 dark:text-emerald-300">
                          <Ltr>{formatQty(r.surplus_qty)}</Ltr>
                        </td>
                        {!costHidden && (
                          <>
                            <td className="px-3 py-2 text-left text-rose-700 dark:text-rose-300">
                              <Ltr>{formatAmountNumber(Number(r.shortage_value ?? 0))}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left text-emerald-700 dark:text-emerald-300">
                              <Ltr>{formatAmountNumber(Number(r.surplus_value ?? 0))}</Ltr>
                            </td>
                            <td className="px-3 py-2 text-left font-semibold">
                              <Ltr>{formatAmountNumber(Number(r.net_value ?? 0))}</Ltr>
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {subReport === "performance" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">إجمالي العمليات المرحلة</div>
                    <div className="mt-1 text-xl font-bold">
                      {toSystemDigits(subReports.performance?.posted_documents ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">عمليات محمية ضد التكرار</div>
                    <div className="mt-1 text-xl font-bold text-emerald-700 dark:text-emerald-300">
                      {toSystemDigits(subReports.performance?.idempotency_protected_count ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">عمليات تحتاج مراجعة</div>
                    <div className="mt-1 text-xl font-bold text-amber-700 dark:text-amber-300">
                      {toSystemDigits(subReports.performance?.attention_documents ?? 0)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <div className="text-[11px] text-muted-foreground">متوسط البنود لكل عملية</div>
                    <div className="mt-1 text-xl font-bold">
                      <Ltr>{String(subReports.performance?.avg_items_per_document ?? 0)}</Ltr>
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  مؤشرات «متوسط مدة الجرد» و«العمليات المتأخرة» و«المعادة للمراجعة» غير متوفرة
                  حالياً لأن جدول التسويات لا يخزّن جلسات جرد منفصلة بأوقات بدء وانتهاء ودورة اعتماد
                  متعددة المراحل.
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {/* نافذة تفاصيل عملية جرد واحدة */}
      <Dialog
        open={Boolean(selectedAdjustmentId)}
        onOpenChange={(open) => {
          if (!open) setSelectedAdjustmentId(null);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-6xl overflow-y-auto" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2">
              <span>
                تفاصيل عملية الجرد{" "}
                {detailQ.data?.document?.document_number ? (
                  <Ltr>{detailQ.data.document.document_number}</Ltr>
                ) : (
                  ""
                )}
              </span>
              {detailQ.data?.document && (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  onClick={() =>
                    printSingleStockReconciliationDocument({
                      document: detailQ.data!.document as Record<string, any>,
                      lines: detailQ.data!.lines,
                      accounting: detailQ.data!.accounting,
                      concurrentMovements: detailQ.data!.concurrentMovements,
                      currencySymbol,
                      costHidden: Boolean(detailQ.data!.costHidden),
                    })
                  }
                >
                  <Printer className="h-4 w-4" />
                  طباعة محضر الجرد
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              عرض تفصيلي لرصيد النظام والعد الفعلي والفروقات والتكلفة التاريخية وقيود دفتر الأستاذ
              والحركات القريبة زمنياً.
            </DialogDescription>
          </DialogHeader>

          {detailQ.isLoading && (
            <div className="py-10 text-center text-sm text-muted-foreground">
              جاري تحميل تفاصيل المستند...
            </div>
          )}

          {detailQ.isError && (
            <ReportErrorState
              error={
                detailQ.error instanceof Error
                  ? detailQ.error.message
                  : "تعذّر تحميل تفاصيل المستند"
              }
              onRetry={() => detailQ.refetch()}
            />
          )}

          {detailQ.data?.document && (
            <div className="space-y-4 text-xs">
              {/* بيانات المستند الأساسية */}
              <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border bg-muted/30 p-3 sm:grid-cols-4">
                <div>
                  <div className="text-[11px] text-muted-foreground">المستودع</div>
                  <div className="mt-0.5 flex items-center gap-1 font-semibold">
                    <Warehouse className="h-3.5 w-3.5 text-primary" />
                    {detailQ.data.document.warehouse_name}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">تاريخ ووقت الترحيل</div>
                  <div className="mt-0.5 font-semibold">
                    <Ltr>{formatBusinessDateTime(detailQ.data.document.created_at).full}</Ltr>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">منفذ الجرد</div>
                  <div className="mt-0.5 font-semibold">
                    {detailQ.data.document.created_by_name}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">الحالة والمطابقة</div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="font-semibold">
                      {reportValueLabel("reconciliation_status", detailQ.data.document.status)}
                    </span>
                    <HealthBadge
                      health={detailQ.data.document.health}
                      flags={detailQ.data.document.health_flags}
                    />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">السبب الرئيسي</div>
                  <div className="mt-0.5 font-medium">{detailQ.data.document.reason}</div>
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground">حماية عدم التكرار</div>
                  <div className="mt-0.5 flex items-center gap-1 font-medium">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    {detailQ.data.document.has_idempotency_key ? "مفعّلة" : "مستند قديم"}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[11px] text-muted-foreground">ملاحظات المستند</div>
                  <div className="mt-0.5">{detailQ.data.document.note || "—"}</div>
                </div>
              </div>

              {/* جدول تفاصيل البنود */}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full min-w-[900px] text-xs">
                  <thead className="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="px-2.5 py-2 text-right">رمز الصنف</th>
                      <th className="px-2.5 py-2 text-right">الصنف</th>
                      <th className="px-2.5 py-2 text-center">وحدة الأساس / العد</th>
                      <th className="px-2.5 py-2 text-left">رصيد النظام</th>
                      <th className="px-2.5 py-2 text-left">العد الفعلي</th>
                      <th className="px-2.5 py-2 text-left">الفرق</th>
                      <th className="px-2.5 py-2 text-center">النوع</th>
                      <th className="px-2.5 py-2 text-left">بعد الترحيل</th>
                      {!detailQ.data.costHidden && (
                        <>
                          <th className="px-2.5 py-2 text-left">تكلفة الوحدة</th>
                          <th className="px-2.5 py-2 text-left">قيمة الفرق</th>
                          <th className="px-2.5 py-2 text-center">مصدر التكلفة</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(detailQ.data.lines ?? []).map((ln: any) => (
                      <tr key={ln.id}>
                        <td className="px-2.5 py-2 text-muted-foreground">
                          <Ltr>{ln.sku}</Ltr>
                        </td>
                        <td className="px-2.5 py-2 font-medium">
                          {ln.product_name}
                          {ln.note && (
                            <span className="block text-[10px] text-muted-foreground">
                              {ln.note}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          {ln.base_uom_name}
                          {ln.count_uom_name && ln.count_uom_name !== ln.base_uom_name && (
                            <span className="block text-[10px] text-muted-foreground">
                              {ln.count_uom_name} × {formatQty(ln.uom_conversion_factor)}
                            </span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-left">
                          {ln.legacy_no_snapshot ? (
                            "غير متاح"
                          ) : (
                            <Ltr>{formatQty(ln.system_qty)}</Ltr>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-left">
                          {ln.legacy_no_snapshot ? (
                            "غير متاح"
                          ) : (
                            <Ltr>{formatQty(ln.counted_qty)}</Ltr>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-left font-bold">
                          <Ltr>{formatSignedQty(ln.qty_variance)}</Ltr>
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <VarianceBadge type={ln.variance_type} />
                        </td>
                        <td className="px-2.5 py-2 text-left">
                          {ln.post_balance === null ? (
                            "غير متاح"
                          ) : (
                            <Ltr>{formatQty(ln.post_balance)}</Ltr>
                          )}
                        </td>
                        {!detailQ.data.costHidden && (
                          <>
                            <td className="px-2.5 py-2 text-left">
                              <Ltr>
                                {formatAmountNumber(Number(ln.unit_cost ?? 0), { maxDecimals: 4 })}
                              </Ltr>
                            </td>
                            <td className="px-2.5 py-2 text-left font-semibold">
                              <Ltr>{formatAmountNumber(Number(ln.value_variance ?? 0))}</Ltr>
                            </td>
                            <td className="px-2.5 py-2 text-center text-[11px] text-muted-foreground">
                              {reportValueLabel("valuation_source", ln.valuation_source)}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* القيود المحاسبية المرتبطة */}
              {!detailQ.data.costHidden &&
                (detailQ.data.accounting?.entries?.length ?? 0) > 0 &&
                detailQ.data.accounting && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="flex items-center gap-1.5 text-sm font-semibold">
                        <BookOpen className="h-4 w-4 text-primary" />
                        القيود المحاسبية المرتبطة
                      </h4>
                      <span className="text-[11px] text-muted-foreground">
                        فرق تقريب المخزون مقابل القيد:{" "}
                        <Ltr>
                          {formatAmountNumber(
                            Number(detailQ.data.document.stock_vs_journal_diff ?? 0),
                            { maxDecimals: 4 },
                          )}
                        </Ltr>
                      </span>
                    </div>
                    {detailQ.data.accounting.entries.map((je: any) => (
                      <div key={je.id} className="overflow-hidden rounded-xl border border-border">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/40 px-3 py-1.5">
                          <span className="font-semibold">
                            قيد <Ltr>{je.entry_number}</Ltr> —{" "}
                            {je.is_balanced ? "متوازن" : "غير متوازن"}
                          </span>
                          <Button
                            variant="link"
                            size="sm"
                            className="h-6 gap-1 px-0 text-xs"
                            onClick={() => navigate({ to: "/daily-journal" })}
                          >
                            دفتر اليومية
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </div>
                        <table className="w-full text-xs">
                          <tbody className="divide-y divide-border">
                            {(je.lines ?? []).map((ln: any) => (
                              <tr key={ln.id}>
                                <td className="px-3 py-1.5 font-medium">
                                  <Ltr>{ln.account_code}</Ltr>
                                </td>
                                <td className="px-3 py-1.5">{ln.account_name_ar}</td>
                                <td className="px-3 py-1.5 text-left">
                                  {ln.debit > 0 ? `مدين: ${formatAmountNumber(ln.debit)}` : "—"}
                                </td>
                                <td className="px-3 py-1.5 text-left">
                                  {ln.credit > 0 ? `دائن: ${formatAmountNumber(ln.credit)}` : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ))}
                  </div>
                )}

              {/* الحركات المخزنية القريبة زمنياً (±24 ساعة) */}
              {(detailQ.data.concurrentMovements?.length ?? 0) > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
                  <div className="mb-2 flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4" />
                    حركات مخزنية قريبة زمنياً لنفس الأصناف والمستودع (خلال ٢٤ ساعة)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-amber-500/20 text-muted-foreground">
                        <tr>
                          <th className="px-2 py-1 text-right">الصنف</th>
                          <th className="px-2 py-1 text-center">نوع الحركة</th>
                          <th className="px-2 py-1 text-left">الكمية</th>
                          <th className="px-2 py-1 text-center">التاريخ والوقت</th>
                          <th className="px-2 py-1 text-center">التوقيت النسبي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-500/15">
                        {detailQ.data.concurrentMovements.map((m: any) => (
                          <tr key={m.id}>
                            <td className="px-2 py-1">{m.product_name}</td>
                            <td className="px-2 py-1 text-center">
                              {reportValueLabel("movement_type", m.movement_type)}
                            </td>
                            <td className="px-2 py-1 text-left">
                              <Ltr>{formatSignedQty(m.quantity)}</Ltr>
                            </td>
                            <td className="px-2 py-1 text-center">
                              <Ltr>{formatBusinessDateTime(m.created_at).full}</Ltr>
                            </td>
                            <td className="px-2 py-1 text-center">
                              {m.relation === "before"
                                ? `قبل الترحيل بـ ${toSystemDigits(m.minutes_offset)} دقيقة`
                                : `بعد الترحيل بـ ${toSystemDigits(m.minutes_offset)} دقيقة`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ReportLayout>
  );
}
