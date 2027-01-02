import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Coins,
  ExternalLink,
  EyeOff,
  FileText,
  Filter,
  PackageSearch,
  RotateCcw,
} from "lucide-react";
import type { ReportColumnDefinition, ReportDefinition } from "@/lib/reports/types";
import type { ReportExportPayload } from "@/lib/reports/export/types";
import {
  executeInventoryMovementsReport,
  searchReportFilterOptions,
} from "@/lib/reports/report-execution.functions";
import { createReportColumnRegistry } from "@/lib/reports/registry/column-bridge";
import { defaultVisibility } from "@/lib/records/column-registry";
import { isCostColumn } from "@/lib/reports/cost-visibility";
import { useCanViewReportCost, shouldHideCostColumn } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { withCurrencySymbol } from "@/lib/format";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { formatBusinessDateTime } from "@/lib/time/business-date";
import {
  INVENTORY_DOCUMENT_STATUS_OPTIONS,
  INVENTORY_DOCUMENT_TYPE_OPTIONS,
  INVENTORY_MOVEMENT_TYPE_OPTIONS,
  documentStatusLabelAr,
} from "@/lib/reports/inventory-ledger-documents";
import { reportValueLabel } from "@/lib/reports/labels-ar";
import type { ReportKpi } from "@/lib/reports/report-kpis";
import { ReportDataTable, type ReportEdgeRow } from "../shared/report-data-table";
import { ReportKpiCards } from "../shared/report-kpi-cards";
import { ReportLayout } from "../shared/report-layout";
import { ReportPagination } from "../shared/report-pagination";
import { ReportEmptyState, ReportErrorState } from "../shared/report-states";
import { useReportQuery } from "../shared/use-report-query";
import { useReportUrlState } from "../shared/use-report-url-state";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Ltr } from "@/components/ltr-value";

type LedgerMetrics = Partial<{
  openingBalance: number;
  totalInbound: number;
  totalOutbound: number;
  netMovement: number;
  closingBalance: number;
  openingInventoryValue: number | null;
  totalInboundValue: number | null;
  totalOutboundValue: number | null;
  closingInventoryValue: number | null;
  uncostedMovementsCount: number;
  excludedCancelledCount: number;
  reconciledInventoryQty: number | null;
  reconciliationDiff: number | null;
  isReconciled: boolean | null;
}>;

type SearchScope = "all" | "document_number" | "reference" | "note";

const FINANCIAL_COLUMN_KEYS = new Set([
  "unit_cost",
  "total_cost",
  "valuation_method",
  "cost_layer_ref",
]);

function makeKpi(
  key: string,
  label: string,
  value: number | null | undefined,
  tone: ReportKpi["tone"],
  kind: ReportKpi["kind"] = "count",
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
  };
}

/**
 * كشف حركة الصنف المخزني (بطاقة الصنف) الاحترافي:
 * ملخص إحصائي كمي ومالي اختياري، رصيد أول المدة، رصيد تراكمي موحّد،
 * ربط بالمستندات الأصلية والقيود المحاسبية، وفلاتر مركبة وتصدير كامل.
 */
