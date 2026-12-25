import { useEffect, useMemo, useState } from "react";
import {
  BadgePercent,
  Coins,
  FileText,
  ListFilter,
  Loader2,
  Package,
  RefreshCw,
  Search,
  TicketPercent,
  TrendingUp,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PeriodControl } from "@/components/ui/period-control";
import { RecordsFilterPanel } from "@/components/ui/records-panels";
import type { FilterDefinition, FilterOption, FilterValues } from "@/components/ui/table-toolbar";
import { DashboardStatCard } from "@/components/dashboard/dashboard-sections";
import { useCanViewReportCost } from "@/hooks/use-can-view-report-cost";
import { useReportCompanyInfo } from "@/hooks/use-report-company-info";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { PAYMENT_METHOD_CATALOG } from "@/lib/payments/payment-methods";
import { decodeMultiValue, encodeMultiValue } from "@/lib/records/multi-value";
import { compareModeLabel, resolveComparePeriod } from "@/lib/reports/report-period";
import { buildReportKpis, reportKpiDomain, type ReportKpi } from "@/lib/reports/report-kpis";
import { countEntityFilters } from "@/lib/reports/report-url-state";
import {
  executePurchasesGroupedReport,
  executeSalesGroupedReport,
  searchReportFilterOptions,
} from "@/lib/reports/report-execution.functions";
import type { ReportDefinition } from "@/lib/reports/types";
import { useReportUrlState } from "./use-report-url-state";

/**
 * شريط مساحة التقرير الموحد (المرحلة 1.2).
 *
 * - الفترة بمنتقي الفترة المشترك (نفس منتقي نقطة البيع ومتنقل لوحة التحكم)
 *   مع المقارنة بالفترة السابقة أو بالعام الماضي.
 * - البحث، وزر «فلترة» يفتح شيت الفلترة الموحد للسجلات مع اختيار متعدد
 *   يبحث في الخادم (لا يقتصر على أول 100 عميل أو صنف).
 * - بطاقات مؤشرات من إجماليات الخادم، مع نسبة التغير عن فترة المقارنة.
 *
 * كل الحالة في الرابط، فهي واحدة في الجدول والتجميع والرسم.
 */

const PAYMENT_OPTIONS: FilterOption[] = Array.from(
  new Map(
    PAYMENT_METHOD_CATALOG.map((method) => [
      method.legacyValue,
      { value: method.legacyValue, label: method.nameAr },
    ]),
  ).values(),
);

const STATUS_OPTIONS: FilterOption[] = [
  { value: "draft", label: "مسودة" },
  { value: "confirmed", label: "مؤكدة" },
  { value: "completed", label: "مكتملة" },
  { value: "cancelled", label: "ملغاة" },
  { value: "returned", label: "مرتجعة" },
];

type OptionSource = "customers" | "suppliers" | "products";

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
};

const KPI_ICONS: Record<string, React.ReactNode> = {
  netSales: <Coins />,
  netPurchases: <Coins />,
  invoiceCount: <FileText />,
  itemDiscounts: <TicketPercent />,
  grossMargin: <TrendingUp />,
  marginPercentage: <BadgePercent />,
  additionalCosts: <TicketPercent />,
  inventoryCost: <Package />,
};

function formatKpi(kpi: ReportKpi, currency: string): string {
  if (kpi.value === null) return "—";
  if (kpi.kind === "count") return toSystemDigits(String(Math.round(kpi.value)));
  if (kpi.kind === "percent") return `${toSystemDigits(kpi.value.toFixed(1))}%`;
  return `${formatAmountNumber(kpi.value)} ${currency}`.trim();
}

