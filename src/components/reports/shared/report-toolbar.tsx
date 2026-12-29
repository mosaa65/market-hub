import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Download,
  ListFilter,
  Loader2,
  MoreHorizontal,
  Printer,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PeriodControl } from "@/components/ui/period-control";
import { RecordsFilterPanel } from "@/components/ui/records-panels";
import type { FilterDefinition, FilterOption, FilterValues } from "@/components/ui/table-toolbar";
import { toSystemDigits } from "@/lib/format-preferences";
import { PAYMENT_METHOD_CATALOG } from "@/lib/payments/payment-methods";
import { decodeMultiValue, encodeMultiValue } from "@/lib/records/multi-value";
import { countEntityFilters, type ReportUrlState } from "@/lib/reports/report-url-state";
import { searchReportFilterOptions } from "@/lib/reports/report-execution.functions";
import type { ReportColumnDefinition, ReportViewTemplateType } from "@/lib/reports/types";
import { cn } from "@/lib/utils";
import { ReportColumnVisibilityButton } from "./report-column-visibility-button";
import { TemplateTypeIndicator } from "./template-type-indicator";
import { useReportUrlState } from "./use-report-url-state";

/** مجموعة الفلاتر التي يعرضها شيت الفلترة حسب مصدر التقرير. */
export type ReportFilterSet =
  | "sales"
  | "sales_by_customer"
  | "purchases"
  | "inventory"
  | "inventory_low_stock"
  | "inventory_slow_moving"
  | "products_only"
  | "customers_only"
  | "supplier_items"
  | "none";

const PAYMENT_OPTIONS: FilterOption[] = Array.from(
  new Map(
    PAYMENT_METHOD_CATALOG.map((method) => [
      method.legacyValue,
      { value: method.legacyValue, label: method.nameAr },
    ]),
  ).values(),
);

const COLLECTION_STATUS_FILTER_OPTIONS: FilterOption[] = [
  { value: "1", label: "عليه رصيد متبقٍ" },
  { value: "2", label: "مسدد بالكامل" },
  { value: "3", label: "تحصيل جزئي" },
  { value: "4", label: "غير مسدد" },
  { value: "5", label: "به مرتجعات" },
];

const INVOICE_STATUS_OPTIONS: FilterOption[] = [
  { value: "draft", label: "مسودة" },
  { value: "confirmed", label: "مؤكدة" },
  { value: "completed", label: "مكتملة" },
  { value: "cancelled", label: "ملغاة" },
  { value: "returned", label: "مرتجعة" },
];

/** حالات رصيد تقرير المنتهية والمنخفضة، مع فلترين مشتقين للطلب والشراء المفتوح. */
const LOW_STOCK_STATUS_OPTIONS: FilterOption[] = [
  { value: "negative_balance", label: "رصيد سالب" },
  { value: "out_of_stock", label: "نافد" },
  { value: "low_stock", label: "منخفض" },
  { value: "available", label: "متوفر" },
  { value: "no_min_level", label: "بلا حد أدنى" },
  { value: "needs_reorder", label: "يحتاج طلب شراء" },
  { value: "has_open_purchase", label: "عليه شراء مفتوح" },
];

/** تصنيفات الحركة في تقرير الراكدة، مع حالة الرصيد السالب. */
const SLOW_MOVING_STATUS_OPTIONS: FilterOption[] = [
  { value: "fast", label: "سريع الحركة" },
  { value: "medium", label: "متوسط الحركة" },
  { value: "slow", label: "بطيء الحركة" },
  { value: "stagnant", label: "راكد" },
  { value: "dead", label: "ميت" },
  { value: "never_moved", label: "لم يتحرك أبداً" },
  { value: "negative_balance", label: "رصيد سالب" },
  { value: "no_cost", label: "بلا تكلفة" },
];

function statusOptionsFor(set: ReportFilterSet): FilterOption[] {
  if (set === "inventory_low_stock") return LOW_STOCK_STATUS_OPTIONS;
  if (set === "inventory_slow_moving") return SLOW_MOVING_STATUS_OPTIONS;
  return INVOICE_STATUS_OPTIONS;
}

type OptionSource = "customers" | "suppliers" | "products" | "warehouses" | "categories";