export function MovementStatementTemplate({ definition }: { definition: ReportDefinition }) {
  const navigate = useNavigate();
  const { companyName, currencySymbol } = useReportCompanyInfo();
  const { state, filters, update } = useReportUrlState();
  const canViewCost = useCanViewReportCost();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [showFinancials, setShowFinancials] = useState(false);
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [movementType, setMovementType] = useState("");
  const [documentType, setDocumentType] = useState("");
  const [createdBy, setCreatedBy] = useState("");
  const [documentStatus, setDocumentStatus] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [includeCancelled, setIncludeCancelled] = useState(false);
  const [selectedRow, setSelectedRow] = useState<Record<string, any> | null>(null);

  const productId = state.productIds.length === 1 ? state.productIds[0] : null;
  const warehouseId = state.warehouseIds.length === 1 ? state.warehouseIds[0] : undefined;
  const tooManyProducts = state.productIds.length > 1;

  const columnRegistry = useMemo(
    () => createReportColumnRegistry(definition.id, definition.columns),
    [definition.id, definition.columns],
  );
  const [columnVisibility, setColumnVisibility] = useState(() => defaultVisibility(columnRegistry));

  const usersQuery = useQuery({
    queryKey: ["reports", "filter-options", "users"],
    queryFn: () => searchReportFilterOptions({ data: { source: "users" } }),
    enabled: showExtraFilters,
    staleTime: 60_000,
  });

  // تفعيل الوضع المالي يظهر أعمدة التكلفة والتقييم تلقائيًا دون مسح إعدادات الأعمدة الأخرى.
  const effectiveVisibility = useMemo(() => {
    const next = { ...columnVisibility };
    for (const key of FINANCIAL_COLUMN_KEYS) {
      if (showFinancials && canViewCost) {
        next[key] = true;
      } else {
        next[key] = false;
      }
    }
    return next;
  }, [columnVisibility, showFinancials, canViewCost]);

  const visibleColumns = useMemo(
    () =>
      definition.columns.filter((c) => {
        if (effectiveVisibility[c.key] === false) return false;
        if (FINANCIAL_COLUMN_KEYS.has(c.key) && (!showFinancials || !canViewCost)) return false;
        if (shouldHideCostColumn(definition, c.key, canViewCost)) return false;
        if (isCostColumn(c.key) && !canViewCost) return false;
        return true;
      }),
    [definition, effectiveVisibility, showFinancials, canViewCost],
  );

  const buildRequestFilters = useCallback(
    (forExport = false) => ({
      startDate: filters.startDate as string | undefined,
      endDate: filters.endDate as string | undefined,
      search: filters.search as string | undefined,
      searchScope,
      productId: productId!,
      warehouseId,
      movementType: movementType || undefined,
      documentType: documentType || undefined,
      createdBy: createdBy || undefined,
      documentStatus: documentStatus || undefined,
      includeFinancials: showFinancials && canViewCost,
      includeCancelled,
      forExport,
    }),
    [
      filters,
      searchScope,
      productId,
      warehouseId,
      movementType,
      documentType,
      createdBy,
      documentStatus,
      showFinancials,
      canViewCost,
      includeCancelled,
    ],
  );

  const request = useMemo(
    () =>
      productId
        ? {
            reportId: definition.id,
            filters: buildRequestFilters(false),
            pagination: { page, pageSize },
          }
        : null,
    [definition.id, productId, buildRequestFilters, page, pageSize],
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
  const rows = useMemo(() => (request ? query.rows : []), [request, query.rows]);
  const metrics = useMemo(
    () => (request ? query.metrics : {}) as LedgerMetrics,
    [request, query.metrics],
  );
  const meta = useMemo(
    () => (request ? ((query.data as any)?.meta ?? {}) : {}),
    [request, query.data],
  );
  const totalRowCount = request ? query.totalRowCount : 0;

  useEffect(
    () => setPage(1),
    [
      productId,
      warehouseId,
      filters,
      movementType,
      documentType,
      createdBy,
      documentStatus,
      searchScope,
      includeCancelled,
    ],
  );

  const totalPages = Math.ceil(totalRowCount / pageSize) || 1;
  const productInfo = meta.product as
    | {
        nameAr?: string | null;
        name?: string | null;
        sku?: string | null;
        baseUomNameAr?: string | null;
      }
    | undefined;
  const unit = productInfo?.baseUomNameAr || (rows[0]?.base_uom_name_ar as string | undefined);
  const warehouseName = (meta.warehouseName as string | null) || "كل المستودعات";

  const formatQuantity = (value: number | null | undefined) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    return `${toSystemDigits(formatAmountNumber(value, { maxDecimals: 6 }))}${unit ? ` ${unit}` : ""}`;
  };

  const formatMoney = (value: number | null | undefined) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return "غير متوفر";
    return withCurrencySymbol(
      toSystemDigits(formatAmountNumber(value, { maxDecimals: 4 })),
      currencySymbol,
    );
  };

  const formatSignedNet = (value: number | null | undefined) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return "—";
    const prefix = value > 0 ? "+" : "";
    return `${prefix}${formatQuantity(value)}`;
  };

  const leadingRows: ReportEdgeRow[] =
    page === 1 && metrics.openingBalance !== undefined
      ? [
          {
            key: "opening",
            label: "رصيد أول المدة",
            values: {
              running_balance: metrics.openingBalance,
              ...(showFinancials && canViewCost && metrics.openingInventoryValue != null
                ? { total_cost: metrics.openingInventoryValue }
                : {}),
            },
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
              ...(showFinancials && canViewCost && metrics.closingInventoryValue != null
                ? { total_cost: metrics.closingInventoryValue }
                : {}),
            },
          },
        ]
      : [];

  const quantityKpis = productId
    ? [
        makeKpi("openingBalance", "رصيد أول المدة", metrics.openingBalance, "primary"),
        makeKpi("totalInbound", "إجمالي الوارد", metrics.totalInbound, "emerald"),
        makeKpi("totalOutbound", "إجمالي الصادر", metrics.totalOutbound, "rose"),
        makeKpi(
          "netMovement",
          "صافي الحركة",
          metrics.netMovement,
          (metrics.netMovement ?? 0) < 0 ? "rose" : "amber",
        ),
        makeKpi(
          "closingBalance",
          "رصيد آخر المدة",
          metrics.closingBalance,
          (metrics.closingBalance ?? 0) < 0 ? "rose" : "sky",
        ),
      ]
    : [];

  const financialKpis =
    productId && showFinancials && canViewCost
      ? [
          makeKpi(
            "totalInboundValue",
            "إجمالي قيمة الوارد",
            metrics.totalInboundValue,
            "emerald",
            "money",
          ),
          makeKpi(
            "totalOutboundValue",
            "إجمالي قيمة الصادر",
            metrics.totalOutboundValue,
            "rose",
            "money",
          ),
          makeKpi(
            "closingInventoryValue",
            "قيمة المخزون المتبقي",
            metrics.closingInventoryValue,
            "primary",
            "money",
          ),
        ]
      : [];

  const dateRangeLabel = useMemo(() => {
    const start = filters.startDate ? String(filters.startDate) : "البداية";
    const end = filters.endDate ? String(filters.endDate) : "الآن";
    const itemLabel = productInfo?.nameAr || productInfo?.name || "";
    const skuLabel = productInfo?.sku ? ` (${productInfo.sku})` : "";
    const parts = [
      itemLabel ? `الصنف: ${itemLabel}${skuLabel}` : "",
      `المستودع: ${warehouseName}`,
      unit ? `وحدة الأساس: ${unit}` : "",
      `الفترة: من ${start} إلى ${end}`,
    ].filter(Boolean);
    return parts.join(" | ");
  }, [filters.startDate, filters.endDate, productInfo, warehouseName, unit]);

  const exportPayload: ReportExportPayload = useMemo(
    () => ({
      definition,
      rows,
      metrics: metrics as Record<string, number | null>,
      appliedFilters: {
        ...filters,
        productName: productInfo?.nameAr || productInfo?.name,
        warehouseName,
        baseUnit: unit,
      },
      dateRangeText: dateRangeLabel,
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    }),
    [
      definition,
      rows,
      metrics,
      filters,
      productInfo,
      warehouseName,
      unit,
      dateRangeLabel,
      currencySymbol,
      visibleColumns,
    ],
  );

  // تصدير وطباعة جميع السجلات المطابقة للفلاتر وليس الصفحة الحالية فقط.
  const loadFullExportPayload = useCallback(async (): Promise<ReportExportPayload> => {
    const fullResult: any = await executeInventoryMovementsReport({
      data: {
        reportId: definition.id,
        filters: buildRequestFilters(true),
        pagination: { page: 1, pageSize: 500 },
      },
    });
    return {
      definition,
      rows: fullResult?.rows ?? [],
      metrics: (fullResult?.metrics ?? {}) as Record<string, number | null>,
      appliedFilters: {
        ...filters,
        productName: fullResult?.meta?.product?.nameAr || productInfo?.nameAr,
        warehouseName: fullResult?.meta?.warehouseName || warehouseName,
        baseUnit: fullResult?.meta?.product?.baseUomNameAr || unit,
      },
      dateRangeText: dateRangeLabel,
      currencySymbol,
      visibleColumnKeys: visibleColumns.map((c) => c.key),
    };
  }, [
    definition,
    buildRequestFilters,
    filters,
    productInfo,
    warehouseName,
    unit,
    dateRangeLabel,
    currencySymbol,
    visibleColumns,
  ]);

  const hasExtraFilters = Boolean(
    movementType ||
    documentType ||
    createdBy ||
    documentStatus ||
    searchScope !== "all" ||
    includeCancelled,
  );

  const resetExtraFilters = () => {
    setMovementType("");
    setDocumentType("");
    setCreatedBy("");
    setDocumentStatus("");
    setSearchScope("all");
    setIncludeCancelled(false);
  };

  const openDocument = (
    link: { to: string; search?: Record<string, string> } | null | undefined,
  ) => {
    if (!link) return;
    void navigate({ to: link.to as never, search: link.search as never });
  };

  const renderLedgerCell = (
    col: ReportColumnDefinition,
    row: Record<string, any>,
    fallback: React.ReactNode,
  ) => {
    if (col.key === "inbound_quantity") {
      const n = Number(row.inbound_quantity) || 0;
      if (n <= 0) return <span className="text-muted-foreground/40">—</span>;
      return (
        <Ltr className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
          +{toSystemDigits(formatAmountNumber(n, { maxDecimals: 6 }))}
        </Ltr>
      );
    }
    if (col.key === "outbound_quantity") {
      const n = Number(row.outbound_quantity) || 0;
      if (n <= 0) return <span className="text-muted-foreground/40">—</span>;
      return (
        <Ltr className="font-mono font-semibold text-rose-700 dark:text-rose-400">
          -{toSystemDigits(formatAmountNumber(n, { maxDecimals: 6 }))}
        </Ltr>
      );
    }
    if (col.key === "running_balance") {
      const n = Number(row.running_balance);
      if (!Number.isFinite(n)) return fallback;
      const isNeg = n < 0;
      return (
        <Ltr
          className={`font-mono font-bold ${
            isNeg
              ? "rounded bg-rose-500/10 px-1.5 py-0.5 text-rose-700 dark:text-rose-300"
              : "text-foreground"
          }`}
        >
          {toSystemDigits(formatAmountNumber(n, { maxDecimals: 6 }))}
        </Ltr>
      );
    }
    if (col.key === "document_number") {
      const docNum = row.document_number as string | null;
      const link = row.document_link as { to: string; search?: Record<string, string> } | null;
      if (!docNum && !link) return <span className="text-muted-foreground/60">بدون رقم</span>;
      const label = docNum || "فتح المستند";
      if (link) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openDocument(link);
            }}
            className="inline-flex items-center gap-1 font-mono text-xs font-medium text-primary hover:underline"
            title="فتح المستند الأصلي"
          >
            <span>{label}</span>
            <ExternalLink className="h-3 w-3 opacity-70" />
          </button>
        );
      }
      return <span className="font-mono text-xs">{label}</span>;
    }
    if (col.key === "journal_entry_number") {
      const jeNum = row.journal_entry_number as string | null;
      const jeLink = row.journal_entry_link as {
        to: string;
        search?: Record<string, string>;
      } | null;
      if (!jeNum) return <span className="text-[11px] text-muted-foreground/50">غير مرتبط</span>;
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            openDocument(jeLink);
          }}
          className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
          title="فتح القيد المحاسبي المرتبط"
        >
          <BookOpen className="h-3 w-3" />
          <span>{jeNum}</span>
        </button>
      );
    }
    if (col.key === "document_status") {
      const status = (row.document_status as string | null) ?? "posted";
      return (
        <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium">
          {documentStatusLabelAr(status)}
        </span>
      );
    }
    if (col.key === "valuation_method") {
      const val = row.valuation_method as string | null;
      if (!val) return <span className="text-muted-foreground/50">غير محدد</span>;
      return <span>{reportValueLabel("valuation_method", val)}</span>;
    }
    if (col.key === "cost_layer_ref") {
      const val = row.cost_layer_ref as string | null;
      if (!val) return <span className="text-muted-foreground/50">—</span>;
      return <span className="font-mono text-[10px] text-muted-foreground">{val.slice(0, 8)}</span>;
    }
    if (col.key === "unit_cost" || col.key === "total_cost") {
      const val = row[col.key];
      if (val === null || val === undefined) {
        return <span className="text-[11px] text-amber-600 dark:text-amber-400">غير متوفر</span>;
      }
      return fallback;
    }
    if (col.key === "movement_unit_factor") {
      const val = row.movement_unit_factor;
      if (val === null || val === undefined)
        return <span className="text-muted-foreground/50">—</span>;
      return (
        <Ltr className="font-mono text-xs">
          {toSystemDigits(formatAmountNumber(Number(val), { maxDecimals: 12 }))}
        </Ltr>
      );
    }
    if (col.key === "movement_unit_quantity") {
      const val = row.movement_unit_quantity;
      if (val === null || val === undefined)
        return <span className="text-muted-foreground/50">—</span>;
      return (
        <Ltr className="font-mono text-xs">
          {toSystemDigits(formatAmountNumber(Number(val), { maxDecimals: 6 }))}
        </Ltr>
      );
    }
    if (col.key === "note") {
      const text = (row.note as string | null) || (row.adjustment_reason as string | null);
      if (!text) return <span className="text-muted-foreground/40">—</span>;
      return (
        <span className="inline-block max-w-[260px] truncate" title={text}>
          {text}
        </span>
      );
    }
    return fallback;
  };

  return (
    <ReportLayout
      definition={definition}
      companyName={companyName}
      headerActions={
        productId ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {canViewCost && (
              <Button
                type="button"
                variant={showFinancials ? "default" : "outline"}
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setShowFinancials((v) => !v)}
              >
                {showFinancials ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Coins className="h-3.5 w-3.5" />
                )}
                <span>{showFinancials ? "إخفاء التحليل المالي" : "عرض التحليل المالي"}</span>
              </Button>
            )}
            <Button
              type="button"
              variant={showExtraFilters || hasExtraFilters ? "secondary" : "outline"}
              size="sm"
              className="h-8 gap-1.5 text-xs"
              onClick={() => setShowExtraFilters((v) => !v)}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>فلاتر الحركة</span>
            </Button>
          </div>
        ) : undefined
      }
      kpis={
        productId ? (
          <div className="flex flex-col gap-2.5">
            {/* شريط بيانات الصنف والمطابقة */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="font-semibold text-foreground">
                  {productInfo?.nameAr || productInfo?.name || "الصنف المحدد"}
                </span>
                {productInfo?.sku && (
                  <span className="text-muted-foreground">
                    الرمز: <Ltr className="font-mono text-foreground">{productInfo.sku}</Ltr>
                  </span>
                )}
                <span className="text-muted-foreground">
                  المستودع: <strong className="text-foreground">{warehouseName}</strong>
                </span>
                {unit && (
                  <span className="text-muted-foreground">
                    وحدة الأساس: <strong className="text-foreground">{unit}</strong>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {metrics.isReconciled === true && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    <span>مطابق لرصيد المستودع</span>
                  </span>
                )}
                {metrics.isReconciled === false && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="h-3 w-3" />
                    <span>فرق مطابقة: {formatQuantity(metrics.reconciliationDiff)}</span>
                  </span>
                )}
                {showFinancials && canViewCost && (metrics.uncostedMovementsCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3 w-3" />
                    <span>
                      حركات بدون تكلفة: {toSystemDigits(String(metrics.uncostedMovementsCount))}
                    </span>
                  </span>
                )}
                {(metrics.excludedCancelledCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] text-muted-foreground">
                    حركات ملغاة مستبعدة: {toSystemDigits(String(metrics.excludedCancelledCount))}
                  </span>
                )}
              </div>
            </div>

            {/* الملخص الإحصائي الكمي */}
            <ReportKpiCards
              kpis={quantityKpis}
              currencySymbol=""
              loading={loading && !rows.length}
              formatValue={(kpi) =>
                kpi.key === "netMovement" ? formatSignedNet(kpi.value) : formatQuantity(kpi.value)
              }
            />

            {/* الملخص المالي عند تفعيل العرض المالي */}
            {financialKpis.length > 0 && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {financialKpis.map((kpi) => (
                  <div
                    key={kpi.key}
                    className="flex items-center justify-between rounded-lg border border-border bg-card px-3.5 py-2.5 shadow-xs"
                  >
                    <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
                    <span
                      className={`font-mono text-sm font-bold ${
                        kpi.value === null
                          ? "text-amber-600 dark:text-amber-400"
                          : kpi.tone === "emerald"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : kpi.tone === "rose"
                              ? "text-rose-700 dark:text-rose-400"
                              : "text-foreground"
                      }`}
                    >
                      {formatMoney(kpi.value)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* لوحة الفلاتر المركبة */}
            {showExtraFilters && (
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/20 p-3 sm:grid-cols-3 lg:grid-cols-6">
                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  <span>نوع الحركة</span>
                  <select
                    value={movementType}
                    onChange={(e) => setMovementType(e.target.value)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="">الكل</option>
                    {INVENTORY_MOVEMENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.labelAr}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  <span>نوع المستند</span>
                  <select
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="">الكل</option>
                    {INVENTORY_DOCUMENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.labelAr}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  <span>المستخدم المنفذ</span>
                  <select
                    value={createdBy}
                    onChange={(e) => setCreatedBy(e.target.value)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="">الكل</option>
                    {(usersQuery.data ?? []).map((u: any) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  <span>حالة المستند</span>
                  <select
                    value={documentStatus}
                    onChange={(e) => setDocumentStatus(e.target.value)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="">الكل</option>
                    {INVENTORY_DOCUMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.labelAr}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] font-medium text-muted-foreground">
                  <span>نطاق البحث النصي</span>
                  <select
                    value={searchScope}
                    onChange={(e) => setSearchScope(e.target.value as SearchScope)}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    <option value="all">رقم المستند والمرجع والملاحظات</option>
                    <option value="document_number">رقم المستند أو القيد فقط</option>
                    <option value="reference">المرجع فقط</option>
                    <option value="note">البيان أو الملاحظات فقط</option>
                  </select>
                </label>

                <div className="flex flex-col justify-end gap-1.5">
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-foreground">
                    <input
                      type="checkbox"
                      checked={includeCancelled}
                      onChange={(e) => setIncludeCancelled(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-input accent-primary"
                    />
                    <span>إظهار الحركات الملغاة</span>
                  </label>
                  {hasExtraFilters && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 justify-start gap-1 px-1 text-[11px]"
                      onClick={resetExtraFilters}
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>مسح فلاتر الحركة</span>
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : null
      }
      exportPayload={productId ? exportPayload : undefined}
      loadFullExportPayload={productId ? loadFullExportPayload : undefined}
      toolbar={{
        filterSet: "inventory",
        searchPlaceholder: "رقم المستند، المرجع، الملاحظة...",
        showCompare: false,
        loading,
        columns: definition.columns.filter(
          (c) =>
            (!FINANCIAL_COLUMN_KEYS.has(c.key) || canViewCost) &&
            !shouldHideCostColumn(definition, c.key, canViewCost),
        ),
        columnVisibility: effectiveVisibility,
        onChangeVisibility: (next) => {
          setColumnVisibility(next);
          if (canViewCost) {
            const anyFinancial = Array.from(FINANCIAL_COLUMN_KEYS).some((k) => next[k] === true);
            setShowFinancials(anyFinancial);
          }
        },
        onResetVisibility: () => {
          setColumnVisibility(defaultVisibility(columnRegistry));
          setShowFinancials(false);
        },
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
          title="لا توجد حركات لهذا الصنف وفق الفلاتر المحددة"
          description={`رصيد الصنف في هذه الفترة ثابت عند ${formatQuantity(
            metrics.closingBalance ?? null,
          )}.`}
          onResetFilters={hasExtraFilters ? resetExtraFilters : undefined}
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
          renderCell={renderLedgerCell}
          onRowClick={setSelectedRow}
        />
      )}

      {/* نافذة تفاصيل الحركة الكاملة */}
      <Dialog open={Boolean(selectedRow)} onOpenChange={(open) => !open && setSelectedRow(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <FileText className="h-4 w-4 text-primary" />
              <span>تفاصيل الحركة المخزنية</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {selectedRow ? selectedRow.document_type_ar : ""}
            </DialogDescription>
          </DialogHeader>

          {selectedRow && (
            <div className="flex flex-col gap-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-border bg-muted/20 p-3">
                <div>
                  <span className="text-muted-foreground">التاريخ والوقت</span>
                  <p className="mt-0.5 font-mono font-semibold text-foreground">
                    <Ltr>{toSystemDigits(formatBusinessDateTime(selectedRow.created_at).full)}</Ltr>
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">نوع الحركة</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {reportValueLabel("movement_type", selectedRow.movement_type)}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">نوع المستند</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {selectedRow.document_type_ar}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">رقم المستند</span>
                  <p className="mt-0.5 font-mono font-semibold text-foreground">
                    {selectedRow.document_number || "بدون رقم"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">حالة المستند</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {documentStatusLabelAr(selectedRow.document_status)}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">المستودع</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {selectedRow.warehouse_name_ar || selectedRow.warehouse_name || "—"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">المستخدم المنفذ</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {selectedRow.created_by_name || "غير مسجل"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">الاتجاه الفعلي</span>
                  <p
                    className={`mt-0.5 font-semibold ${
                      selectedRow.direction === "IN"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-rose-700 dark:text-rose-400"
                    }`}
                  >
                    {selectedRow.direction === "IN" ? "وارد (+)" : "صادر (-)"}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-border p-3">
                <div>
                  <span className="text-muted-foreground">وحدة الحركة</span>
                  <p className="mt-0.5 font-semibold text-foreground">
                    {selectedRow.movement_unit_name_ar || unit || "—"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">معامل التحويل</span>
                  <p className="mt-0.5 font-mono font-semibold text-foreground">
                    {selectedRow.movement_unit_factor != null
                      ? toSystemDigits(
                          formatAmountNumber(Number(selectedRow.movement_unit_factor), {
                            maxDecimals: 12,
                          }),
                        )
                      : "—"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">الكمية بوحدة الحركة</span>
                  <p className="mt-0.5 font-mono font-semibold text-foreground">
                    {selectedRow.movement_unit_quantity != null
                      ? toSystemDigits(
                          formatAmountNumber(Number(selectedRow.movement_unit_quantity), {
                            maxDecimals: 6,
                          }),
                        )
                      : "—"}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">الوارد بوحدة الأساس</span>
                  <p className="mt-0.5 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatQuantity(selectedRow.inbound_quantity)}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">الصادر بوحدة الأساس</span>
                  <p className="mt-0.5 font-mono font-semibold text-rose-700 dark:text-rose-400">
                    {formatQuantity(selectedRow.outbound_quantity)}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">الرصيد بعد الحركة</span>
                  <p className="mt-0.5 font-mono font-bold text-foreground">
                    {formatQuantity(selectedRow.running_balance)}
                  </p>
                </div>
              </div>

              {canViewCost && (
                <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-border bg-muted/10 p-3">
                  <div>
                    <span className="text-muted-foreground">تكلفة الوحدة التاريخية</span>
                    <p className="mt-0.5 font-mono font-semibold text-foreground">
                      {formatMoney(selectedRow.unit_cost)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">إجمالي قيمة الحركة</span>
                    <p className="mt-0.5 font-mono font-semibold text-foreground">
                      {formatMoney(selectedRow.total_cost)}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">طريقة تقييم التكلفة</span>
                    <p className="mt-0.5 font-semibold text-foreground">
                      {selectedRow.valuation_method
                        ? reportValueLabel("valuation_method", selectedRow.valuation_method)
                        : "غير محدد"}
                    </p>
                  </div>
                  <div>
                    <span className="text-muted-foreground">مرجع طبقة التكلفة</span>
                    <p className="mt-0.5 font-mono text-[11px] text-foreground">
                      {selectedRow.cost_layer_ref || "—"}
                    </p>
                  </div>
                </div>
              )}

              {(selectedRow.journal_entry_number ||
                selectedRow.note ||
                selectedRow.adjustment_reason) && (
                <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                  {selectedRow.journal_entry_number && (
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-muted-foreground">القيد المحاسبي المرتبط: </span>
                        <span className="font-mono font-semibold text-foreground">
                          {selectedRow.journal_entry_number}
                        </span>
                        {selectedRow.journal_entry_status && (
                          <span className="mr-2 text-[11px] text-muted-foreground">
                            ({documentStatusLabelAr(selectedRow.journal_entry_status)})
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => {
                          const link = selectedRow.journal_entry_link;
                          setSelectedRow(null);
                          openDocument(link);
                        }}
                      >
                        <BookOpen className="h-3 w-3" />
                        <span>فتح القيد</span>
                      </Button>
                    </div>
                  )}
                  {(selectedRow.note || selectedRow.adjustment_reason) && (
                    <div>
                      <span className="text-muted-foreground">البيان أو الملاحظة: </span>
                      <span className="text-foreground">
                        {selectedRow.note || selectedRow.adjustment_reason}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-border pt-2">
                {selectedRow.document_link ? (
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={() => {
                      const link = selectedRow.document_link;
                      setSelectedRow(null);
                      openDocument(link);
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>فتح المستند الأصلي</span>
                  </Button>
                ) : (
                  <span className="text-[11px] text-muted-foreground">
                    لا يوجد رابط مباشر لهذا المستند
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-xs"
                  onClick={() => setSelectedRow(null)}
                >
                  إغلاق
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </ReportLayout>
  );
}