/** إجماليات الفترة الحالية وفترة المقارنة من نفس دوال الخادم التي تبني التقرير. */
function useReportTotals(
  domain: "sales" | "purchases" | null,
  reportId: string,
  filters: Record<string, unknown>,
  compareRange: { from: string; to: string } | null,
) {
  const [current, setCurrent] = useState<Record<string, unknown> | null>(null);
  const [previous, setPrevious] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  const compareFrom = compareRange?.from;
  const compareTo = compareRange?.to;

  useEffect(() => {
    if (!domain) return;
    let active = true;
    const run = (periodFilters: Record<string, unknown>) => {
      const request = {
        reportId,
        filters: periodFilters,
        pagination: { page: 1, pageSize: 1 },
      };
      return domain === "purchases"
        ? executePurchasesGroupedReport({
            data: { ...request, sort: { field: "net_purchases", order: "desc" as const } },
          })
        : executeSalesGroupedReport({
            data: { ...request, sort: { field: "net_sales", order: "desc" as const } },
          });
    };
    setLoading(true);
    Promise.all([
      run(filters),
      compareFrom && compareTo
        ? run({ ...filters, startDate: compareFrom, endDate: compareTo })
        : Promise.resolve(null),
    ])
      .then(([now, before]) => {
        if (!active) return;
        setCurrent(((now as any)?.metrics ?? null) as Record<string, unknown> | null);
        setPrevious(((before as any)?.metrics ?? null) as Record<string, unknown> | null);
      })
      .catch(() => {
        if (!active) return;
        // الخطأ يظهر في جدول التقرير نفسه؛ البطاقات تبقى فارغة بدل أرقام خاطئة.
        setCurrent(null);
        setPrevious(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [domain, reportId, filters, compareFrom, compareTo, nonce]);

  return { current, previous, loading, refresh: () => setNonce((n) => n + 1) };
}

export interface ReportWorkspaceBarProps {
  definition: ReportDefinition;
  /** يعيد تحميل بيانات القالب (الجدول أو التجميع أو الرسم). */
  onRefresh?: () => void;
  loading?: boolean;
}

export function ReportWorkspaceBar({ definition, onRefresh, loading }: ReportWorkspaceBarProps) {
  const { state, filters, update, resetFilters } = useReportUrlState();
  const { currencySymbol } = useReportCompanyInfo();
  const canViewCost = useCanViewReportCost();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchDraft, setSearchDraft] = useState(state.search);

  const domain = reportKpiDomain(definition);
  const isPurchases = domain === "purchases";

  // البحث يُكتب في الرابط بعد توقف الكتابة، ويتبع الرابط إن تغيّر من خارج الحقل.
  useEffect(() => setSearchDraft(state.search), [state.search]);
  useEffect(() => {
    if (searchDraft === state.search) return;
    const timer = window.setTimeout(() => update({ search: searchDraft }), 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft, state.search, update]);

  const compareRange = useMemo(
    () => resolveComparePeriod({ from: state.from, to: state.to }, state.compare),
    [state.from, state.to, state.compare],
  );
  const totals = useReportTotals(domain, definition.id, filters, compareRange);
  const kpis = useMemo(
    () =>
      domain
        ? buildReportKpis(domain, totals.current, compareRange ? totals.previous : null, {
            canViewCost,
          })
        : [],
    [domain, totals.current, totals.previous, compareRange, canViewCost],
  );

  const definitions = useMemo<FilterDefinition[]>(() => {
    const defs: FilterDefinition[] = [];
    if (isPurchases) {
      defs.push({
        key: "suppliers",
        label: "المورد",
        type: "multi-select",
        loadOptions: LOADERS.suppliers,
      });
    } else {
      defs.push({
        key: "customers",
        label: "العميل",
        type: "multi-select",
        loadOptions: LOADERS.customers,
      });
    }
    defs.push(
      { key: "products", label: "الصنف", type: "multi-select", loadOptions: LOADERS.products },
      { key: "pm", label: "طريقة الدفع", type: "multi-select", options: PAYMENT_OPTIONS },
      { key: "status", label: "حالة الفاتورة", type: "multi-select", options: STATUS_OPTIONS },
    );
    return defs;
  }, [isPurchases]);

  const panelValues = useMemo<FilterValues>(() => {
    const values: FilterValues = {};
    const set = (key: string, ids: string[]) => {
      const encoded = encodeMultiValue(ids);
      if (encoded) values[key] = encoded;
    };
    set("customers", state.customerIds);
    set("suppliers", state.supplierIds);
    set("products", state.productIds);
    set("pm", state.paymentMethods);
    set("status", state.statuses);
    return values;
  }, [state]);

  const applyPanel = (values: FilterValues) => {
    update({
      customerIds: isPurchases ? [] : decodeMultiValue(values.customers),
      supplierIds: isPurchases ? decodeMultiValue(values.suppliers) : [],
      productIds: decodeMultiValue(values.products),
      paymentMethods: decodeMultiValue(values.pm),
      statuses: decodeMultiValue(values.status),
    });
    setFiltersOpen(false);
  };

  const chips = useMemo(() => {
    const list: Array<{ key: string; label: string; clear: () => void }> = [];
    const count = (n: number) => toSystemDigits(String(n));
    const pick = (options: FilterOption[], ids: string[]) =>
      ids.length === 1
        ? (options.find((o) => o.value === ids[0])?.label ?? count(1))
        : `${count(ids.length)} محدد`;
    if (state.customerIds.length)
      list.push({
        key: "customers",
        label: `العميل: ${count(state.customerIds.length)} محدد`,
        clear: () => update({ customerIds: [] }),
      });
    if (state.supplierIds.length)
      list.push({
        key: "suppliers",
        label: `المورد: ${count(state.supplierIds.length)} محدد`,
        clear: () => update({ supplierIds: [] }),
      });
    if (state.productIds.length)
      list.push({
        key: "products",
        label: `الصنف: ${count(state.productIds.length)} محدد`,
        clear: () => update({ productIds: [] }),
      });
    if (state.paymentMethods.length)
      list.push({
        key: "pm",
        label: `طريقة الدفع: ${pick(PAYMENT_OPTIONS, state.paymentMethods)}`,
        clear: () => update({ paymentMethods: [] }),
      });
    if (state.statuses.length)
      list.push({
        key: "status",
        label: `الحالة: ${pick(STATUS_OPTIONS, state.statuses)}`,
        clear: () => update({ statuses: [] }),
      });
    return list;
  }, [state, update]);

  const activeCount = countEntityFilters(state);
  const hasAnything = activeCount > 0 || Boolean(state.search) || state.compare !== "none";

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-xs">
        <PeriodControl
          from={state.from}
          to={state.to}
          lang="ar"
          onChange={(next) => update({ from: next.from, to: next.to })}
          compare={state.compare}
          onCompareChange={(compare) => update({ compare })}
        />

        <div className="relative min-w-[180px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground ltr:left-3 rtl:right-3"
            aria-hidden
          />
          <Input
            value={searchDraft}
            onChange={(event) => setSearchDraft(event.target.value)}
            placeholder="رقم الفاتورة، المرجع، الاسم..."
            className="h-9 rounded-full text-xs ltr:pl-8 rtl:pr-8"
            aria-label="بحث في التقرير"
          />
        </div>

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

        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-9 w-9 rounded-full p-0"
          onClick={() => {
            onRefresh?.();
            totals.refresh();
          }}
          disabled={loading}
          title="تحديث البيانات"
          aria-label="تحديث البيانات"
        >
          {loading || totals.loading ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-4" aria-hidden />
          )}
        </Button>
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

      {kpis.length ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {kpis.map((kpi) => (
            <DashboardStatCard
              key={kpi.key}
              title={kpi.label}
              value={formatKpi(kpi, currencySymbol)}
              subtitle={
                kpi.hint ??
                (compareRange && kpi.previous !== null
                  ? `${compareModeLabel(state.compare)}: ${formatKpi(
                      { ...kpi, value: kpi.previous },
                      currencySymbol,
                    )}`
                  : undefined)
              }
              icon={KPI_ICONS[kpi.key]}
              tone={kpi.tone}
              loading={totals.loading && !totals.current}
              trend={
                compareRange && kpi.direction !== "neutral"
                  ? {
                      value:
                        kpi.changePct === null
                          ? kpi.direction === "up"
                            ? "جديد"
                            : "—"
                          : `${toSystemDigits(Math.abs(kpi.changePct).toFixed(1))}%`,
                      direction: kpi.direction,
                      isPositive: kpi.isPositive,
                      label: `عن ${compareModeLabel(state.compare)}`,
                    }
                  : undefined
              }
            />
          ))}
        </div>
      ) : null}

      <RecordsFilterPanel
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        definitions={definitions}
        values={panelValues}
        onSubmit={applyPanel}
        title="فلترة التقرير"
      />
    </div>
  );
}