function remoteOptions(source: OptionSource) {
  return async (search: string): Promise<FilterOption[]> => {
    const rows = (await searchReportFilterOptions({
      data: { source, search: search || undefined },
    })) as Array<{ id: string; label: string; secondaryLabel?: string | null }>;
    return rows.map((row) => ({
      value: row.id,
      label: row.label,
      description: row.secondaryLabel ?? undefined,
    }));
  };
}

const LOADERS: Record<OptionSource, (search: string) => Promise<FilterOption[]>> = {
  customers: remoteOptions("customers"),
  suppliers: remoteOptions("suppliers"),
  products: remoteOptions("products"),
  warehouses: remoteOptions("warehouses"),
  categories: remoteOptions("categories"),
};

function filterDefinitions(set: ReportFilterSet): FilterDefinition[] {
  const products: FilterDefinition = {
    key: "products",
    label: "الصنف",
    type: "multi-select",
    loadOptions: LOADERS.products,
  };
  switch (set) {
    case "sales_by_customer":
      return [
        {
          key: "customers",
          label: "العميل",
          type: "multi-select",
          loadOptions: LOADERS.customers,
        },
        {
          key: "warehouses",
          label: "المستودع",
          type: "multi-select",
          loadOptions: LOADERS.warehouses,
        },
        products,
        { key: "pm", label: "طريقة الدفع", type: "multi-select", options: PAYMENT_OPTIONS },
        {
          key: "status",
          label: "حالة الفاتورة",
          type: "multi-select",
          options: INVOICE_STATUS_OPTIONS,
        },
        {
          key: "cs",
          label: "حالة التحصيل / المرتجع",
          type: "select",
          options: COLLECTION_STATUS_FILTER_OPTIONS,
          placeholder: "الكل",
        },
        {
          key: "ms",
          label: "الحد الأدنى لصافي المبيعات",
          type: "text",
          placeholder: "مثال: 50000",
        },
        {
          key: "xw",
          label: "استبعاد العميل النقدي العام",
          type: "boolean",
        },
      ];
    case "sales":
    case "purchases":
      return [
        set === "purchases"
          ? {
              key: "suppliers",
              label: "المورد",
              type: "multi-select",
              loadOptions: LOADERS.suppliers,
            }
          : {
              key: "customers",
              label: "العميل",
              type: "multi-select",
              loadOptions: LOADERS.customers,
            },
        products,
        { key: "pm", label: "طريقة الدفع", type: "multi-select", options: PAYMENT_OPTIONS },
        {
          key: "status",
          label: "حالة الفاتورة",
          type: "multi-select",
          options: INVOICE_STATUS_OPTIONS,
        },
      ];
    case "inventory":
      return [
        products,
        {
          key: "warehouses",
          label: "المستودع",
          type: "multi-select",
          loadOptions: LOADERS.warehouses,
        },
      ];
    case "inventory_low_stock":
    case "inventory_slow_moving":
      return [
        products,
        {
          key: "warehouses",
          label: "المستودع",
          type: "multi-select",
          loadOptions: LOADERS.warehouses,
        },
        {
          key: "categories",
          label: "التصنيف",
          type: "multi-select",
          loadOptions: LOADERS.categories,
        },
        {
          key: "status",
          label: set === "inventory_low_stock" ? "حالة الرصيد" : "تصنيف الحركة",
          type: "multi-select",
          options: statusOptionsFor(set),
        },
      ];
    case "supplier_items":
      return [
        {
          key: "suppliers",
          label: "المورد",
          type: "multi-select",
          loadOptions: LOADERS.suppliers,
        },
        products,
        {
          key: "warehouses",
          label: "المستودع",
          type: "multi-select",
          loadOptions: LOADERS.warehouses,
        },
        {
          key: "categories",
          label: "التصنيف",
          type: "multi-select",
          loadOptions: LOADERS.categories,
        },
      ];
    case "products_only":
      return [products];
    case "customers_only":
      return [
        { key: "customers", label: "العميل", type: "multi-select", loadOptions: LOADERS.customers },
      ];
    default:
      return [];
  }
}

export interface ReportToolbarProps {
  filterSet: ReportFilterSet;
  /** إخفاء منتقي الفترة للتقارير التي تمثل الوضع الحالي (مثل الأصناف المنخفضة). */
  showPeriod?: boolean;
  showCompare?: boolean;
  showSearch?: boolean;
  searchPlaceholder?: string;
  loading?: boolean;
  columns?: ReportColumnDefinition[];
  columnVisibility?: Record<string, boolean>;
  onChangeVisibility?: (visibility: Record<string, boolean>) => void;
  onResetVisibility?: () => void;
  visibleColumnsCount?: number;
  currentView?: ReportViewTemplateType;
  /** بدونه لا يظهر مبدّل الجدول والرسم. */
  onViewChange?: (view: ReportViewTemplateType) => void;
  onPrint?: () => void;
  onExport?: () => void;
  /** يُكتب في أسماء الشرائح عند اختيار عنصر واحد. */
  className?: string;
}

function useChips(
  state: ReportUrlState,
  update: (patch: Partial<ReportUrlState>) => void,
  statusOptions: FilterOption[],
) {
  return useMemo(() => {
    const list: Array<{ key: string; label: string; clear: () => void }> = [];
    const count = (n: number) => toSystemDigits(String(n));
    const pick = (options: FilterOption[], ids: string[]) =>
      ids.length === 1
        ? (options.find((o) => o.value === ids[0])?.label ?? count(1))
        : `${count(ids.length)} محدد`;
    const entity = (key: string, label: string, ids: string[], patch: Partial<ReportUrlState>) => {
      if (ids.length)
        list.push({
          key,
          label: `${label}: ${count(ids.length)} محدد`,
          clear: () => update(patch),
        });
    };
    entity("customers", "العميل", state.customerIds, { customerIds: [] });
    entity("suppliers", "المورد", state.supplierIds, { supplierIds: [] });
    entity("products", "الصنف", state.productIds, { productIds: [] });
    entity("warehouses", "المستودع", state.warehouseIds, { warehouseIds: [] });
    entity("categories", "التصنيف", state.categoryIds ?? [], { categoryIds: [] });
    if (state.paymentMethods.length)
      list.push({
        key: "pm",
        label: `طريقة الدفع: ${pick(PAYMENT_OPTIONS, state.paymentMethods)}`,
        clear: () => update({ paymentMethods: [] }),
      });
    if (state.statuses.length)
      list.push({
        key: "status",
        label: `الحالة: ${pick(statusOptions, state.statuses)}`,
        clear: () => update({ statuses: [] }),
      });
    if (state.params?.cs) {
      const label =
        COLLECTION_STATUS_FILTER_OPTIONS.find((o) => o.value === String(state.params.cs))?.label ??
        "محدد";
      list.push({
        key: "cs",
        label: `التحصيل: ${label}`,
        clear: () => {
          const next = { ...(state.params ?? {}) };
          delete next.cs;
          update({ params: next });
        },
      });
    }
    if (typeof state.params?.ms === "number" && state.params.ms > 0) {
      list.push({
        key: "ms",
        label: `أقل صافي: ${count(state.params.ms)}`,
        clear: () => {
          const next = { ...(state.params ?? {}) };
          delete next.ms;
          update({ params: next });
        },
      });
    }
    if (state.params?.xw === 1) {
      list.push({
        key: "xw",
        label: "بدون العميل النقدي",
        clear: () => {
          const next = { ...(state.params ?? {}) };
          delete next.xw;
          update({ params: next });
        },
      });
    }
    return list;
  }, [state, update, statusOptions]);
}

/**
 * شريط أدوات التقرير الموحّد والثابت عند التمرير.
 *
 * يجمع ما كان في شريطين: الفترة والمقارنة، والبحث، والفلترة، والأعمدة،
 * وطريقة العرض، والطباعة والتصدير، ثم شرائح الفلاتر النشطة تحته.
 * على الجوال تبقى الفترة والبحث والفلترة، والباقي في قائمة «المزيد».
 */
export function ReportToolbar({
  filterSet,
  showPeriod = true,
  showCompare = true,
  showSearch = true,
  searchPlaceholder = "رقم الفاتورة، المرجع، الاسم...",
  loading,
  columns,
  columnVisibility,
  onChangeVisibility,
  onResetVisibility,
  visibleColumnsCount,
  currentView,
  onViewChange,
  onPrint,
  onExport,
  className,
}: ReportToolbarProps) {
  const { state, update, resetFilters } = useReportUrlState();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState(state.search);

  // البحث يُكتب في الرابط بعد توقف الكتابة، ويتبع الرابط إن تغيّر من خارج الحقل.
  useEffect(() => setSearchDraft(state.search), [state.search]);
  useEffect(() => {
    if (searchDraft === state.search) return;
    const timer = window.setTimeout(() => update({ search: searchDraft }), 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft, state.search, update]);

  const definitions = useMemo(() => filterDefinitions(filterSet), [filterSet]);

  const panelValues = useMemo<FilterValues>(() => {
    const values: FilterValues = {};
    const set = (key: string, ids: string[]) => {
      const encoded = encodeMultiValue(ids);
      if (encoded) values[key] = encoded;
    };
    set("customers", state.customerIds);
    set("suppliers", state.supplierIds);
    set("products", state.productIds);
    set("warehouses", state.warehouseIds);
    set("categories", state.categoryIds ?? []);
    set("pm", state.paymentMethods);
    set("status", state.statuses);
    if (state.params?.cs) values.cs = String(state.params.cs);
    if (typeof state.params?.ms === "number" && state.params.ms > 0) {
      values.ms = String(state.params.ms);
    }
    if (state.params?.xw === 1) values.xw = "true";
    return values;
  }, [state]);

  const applyPanel = (values: FilterValues) => {
    const keys = new Set(definitions.map((d) => d.key));
    const read = (key: string) => (keys.has(key) ? decodeMultiValue(values[key]) : []);
    const nextParams: Record<string, number> = { ...(state.params ?? {}) };
    if (keys.has("cs")) {
      const csNum = Number(values.cs);
      if (Number.isInteger(csNum) && csNum >= 1 && csNum <= 5) nextParams.cs = csNum;
      else delete nextParams.cs;
    }
    if (keys.has("ms")) {
      const rawMs = typeof values.ms === "string" ? values.ms.replace(/[,\s]/g, "") : "";
      const msNum = Number(rawMs);
      if (rawMs && Number.isFinite(msNum) && msNum > 0) nextParams.ms = msNum;
      else delete nextParams.ms;
    }
    if (keys.has("xw")) {
      if (values.xw === "true") nextParams.xw = 1;
      else delete nextParams.xw;
    }
    update({
      customerIds: read("customers"),
      supplierIds: read("suppliers"),
      productIds: read("products"),
      warehouseIds: read("warehouses"),
      categoryIds: read("categories"),
      paymentMethods: read("pm"),
      statuses: read("status"),
      params: nextParams,
    });
    setFiltersOpen(false);
  };

  const chips = useChips(state, update, statusOptionsFor(filterSet));
  const activeCount = countEntityFilters(state);
  const hasAnything = activeCount > 0 || Boolean(state.search) || state.compare !== "none";
  const hasColumns = Boolean(columns && columns.length && onChangeVisibility);
  const isChart = currentView === "chart";

  return (
    <div
      data-report-toolbar
      className={cn(
        "sticky top-0 z-20 -mx-2 flex flex-col gap-1.5 border-b border-border/70 bg-card/95 px-2 py-2 backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:-mx-3 sm:px-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {showPeriod ? (
          <PeriodControl
            from={state.from}
            to={state.to}
            lang="ar"
            onChange={(next) => update({ from: next.from, to: next.to })}
            compare={showCompare ? state.compare : undefined}
            onCompareChange={showCompare ? (compare) => update({ compare }) : undefined}
          />
        ) : null}

        {showSearch ? (
          <div className="relative min-w-[150px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3"
              aria-hidden
            />
            <Input
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder={searchPlaceholder}
              className="h-9 rounded-full text-xs ltr:pl-8 rtl:pr-8"
              aria-label="بحث في التقرير"
            />
          </div>
        ) : (
          <div className="flex-1" />
        )}

        {definitions.length ? (
          <Button
            type="button"
            size="sm"
            variant={activeCount ? "default" : "outline"}
            className="h-9 gap-1.5 rounded-full px-3.5 text-xs"
            onClick={() => setFiltersOpen(true)}
          >
            <ListFilter className="size-3.5" aria-hidden />
            <span>فلترة</span>
            {activeCount ? (
              <span className="rounded-full bg-primary-foreground/20 px-1.5 text-[10px] font-bold">
                {toSystemDigits(String(activeCount))}
              </span>
            ) : null}
          </Button>
        ) : null}

        {/* ── أدوات الشاشات المتوسطة فأكبر ── */}
        <div className="hidden items-center gap-1.5 md:flex">
          {hasColumns ? (
            <ReportColumnVisibilityButton
              columns={columns}
              columnVisibility={columnVisibility}
              onChangeVisibility={onChangeVisibility}
              onResetVisibility={onResetVisibility}
              visibleCount={visibleColumnsCount}
              totalCount={columns?.length}
              className="h-9 rounded-full"
            />
          ) : null}
          {onViewChange ? (
            <TemplateTypeIndicator currentView={currentView} onViewChange={onViewChange} />
          ) : null}
          {onPrint ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onPrint}
              disabled={loading}
              className="h-9 gap-1.5 rounded-full px-3 text-xs"
              title="طباعة التقرير"
            >
              <Printer className="size-3.5" aria-hidden />
              <span className="hidden lg:inline">طباعة</span>
            </Button>
          ) : null}
          {onExport ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onExport}
              disabled={loading}
              className="h-9 gap-1.5 rounded-full px-3 text-xs"
              title="تصدير التقرير"
            >
              <Download className="size-3.5" aria-hidden />
              <span className="hidden lg:inline">تصدير</span>
            </Button>
          ) : null}
        </div>

        {/* ── قائمة «المزيد» على الجوال ── */}
        {hasColumns || onViewChange || onPrint || onExport ? (
          <div className="md:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-9 w-9 rounded-full p-0"
                  aria-label="المزيد"
                  title="المزيد"
                >
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44 text-xs">
                {hasColumns ? (
                  <DropdownMenuItem onSelect={() => setColumnsOpen(true)}>
                    <SlidersHorizontal className="size-3.5" aria-hidden />
                    الأعمدة
                  </DropdownMenuItem>
                ) : null}
                {onViewChange ? (
                  <DropdownMenuItem
                    onSelect={() => onViewChange(isChart ? "detailed_table" : "chart")}
                  >
                    {isChart ? (
                      <Table2 className="size-3.5" aria-hidden />
                    ) : (
                      <BarChart3 className="size-3.5" aria-hidden />
                    )}
                    {isChart ? "عرض الجدول" : "عرض الرسم البياني"}
                  </DropdownMenuItem>
                ) : null}
                {(hasColumns || onViewChange) && (onPrint || onExport) ? (
                  <DropdownMenuSeparator />
                ) : null}
                {onPrint ? (
                  <DropdownMenuItem onSelect={onPrint} disabled={loading}>
                    <Printer className="size-3.5" aria-hidden />
                    طباعة
                  </DropdownMenuItem>
                ) : null}
                {onExport ? (
                  <DropdownMenuItem onSelect={onExport} disabled={loading}>
                    <Download className="size-3.5" aria-hidden />
                    تصدير
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            {hasColumns ? (
              <ReportColumnVisibilityButton
                hideTrigger
                open={columnsOpen}
                onOpenChange={setColumnsOpen}
                columns={columns}
                columnVisibility={columnVisibility}
                onChangeVisibility={onChangeVisibility}
                onResetVisibility={onResetVisibility}
              />
            ) : null}
          </div>
        ) : null}

        {loading ? (
          <Loader2
            className="size-4 animate-spin text-muted-foreground"
            aria-label="جارٍ تحميل البيانات"
          />
        ) : null}
      </div>

      {chips.length || hasAnything ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/10 py-0.5 pe-1 ps-2.5 text-[11px] font-medium text-primary"
            >
              {chip.label}
              <button
                type="button"
                onClick={chip.clear}
                className="grid size-4 place-items-center rounded-full hover:bg-primary/20"
                aria-label={`إزالة ${chip.label}`}
              >
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
          {hasAnything ? (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[11px] font-bold text-muted-foreground transition hover:text-rose-600"
            >
              مسح الكل
            </button>
          ) : null}
        </div>
      ) : null}

      {definitions.length ? (
        <RecordsFilterPanel
          open={filtersOpen}
          onClose={() => setFiltersOpen(false)}
          definitions={definitions}
          values={panelValues}
          onSubmit={applyPanel}
          title="فلترة التقرير"
        />
      ) : null}
    </div>
  );
}
