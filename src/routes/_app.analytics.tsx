import { ModuleGuard } from "@/lib/modules";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Archive,
  BadgePercent,
  Boxes,
  CalendarClock,
  CircleDollarSign,
  Clock3,
  Coins,
  Crown,
  Flame,
  Gauge,
  HandCoins,
  LayoutDashboard,
  Layers,
  PackageX,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Tags,
  TrendingDown,
  TrendingUp,
  Truck,
  UserMinus,
  UserPlus,
  Users,
  Wallet,
  Warehouse,
} from "lucide-react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from "recharts";
import { PageHeader } from "@/components/page-header";
import { PeriodControl } from "@/components/ui/period-control";
import { SegmentedTabs } from "@/components/ui/segmented-tabs";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { dateKey } from "@/components/dashboard/dashboard-period";
import { useI18n } from "@/lib/i18n";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { paymentMethodLabel } from "@/lib/payments/payment-methods";
import {
  compareModeLabel,
  isCompareMode,
  resolveComparePeriod,
  type ReportCompareMode,
} from "@/lib/reports/report-period";
import {
  computeAnalytics,
  formatHour,
  type AnalyticsResult,
  type Metric,
} from "@/lib/analytics/analytics-engine";
import { fetchPeriodRows, fetchSnapshot } from "@/lib/analytics/analytics-data";
import {
  ChartCard,
  ChartTooltip,
  DonutBreakdown,
  EmptyChart,
  GrowBar,
  InsightStrip,
  MiniToggle,
  PeakHeatmap,
  ProfitFlow,
  RankBadge,
  RankedList,
  RingGauge,
  StatTile,
} from "@/components/analytics/analytics-kit";
import {
  CHART_ANIMATION,
  colorAt,
  compactNumber,
  countText,
  percentText,
} from "@/components/analytics/analytics-format";
import { useToastMessage } from "@/hooks/use-toast-message";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_app/analytics")({
  head: () => ({ meta: [{ title: "Analytics — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="analytics">
      <AnalyticsPage />
    </ModuleGuard>
  ),
});

type AnalyticsTab = "overview" | "sales" | "products" | "customers" | "inventory" | "expenses";
const TABS: AnalyticsTab[] = [
  "overview",
  "sales",
  "products",
  "customers",
  "inventory",
  "expenses",
];
const STORAGE_KEY = "analytics.view.v2";

interface ViewState {
  from: string;
  to: string;
  compare: ReportCompareMode;
  tab: AnalyticsTab;
}

function defaultView(): ViewState {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 29);
  return { from: dateKey(from), to: dateKey(to), compare: "previous", tab: "overview" };
}

function readView(): ViewState {
  const base = defaultView();
  if (typeof window === "undefined") return base;
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return base;
    return {
      // الفترة المخصصة تُحفظ، والافتراضية تتجدد يوميًا (آخر 30 يومًا حتى اليوم).
      from: raw.pinned && typeof raw.from === "string" ? raw.from : base.from,
      to: raw.pinned && typeof raw.to === "string" ? raw.to : base.to,
      compare: isCompareMode(raw.compare) ? raw.compare : base.compare,
      tab: TABS.includes(raw.tab) ? raw.tab : base.tab,
    };
  } catch {
    return base;
  }
}

function AnalyticsPage() {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [view, setView] = useState<ViewState>(readView);
  const [pinned, setPinned] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...view, pinned }));
    } catch {
      /* التخزين غير متاح — لا شيء */
    }
  }, [view, pinned]);

  const range = useMemo(() => ({ from: view.from, to: view.to }), [view.from, view.to]);
  const compareRange = useMemo(
    () => resolveComparePeriod(range, view.compare),
    [range, view.compare],
  );

  const snapshotQuery = useQuery({
    queryKey: ["analytics", "snapshot"],
    queryFn: fetchSnapshot,
    staleTime: 5 * 60_000,
  });
  const currentQuery = useQuery({
    queryKey: ["analytics", "period", range.from, range.to],
    queryFn: () => fetchPeriodRows(range),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
  const previousQuery = useQuery({
    queryKey: ["analytics", "period", compareRange?.from, compareRange?.to],
    queryFn: () => fetchPeriodRows(compareRange!),
    enabled: Boolean(compareRange),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const isError = snapshotQuery.isError || currentQuery.isError || previousQuery.isError;
  useToastMessage(
    isError
      ? t(
          "تعذّر تحميل بيانات التحليلات. حدّث الصفحة للمحاولة مجددًا.",
          "Could not load analytics data. Refresh the page to try again.",
        )
      : null,
    "error",
  );

  const result = useMemo<AnalyticsResult | null>(() => {
    if (!currentQuery.data || !snapshotQuery.data) return null;
    return computeAnalytics({
      range,
      current: currentQuery.data,
      compareRange,
      previous: compareRange ? (previousQuery.data ?? null) : null,
      snapshot: snapshotQuery.data,
      isAr,
      paymentLabel: (m) => (m ? paymentMethodLabel(m, isAr ? "ar" : "en") : t("آجل", "Credit")),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentQuery.data, previousQuery.data, snapshotQuery.data, range, compareRange, isAr]);

  const loading =
    !result || currentQuery.isFetching || snapshotQuery.isFetching || previousQuery.isFetching;
  const updatedAt = currentQuery.dataUpdatedAt
    ? new Date(currentQuery.dataUpdatedAt).toLocaleTimeString(isAr ? "ar" : "en", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  const refresh = () => {
    void snapshotQuery.refetch();
    void currentQuery.refetch();
    if (compareRange) void previousQuery.refetch();
  };

  const tabItems = [
    { value: "overview" as const, label: t("نظرة عامة", "Overview"), icon: <LayoutDashboard /> },
    { value: "sales" as const, label: t("المبيعات", "Sales"), icon: <ShoppingCart /> },
    { value: "products" as const, label: t("الأصناف", "Products"), icon: <Tags /> },
    { value: "customers" as const, label: t("العملاء", "Customers"), icon: <Users /> },
    { value: "inventory" as const, label: t("المخزون", "Inventory"), icon: <Boxes /> },
    { value: "expenses" as const, label: t("المصروفات", "Expenses"), icon: <Receipt /> },
  ];

  const granularityLabel = result
    ? {
        day: t("تجميع يومي", "Daily"),
        week: t("تجميع أسبوعي", "Weekly"),
        month: t("تجميع شهري", "Monthly"),
      }[result.granularity]
    : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        title={t("التحليلات", "Analytics")}
        subtitle={t(
          "تحليل تشغيلي صافي بدون الضريبة — المرجع المحاسبي المعتمد للأرباح هو قائمة الدخل",
          "Operational analytics (net of VAT) — Income Statement is the official profit reference",
        )}
        actions={
          <button
            type="button"
            onClick={refresh}
            className="inline-flex h-9 items-center gap-2 rounded-full border border-border/70 bg-surface px-3.5 text-[11px] font-bold text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
          >
            <RefreshCw className={cn("size-3.5", loading && result && "animate-spin")} />
            <span className="hidden sm:inline">
              {updatedAt
                ? `${t("آخر تحديث", "Updated")} ${toSystemDigits(updatedAt)}`
                : t("تحديث", "Refresh")}
            </span>
          </button>
        }
      />

      {/* شريط الفترة والمقارنة */}
      <div className="analytics-rise flex flex-wrap items-center gap-2 rounded-3xl border border-border/70 bg-card p-2.5 shadow-sm">
        <PeriodControl
          from={view.from}
          to={view.to}
          lang={lang}
          onChange={(next) => {
            setPinned(true);
            setView((v) => ({ ...v, from: next.from, to: next.to }));
          }}
          compare={view.compare}
          onCompareChange={(compare) => setView((v) => ({ ...v, compare }))}
        />
        <div className="ms-auto flex flex-wrap items-center gap-1.5 text-[11px]">
          {granularityLabel ? (
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-muted/60 px-3 font-semibold text-muted-foreground">
              <CalendarClock className="size-3.5" />
              {granularityLabel} · {toSystemDigits(result!.days)} {t("يوم", "days")}
            </span>
          ) : null}
          {compareRange ? (
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-amber-500/10 px-3 font-semibold text-amber-700 dark:text-amber-300">
              {t("مقارنة مع", "vs")} {compareModeLabel(view.compare, isAr)}
            </span>
          ) : null}
        </div>
      </div>

      <KpiGrid result={result} loading={loading} isAr={isAr} compare={Boolean(compareRange)} />

      {result ? <InsightStrip insights={result.insights} isAr={isAr} /> : null}

      <SegmentedTabs
        value={view.tab}
        onChange={(tab) => setView((v) => ({ ...v, tab }))}
        items={tabItems}
        ariaLabel={t("أقسام التحليلات", "Analytics sections")}
        className="analytics-rise sticky top-2 z-10 bg-card/85 shadow-sm backdrop-blur-md"
      />

      {!result ? (
        <LoadingGrid />
      ) : (
        <div key={`${view.tab}-${range.from}-${range.to}-${view.compare}`}>
          {view.tab === "overview" && <OverviewTab r={result} isAr={isAr} />}
          {view.tab === "sales" && <SalesTab r={result} isAr={isAr} />}
          {view.tab === "products" && <ProductsTab r={result} isAr={isAr} />}
          {view.tab === "customers" && <CustomersTab r={result} isAr={isAr} />}
          {view.tab === "inventory" && <InventoryTab r={result} isAr={isAr} />}
          {view.tab === "expenses" && <ExpensesTab r={result} isAr={isAr} />}
        </div>
      )}
    </div>
  );
}

/* ================================================================== */
/* المؤشرات                                                            */
/* ================================================================== */

function trendOf(m: Metric, compare: boolean, isAr: boolean, goodWhenUp = true) {
  if (!compare) return undefined;
  if (m.change == null) {
    return { value: "—", direction: "neutral" as const, label: isAr ? "لا مقارنة" : "n/a" };
  }
  const dir = Math.abs(m.change) < 0.05 ? "neutral" : m.change > 0 ? "up" : "down";
  return {
    value: percentText(Math.abs(m.change)),
    direction: dir as "up" | "down" | "neutral",
    isPositive: dir === "neutral" ? undefined : m.change > 0 === goodWhenUp,
    label: isAr ? "عن المقارنة" : "vs compare",
  };
}

function KpiGrid({
  result,
  loading,
  isAr,
  compare,
}: {
  result: AnalyticsResult | null;
  loading: boolean;
  isAr: boolean;
  compare: boolean;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const k = result?.kpis;
  const z = { value: 0, previous: null, change: null } as Metric;
  const cards = [
    {
      title: t("صافي المبيعات", "Net sales"),
      metric: k?.netSales ?? z,
      type: "currency" as const,
      subtitle: k ? `${t("المرتجعات", "Returns")} ${money(k.returns.value)}` : undefined,
      icon: <CircleDollarSign />,
      tone: "info",
      highlight: true,
    },
    {
      title: t("مجمل الربح", "Gross profit"),
      metric: k?.grossProfit ?? z,
      type: "currency" as const,
      subtitle: k ? `${t("هامش", "Margin")} ${percentText(k.grossMargin.value)}` : undefined,
      icon: <Sparkles />,
      tone: "success",
    },
    {
      title: t("صافي الربح التشغيلي", "Operating profit"),
      metric: k?.netProfit ?? z,
      type: "currency" as const,
      subtitle: k ? `${t("هامش", "Margin")} ${percentText(k.netMargin.value)}` : undefined,
      icon: <Coins />,
      tone: (k?.netProfit.value ?? 0) >= 0 ? "success" : "danger",
    },
    {
      title: t("المصروفات", "Expenses"),
      metric: k?.expenses ?? z,
      type: "currency" as const,
      subtitle: k
        ? `${percentText(k.netSales.value ? (k.expenses.value / k.netSales.value) * 100 : 0)} ${t("من المبيعات", "of sales")}`
        : undefined,
      icon: <Receipt />,
      tone: "danger",
      goodWhenUp: false,
    },
    {
      title: t("عدد الفواتير", "Invoices"),
      metric: k?.orders ?? z,
      type: "count" as const,
      subtitle: k ? `${countText(k.itemsSold.value)} ${t("وحدة مباعة", "units sold")}` : undefined,
      icon: <ShoppingBag />,
      tone: "default",
    },
    {
      title: t("متوسط الفاتورة", "Average invoice"),
      metric: k?.avgOrder ?? z,
      type: "currency" as const,
      subtitle: t("قيمة السلة للفاتورة الواحدة", "Basket value per invoice"),
      icon: <ShoppingCart />,
      tone: "info",
    },
    {
      title: t("العملاء المشترون", "Buying customers"),
      metric: k?.customers ?? z,
      type: "count" as const,
      subtitle: result ? `${countText(result.customers.newCount)} ${t("جديد", "new")}` : undefined,
      icon: <Users />,
      tone: "default",
    },
    {
      title: t("نسبة التحصيل", "Collection rate"),
      metric: k?.collectionRate ?? z,
      type: "percentage" as const,
      subtitle: k ? `${t("محصّل", "Collected")} ${money(k.collected.value)}` : undefined,
      icon: <HandCoins />,
      tone: (k?.collectionRate.value ?? 100) >= 70 ? "success" : "warning",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
      {cards.map((c, i) => (
        <div
          key={c.title}
          className="analytics-rise min-w-0"
          style={{ animationDelay: `${i * 55}ms` }}
        >
          <VortexMetricCard
            title={c.title}
            value={
              c.type === "currency"
                ? money(c.metric.value)
                : c.type === "percentage"
                  ? percentText(c.metric.value)
                  : c.metric.value
            }
            type={c.type}
            currency={c.type === "currency" ? undefined : false}
            subtitle={c.subtitle}
            icon={c.icon}
            tone={c.tone}
            tinted
            highlight={c.highlight}
            loading={loading}
            trend={trendOf(c.metric, compare, isAr, c.goodWhenUp ?? true)}
            className="h-full"
          />
        </div>
      ))}
    </div>
  );
}

function LoadingGrid() {
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className={cn(
            "shimmer h-72 rounded-3xl border border-border/60 bg-muted/30",
            i === 0 && "lg:col-span-2",
          )}
        />
      ))}
    </div>
  );
}

/* ================================================================== */
/* رسوم مشتركة                                                          */
/* ================================================================== */

const axisProps = {
  stroke: "var(--muted-foreground)",
  fontSize: 10.5,
  tickLine: false,
  axisLine: false,
} as const;

function yAxis() {
  return <YAxis {...axisProps} width={44} tickFormatter={(v: number) => compactNumber(v)} />;
}

/* ================================================================== */
/* نظرة عامة                                                           */
/* ================================================================== */

type PerfMetric = "revenue" | "profit" | "orders";

function OverviewTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [metricKey, setMetricKey] = useState<PerfMetric>("revenue");
  const k = r.kpis;
  const hasCompare = Boolean(r.compareRange);
  const labels: Record<PerfMetric, string> = {
    revenue: t("صافي المبيعات", "Net sales"),
    profit: t("مجمل الربح", "Gross profit"),
    orders: t("الفواتير", "Invoices"),
  };
  const prevKey =
    metricKey === "revenue" ? "previousRevenue" : metricKey === "profit" ? "previousProfit" : null;
  const color =
    metricKey === "profit"
      ? "oklch(0.7 0.17 155)"
      : metricKey === "orders"
        ? "var(--chart-4)"
        : "var(--chart-1)";
  const fmt = metricKey === "orders" ? (v: number) => countText(v) : (v: number) => money(v);
  const totalForMetric =
    metricKey === "revenue" ? k.netSales : metricKey === "profit" ? k.grossProfit : k.orders;

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-3">
        <ChartCard
          index={0}
          className="xl:col-span-2"
          icon={<Activity />}
          title={t("منحنى الأداء", "Performance")}
          subtitle={
            <>
              {labels[metricKey]}:{" "}
              <b className="font-mono text-foreground">{fmt(totalForMetric.value)}</b>
              {totalForMetric.change != null ? (
                <span
                  className={cn(
                    "ms-2 font-bold",
                    totalForMetric.change >= 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-rose-600 dark:text-rose-400",
                  )}
                >
                  {totalForMetric.change >= 0 ? "▲" : "▼"}{" "}
                  {percentText(Math.abs(totalForMetric.change))}
                </span>
              ) : null}
            </>
          }
          actions={
            <MiniToggle
              value={metricKey}
              onChange={setMetricKey}
              items={[
                { value: "revenue", label: t("المبيعات", "Sales") },
                { value: "profit", label: t("الربح", "Profit") },
                { value: "orders", label: t("الفواتير", "Invoices") },
              ]}
            />
          }
        >
          {!r.hasData ? (
            <EmptyChart isAr={isAr} />
          ) : (
            <>
              <div className="h-72 w-full sm:h-80" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={r.timeline}
                    margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="perfFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={color} stopOpacity={0.38} />
                        <stop offset="100%" stopColor={color} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                    <XAxis dataKey="label" {...axisProps} minTickGap={18} />
                    {yAxis()}
                    <Tooltip
                      cursor={{ stroke: "var(--border)", strokeWidth: 1 }}
                      content={
                        <ChartTooltip format={fmt} formatters={{ expenses: (v) => money(v) }} />
                      }
                    />
                    {metricKey === "revenue" ? (
                      <Bar
                        dataKey="expenses"
                        name={t("المصروفات", "Expenses")}
                        fill="oklch(0.66 0.19 20)"
                        fillOpacity={0.55}
                        radius={[5, 5, 0, 0]}
                        maxBarSize={18}
                        {...CHART_ANIMATION}
                      />
                    ) : null}
                    <Area
                      type="monotone"
                      dataKey={metricKey}
                      name={labels[metricKey]}
                      stroke={color}
                      strokeWidth={2.6}
                      fill="url(#perfFill)"
                      activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)" }}
                      {...CHART_ANIMATION}
                    />
                    {hasCompare && prevKey ? (
                      <Line
                        type="monotone"
                        dataKey={prevKey}
                        name={t("فترة المقارنة", "Comparison")}
                        stroke="var(--muted-foreground)"
                        strokeWidth={1.8}
                        strokeDasharray="5 5"
                        dot={false}
                        {...CHART_ANIMATION}
                        animationBegin={250}
                      />
                    ) : null}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground">
                <Legend color={color} label={labels[metricKey]} />
                {metricKey === "revenue" ? (
                  <Legend color="oklch(0.66 0.19 20)" label={t("المصروفات", "Expenses")} />
                ) : null}
                {hasCompare && prevKey ? (
                  <Legend
                    dashed
                    color="var(--muted-foreground)"
                    label={t("فترة المقارنة", "Comparison")}
                  />
                ) : null}
              </div>
            </>
          )}
        </ChartCard>

        <ChartCard
          index={1}
          icon={<Layers />}
          tone="emerald"
          title={t("من المبيعات إلى الربح", "From sales to profit")}
          subtitle={t("أين تذهب كل ريال من مبيعاتك", "Where each unit of sales goes")}
        >
          <ProfitFlow
            steps={[
              {
                key: "gross",
                label: t("إجمالي المبيعات", "Gross sales"),
                value: k.grossSales.value,
                kind: "base",
              },
              {
                key: "returns",
                label: t("المرتجعات", "Returns"),
                value: k.returns.value,
                kind: "minus",
              },
              {
                key: "cogs",
                label: t("تكلفة البضاعة المباعة", "Cost of goods"),
                value: k.cogs.value,
                kind: "minus",
              },
              {
                key: "gp",
                label: t("مجمل الربح", "Gross profit"),
                value: k.grossProfit.value,
                kind: "result",
              },
              {
                key: "exp",
                label: t("المصروفات التشغيلية", "Operating expenses"),
                value: k.expenses.value,
                kind: "minus",
              },
              {
                key: "np",
                label: t("صافي الربح التشغيلي", "Operating profit"),
                value: k.netProfit.value,
                kind: "result",
              },
            ]}
          />
          <p className="mt-3 text-[10.5px] leading-4 text-muted-foreground">
            {t(
              "المصروفات المحمّلة على أوامر الإنتاج مستبعدة لأنها دخلت في تكلفة المنتج.",
              "Expenses allocated to production orders are excluded — they are already in product cost.",
            )}
          </p>
        </ChartCard>
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-3">
        <ChartCard
          index={2}
          className="xl:col-span-2"
          icon={<Flame />}
          tone="amber"
          title={t("خريطة أوقات الذروة", "Peak-time heatmap")}
          subtitle={
            r.peak.weekday != null && r.peak.hour != null
              ? t(
                  `أقوى الأوقات حول ${formatHour(r.peak.hour, true)}`,
                  `Strongest around ${formatHour(r.peak.hour, false)}`,
                )
              : t("المبيعات حسب اليوم والساعة", "Sales by day and hour")
          }
        >
          <PeakHeatmap
            cells={r.heatmap.cells}
            orders={r.heatmap.orders}
            max={r.heatmap.max}
            isAr={isAr}
          />
        </ChartCard>

        <ChartCard
          index={3}
          icon={<Wallet />}
          tone="sky"
          title={t("التحصيل حسب طريقة الدفع", "Collections by method")}
          subtitle={t("المحصّل فعليًا، والآجل المتبقي", "Collected, plus outstanding credit")}
        >
          <DonutBreakdown
            rows={r.payments}
            isAr={isAr}
            centerLabel={t("إجمالي المبيعات", "Gross sales")}
          />
        </ChartCard>
      </div>
    </div>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5">
      {dashed ? (
        <span className="w-4 border-t-2 border-dashed" style={{ borderColor: color }} />
      ) : (
        <span className="size-2.5 rounded-full" style={{ background: color }} />
      )}
      {label}
    </span>
  );
}

/* ================================================================== */
/* المبيعات                                                            */
/* ================================================================== */

function SalesTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const days = isAr
    ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weekday = r.weekday.map((d) => ({ ...d, label: days[d.day] }));
  const bestDay = r.peak.weekday;
  const hourly = r.hourly.map((h) => ({ ...h, label: formatHour(h.hour, isAr) }));
  const k = r.kpis;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={<CircleDollarSign />}
          label={t("إجمالي المبيعات", "Gross sales")}
          value={money(k.grossSales.value)}
        />
        <StatTile
          icon={<RotateCcw />}
          tone="bad"
          label={t("المرتجعات", "Returns")}
          value={money(k.returns.value)}
          hint={`${percentText(k.returnRate.value)} ${t("من المبيعات", "of sales")}`}
        />
        <StatTile
          icon={<ShoppingBag />}
          tone="good"
          label={t("الوحدات المباعة", "Units sold")}
          value={countText(k.itemsSold.value)}
        />
        <StatTile
          icon={<BadgePercent />}
          tone="warn"
          label={t("هامش مجمل الربح", "Gross margin")}
          value={percentText(k.grossMargin.value)}
        />
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        <ChartCard
          index={0}
          icon={<Layers />}
          title={t("المبيعات حسب التصنيف", "Sales by category")}
          subtitle={t("حصة كل تصنيف من إيراد الأصناف", "Each category's share of item revenue")}
        >
          <DonutBreakdown
            rows={r.categories}
            isAr={isAr}
            centerLabel={t("إيراد الأصناف", "Item revenue")}
          />
        </ChartCard>
        <ChartCard
          index={1}
          icon={<Crown />}
          tone="amber"
          title={t("أقوى العلامات التجارية", "Top brands")}
          subtitle={t("حسب صافي الإيراد", "By net revenue")}
        >
          <RankedList
            rows={r.brands}
            isAr={isAr}
            meta={(row) => {
              const b = r.brands.find((x) => x.key === row.key);
              return b ? percentText(b.share) : null;
            }}
          />
        </ChartCard>
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        <ChartCard
          index={2}
          icon={<CalendarClock />}
          tone="violet"
          title={t("أيام الأسبوع", "Days of the week")}
          subtitle={
            bestDay != null
              ? t(`أفضل يوم: ${days[bestDay]}`, `Best day: ${days[bestDay]}`)
              : undefined
          }
        >
          {r.weekday.every((d) => d.revenue === 0) ? (
            <EmptyChart isAr={isAr} />
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weekday} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="label" {...axisProps} interval={0} />
                  {yAxis()}
                  <Tooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                    content={<ChartTooltip formatters={{ orders: (v) => countText(v) }} />}
                  />
                  <Bar
                    dataKey="revenue"
                    name={t("المبيعات", "Sales")}
                    radius={[8, 8, 0, 0]}
                    maxBarSize={42}
                    {...CHART_ANIMATION}
                  >
                    {weekday.map((d) => (
                      <Cell
                        key={d.day}
                        fill={d.day === bestDay ? "var(--chart-4)" : "var(--chart-1)"}
                        fillOpacity={d.day === bestDay ? 1 : 0.7}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
        <ChartCard
          index={3}
          icon={<Clock3 />}
          tone="sky"
          title={t("ساعات اليوم", "Hours of the day")}
          subtitle={
            r.peak.hour != null
              ? t(
                  `الذروة ${formatHour(r.peak.hour, true)}`,
                  `Peak ${formatHour(r.peak.hour, false)}`,
                )
              : undefined
          }
        >
          {r.hourly.every((h) => h.revenue === 0) ? (
            <EmptyChart isAr={isAr} />
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={hourly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="hourFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.45} />
                      <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="label" {...axisProps} interval={2} />
                  {yAxis()}
                  <Tooltip
                    content={<ChartTooltip formatters={{ orders: (v) => countText(v) }} />}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name={t("المبيعات", "Sales")}
                    stroke="var(--chart-2)"
                    strokeWidth={2.5}
                    fill="url(#hourFill)"
                    {...CHART_ANIMATION}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

/* ================================================================== */
/* الأصناف                                                             */
/* ================================================================== */

type ProductSort = "revenue" | "profit" | "qty" | "margin";

function ProductsTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [sort, setSort] = useState<ProductSort>("revenue");
  const sorted = useMemo(() => {
    const list = [...r.products];
    list.sort((a, b) =>
      sort === "margin" ? (b.margin ?? -Infinity) - (a.margin ?? -Infinity) : b[sort] - a[sort],
    );
    return list.slice(0, 15);
  }, [r.products, sort]);
  const max = Math.max(
    ...sorted.map((p) => Math.abs(sort === "margin" ? (p.margin ?? 0) : p[sort])),
    1,
  );
  const lowMargin = r.products
    .filter((p) => p.margin != null && p.revenue > 0)
    .sort((a, b) => (a.margin ?? 0) - (b.margin ?? 0))
    .slice(0, 6);
  const top20 = (() => {
    // تركيز الإيراد: كم صنفًا يصنع 80% من الإيراد (قاعدة باريتو).
    let acc = 0;
    let count = 0;
    for (const p of [...r.products].sort((a, b) => b.revenue - a.revenue)) {
      if (acc >= 80) break;
      acc += p.share;
      count += 1;
    }
    return count;
  })();

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={<Tags />}
          label={t("أصناف بيعت", "Items sold")}
          value={countText(r.products.length)}
        />
        <StatTile
          icon={<Crown />}
          tone="warn"
          label={t("تصنع 80% من الإيراد", "Make 80% of revenue")}
          value={`${countText(top20)} ${t("صنف", "items")}`}
          hint={
            r.products.length
              ? percentText((top20 / r.products.length) * 100) + t(" من الأصناف", " of items")
              : undefined
          }
        />
        <StatTile
          icon={<TrendingUp />}
          tone="good"
          label={t("مجمل الربح", "Gross profit")}
          value={money(r.kpis.grossProfit.value)}
        />
        <StatTile
          icon={<BadgePercent />}
          label={t("متوسط الهامش", "Average margin")}
          value={percentText(r.kpis.grossMargin.value)}
        />
      </div>

      <ChartCard
        index={0}
        icon={<Tags />}
        title={t("أداء الأصناف", "Item performance")}
        subtitle={t("أفضل 15 صنفًا حسب الترتيب المختار", "Top 15 by the selected order")}
        actions={
          <MiniToggle
            value={sort}
            onChange={setSort}
            items={[
              { value: "revenue", label: t("الإيراد", "Revenue") },
              { value: "profit", label: t("الربح", "Profit") },
              { value: "qty", label: t("الكمية", "Qty") },
              { value: "margin", label: t("الهامش", "Margin") },
            ]}
          />
        }
        bodyClassName="p-0 sm:p-0"
      >
        {!sorted.length ? (
          <div className="p-4">
            <EmptyChart isAr={isAr} />
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[720px] text-xs">
              <thead>
                <tr className="border-b border-border/60 text-[10.5px] text-muted-foreground">
                  <th className="px-4 py-2.5 text-start font-semibold">{t("الصنف", "Item")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">{t("الكمية", "Qty")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">{t("الإيراد", "Revenue")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">{t("التكلفة", "Cost")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">{t("الربح", "Profit")}</th>
                  <th className="px-3 py-2.5 text-center font-semibold">{t("الهامش", "Margin")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">
                    {t("يكفي المخزون", "Stock cover")}
                  </th>
                  <th className="w-36 px-4 py-2.5 font-semibold" />
                </tr>
              </thead>
              <tbody>
                {sorted.map((p, i) => {
                  const v = sort === "margin" ? (p.margin ?? 0) : p[sort];
                  return (
                    <tr
                      key={p.id}
                      className="analytics-rise border-b border-border/40 transition-colors last:border-0 hover:bg-muted/30"
                      style={{ animationDelay: `${i * 35}ms` }}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <RankBadge rank={i + 1} />
                          <div className="min-w-0">
                            <div className="max-w-[220px] truncate font-semibold text-foreground">
                              {p.name}
                            </div>
                            <div className="truncate text-[10.5px] text-muted-foreground">
                              {p.category}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                        {countText(p.qty)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono font-bold tabular-nums">
                        {money(p.revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                        {money(p.cost)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-2.5 text-end font-mono font-bold tabular-nums",
                          p.profit < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        {money(p.profit)}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <MarginBadge margin={p.margin} />
                      </td>
                      <td className="px-3 py-2.5 text-end text-[11px] text-muted-foreground tabular-nums">
                        {p.coverDays == null
                          ? "—"
                          : p.coverDays > 365
                            ? t("+سنة", "1y+")
                            : `${toSystemDigits(Math.round(p.coverDays))} ${t("يوم", "d")}`}
                      </td>
                      <td className="px-4 py-2.5">
                        <GrowBar pct={(Math.abs(v) / max) * 100} color={colorAt(i)} index={i} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        <ChartCard
          index={1}
          icon={<TrendingDown />}
          tone="rose"
          title={t("أضعف الهوامش", "Thinnest margins")}
          subtitle={t("أصناف تستحق مراجعة السعر أو التكلفة", "Worth reviewing price or cost")}
        >
          <RankedList
            rows={lowMargin.map((p) => ({ key: p.id, name: p.name, value: p.margin ?? 0 }))}
            isAr={isAr}
            format={(v) => percentText(v)}
            scaleMax={100}
            meta={(row) => money(lowMargin.find((p) => p.id === row.key)?.revenue ?? 0)}
          />
        </ChartCard>
        <ChartCard
          index={2}
          icon={<ShoppingBag />}
          tone="emerald"
          title={t("الأكثر طلبًا بالكمية", "Most wanted by quantity")}
          subtitle={t("ما يخرج من الرفوف أسرع", "What leaves the shelf fastest")}
        >
          <RankedList
            rows={[...r.products]
              .sort((a, b) => b.qty - a.qty)
              .slice(0, 6)
              .map((p) => ({ key: p.id, name: p.name, value: p.qty }))}
            isAr={isAr}
            format={(v) => countText(v)}
          />
        </ChartCard>
      </div>
    </div>
  );
}

function MarginBadge({ margin }: { margin: number | null }) {
  if (margin == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span
      className={cn(
        "inline-flex min-w-14 justify-center rounded-full px-2 py-0.5 font-mono text-[10.5px] font-bold tabular-nums",
        margin < 0
          ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
          : margin < 10
            ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
            : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
      )}
    >
      {percentText(margin)}
    </span>
  );
}

/* ================================================================== */
/* العملاء                                                             */
/* ================================================================== */

function CustomersTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const c = r.customers;
  const named = r.kpis.grossSales.value - c.walkInRevenue;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={<Users />}
          label={t("عملاء اشتروا", "Buying customers")}
          value={countText(c.active)}
        />
        <StatTile
          icon={<UserPlus />}
          tone="good"
          label={t("عملاء جدد", "New customers")}
          value={countText(c.newCount)}
        />
        <StatTile
          icon={<UserMinus />}
          tone="warn"
          label={t("لم يعودوا", "Didn't return")}
          value={r.compareRange ? countText(c.lapsed) : "—"}
          hint={r.compareRange ? undefined : t("فعّل المقارنة", "Turn on comparison")}
        />
        <StatTile
          icon={<Wallet />}
          tone="bad"
          label={t("ذمم العملاء الحالية", "Current receivables")}
          value={money(c.receivables)}
          hint={`${countText(c.debtors)} ${t("عميل مدين", "debtors")}`}
        />
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-3">
        <ChartCard
          index={0}
          icon={<Crown />}
          tone="violet"
          title={t("شرائح العملاء", "Customer segments")}
          subtitle={t("حسب التكرار والقيمة في الفترة", "By frequency and value in the period")}
        >
          <DonutBreakdown
            rows={c.segments}
            isAr={isAr}
            centerLabel={t("عميل", "customers")}
            format={(v) => countText(v)}
          />
        </ChartCard>

        <ChartCard
          index={1}
          icon={<Gauge />}
          tone="sky"
          title={t("جودة التحصيل", "Collection quality")}
          subtitle={t("المحصّل من مبيعات الفترة", "Collected from the period's sales")}
        >
          <div className="flex flex-col items-center gap-4">
            <RingGauge
              value={r.kpis.collectionRate.value}
              label={t("نسبة التحصيل", "Collection rate")}
              color={
                r.kpis.collectionRate.value >= 70 ? "oklch(0.7 0.17 155)" : "oklch(0.75 0.16 70)"
              }
            />
            <div className="grid w-full grid-cols-2 gap-2 text-center text-xs">
              <div className="rounded-2xl bg-muted/40 p-2.5">
                <div className="text-[10.5px] text-muted-foreground">
                  {t("عملاء مسجّلون", "Named customers")}
                </div>
                <div className="font-mono font-bold tabular-nums">
                  {percentText(
                    r.kpis.grossSales.value ? (named / r.kpis.grossSales.value) * 100 : 0,
                  )}
                </div>
              </div>
              <div className="rounded-2xl bg-muted/40 p-2.5">
                <div className="text-[10.5px] text-muted-foreground">
                  {t("بيع نقدي عابر", "Walk-in")}
                </div>
                <div className="font-mono font-bold tabular-nums">
                  {countText(c.walkInOrders)} {t("فاتورة", "inv.")}
                </div>
              </div>
            </div>
          </div>
        </ChartCard>

        <ChartCard
          index={2}
          icon={<TrendingUp />}
          tone="emerald"
          title={t("تركيز المبيعات", "Sales concentration")}
          subtitle={t("حصة أكبر 5 عملاء", "Share of the top 5 customers")}
        >
          <div className="flex flex-col items-center gap-3">
            <RingGauge
              value={c.top.slice(0, 5).reduce((a, x) => a + x.share, 0)}
              label={t("من مبيعات العملاء المسجّلين", "Of named-customer sales")}
              color="var(--chart-4)"
            />
            <p className="text-center text-[11px] leading-4 text-muted-foreground">
              {t(
                "كلما ارتفعت النسبة زاد اعتمادك على عدد قليل من العملاء.",
                "The higher it is, the more you depend on a few customers.",
              )}
            </p>
          </div>
        </ChartCard>
      </div>

      <ChartCard
        index={3}
        icon={<Users />}
        title={t("أفضل العملاء", "Top customers")}
        subtitle={t("حسب صافي المشتريات في الفترة", "By net purchases in the period")}
        bodyClassName="p-0 sm:p-0"
      >
        {!c.top.length ? (
          <div className="p-4">
            <EmptyChart isAr={isAr} />
          </div>
        ) : (
          <div className="overflow-x-auto custom-scrollbar">
            <table className="w-full min-w-[640px] text-xs">
              <thead>
                <tr className="border-b border-border/60 text-[10.5px] text-muted-foreground">
                  <th className="px-4 py-2.5 text-start font-semibold">
                    {t("العميل", "Customer")}
                  </th>
                  <th className="px-3 py-2.5 text-end font-semibold">
                    {t("الفواتير", "Invoices")}
                  </th>
                  <th className="px-3 py-2.5 text-end font-semibold">{t("المشتريات", "Spend")}</th>
                  <th className="px-3 py-2.5 text-end font-semibold">
                    {t("متوسط الفاتورة", "Avg.")}
                  </th>
                  <th className="px-3 py-2.5 text-end font-semibold">
                    {t("الرصيد الحالي", "Balance")}
                  </th>
                  <th className="px-3 py-2.5 text-end font-semibold">
                    {t("آخر شراء", "Last purchase")}
                  </th>
                  <th className="w-32 px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {c.top.slice(0, 12).map((x, i) => (
                  <tr
                    key={x.id}
                    className="analytics-rise border-b border-border/40 last:border-0 hover:bg-muted/30"
                    style={{ animationDelay: `${i * 35}ms` }}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <RankBadge rank={i + 1} />
                        <span className="max-w-[220px] truncate font-semibold">{x.name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono tabular-nums">
                      {countText(x.orders)}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono font-bold tabular-nums">
                      {money(x.spend)}
                    </td>
                    <td className="px-3 py-2.5 text-end font-mono tabular-nums text-muted-foreground">
                      {money(x.avg)}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2.5 text-end font-mono tabular-nums",
                        x.balance > 0.005
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-muted-foreground",
                      )}
                    >
                      {money(x.balance)}
                    </td>
                    <td className="px-3 py-2.5 text-end text-[11px] text-muted-foreground tabular-nums">
                      {toSystemDigits(x.lastAt.slice(0, 10))}
                    </td>
                    <td className="px-4 py-2.5">
                      <GrowBar
                        pct={x.share * (100 / Math.max(c.top[0]?.share || 1, 1))}
                        color={colorAt(i)}
                        index={i}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ChartCard>
    </div>
  );
}

/* ================================================================== */
/* المخزون                                                             */
/* ================================================================== */

function InventoryTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const inv = r.inventory;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={<Warehouse />}
          label={t("قيمة المخزون بالتكلفة", "Stock value at cost")}
          value={money(inv.value)}
          hint={`${countText(inv.units)} ${t("وحدة", "units")}`}
        />
        <StatTile
          icon={<RefreshCw />}
          tone="good"
          label={t("دوران المخزون السنوي", "Annual stock turns")}
          value={inv.turnover == null ? "—" : `${toSystemDigits(inv.turnover.toFixed(1))}×`}
          hint={
            inv.turnover
              ? `${t("يُباع كل", "Sells through every")} ${toSystemDigits(Math.round(365 / inv.turnover))} ${t("يوم", "days")}`
              : undefined
          }
        />
        <StatTile
          icon={<AlertTriangle />}
          tone="warn"
          label={t("يحتاج إعادة طلب", "Needs reorder")}
          value={countText(inv.outOfStock.length + inv.lowStock.length)}
          hint={`${countText(inv.outOfStock.length)} ${t("نفد", "out")} · ${countText(inv.lowStock.length)} ${t("منخفض", "low")}`}
        />
        <StatTile
          icon={<Archive />}
          tone="bad"
          label={t("مخزون راكد", "Idle stock")}
          value={money(inv.slowValue)}
          hint={`${countText(inv.slowMovers.length)} ${t("صنف بلا مبيعات في الفترة", "items unsold this period")}`}
        />
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-3">
        <ChartCard
          index={0}
          icon={<Warehouse />}
          tone="sky"
          title={t("قيمة المخزون حسب المستودع", "Stock value by warehouse")}
        >
          <DonutBreakdown
            rows={inv.warehouses}
            isAr={isAr}
            centerLabel={t("قيمة المخزون", "Stock value")}
          />
        </ChartCard>
        <ChartCard
          index={1}
          icon={<PackageX />}
          tone="rose"
          title={t("نفد أو قارب على النفاد", "Out or running low")}
          subtitle={t("قارن الكمية بالحد الأدنى للصنف", "Quantity vs the item's minimum")}
        >
          <StockList
            isAr={isAr}
            rows={[...inv.outOfStock, ...inv.lowStock].slice(0, 8)}
            mode="reorder"
          />
        </ChartCard>
        <ChartCard
          index={2}
          icon={<Archive />}
          tone="amber"
          title={t("أصناف راكدة", "Idle items")}
          subtitle={t("في المخزون ولم تُبع في الفترة", "In stock, unsold in the period")}
        >
          <StockList isAr={isAr} rows={inv.slowMovers.slice(0, 8)} mode="idle" />
        </ChartCard>
      </div>
    </div>
  );
}

function StockList({
  rows,
  isAr,
  mode,
}: {
  rows: { id: string; name: string; qty: number; minStock: number; value: number }[];
  isAr: boolean;
  mode: "reorder" | "idle";
}) {
  if (!rows.length) {
    return (
      <EmptyChart
        isAr={isAr}
        label={
          mode === "reorder"
            ? isAr
              ? "كل الأصناف فوق الحد الأدنى"
              : "Every item is above its minimum"
            : isAr
              ? "لا أصناف راكدة — كل المخزون يتحرك"
              : "No idle items — all stock is moving"
        }
      />
    );
  }
  return (
    <ul className="space-y-2.5">
      {rows.map((s, i) => {
        const pct =
          mode === "reorder" ? (s.minStock > 0 ? (Math.max(0, s.qty) / s.minStock) * 100 : 0) : 100;
        return (
          <li key={s.id}>
            <div className="mb-1 flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-semibold text-foreground">{s.name}</span>
              <span
                className={cn(
                  "shrink-0 font-mono text-[11px] font-bold tabular-nums",
                  mode === "reorder" && s.qty <= 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground",
                )}
              >
                {mode === "reorder"
                  ? s.qty <= 0
                    ? isAr
                      ? "نفد"
                      : "Out"
                    : `${countText(s.qty)} / ${countText(s.minStock)}`
                  : money(s.value)}
              </span>
            </div>
            {mode === "reorder" ? (
              <GrowBar
                pct={pct}
                index={i}
                color={s.qty <= 0 ? "oklch(0.64 0.21 17)" : "oklch(0.75 0.16 70)"}
              />
            ) : (
              <div className="text-[10.5px] text-muted-foreground">
                {countText(s.qty)} {isAr ? "وحدة" : "units"}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ================================================================== */
/* المصروفات                                                           */
/* ================================================================== */

function ExpensesTab({ r, isAr }: { r: AnalyticsResult; isAr: boolean }) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const k = r.kpis;
  const ratio = k.netSales.value ? (k.expenses.value / k.netSales.value) * 100 : 0;
  const hasFlow = r.timeline.some((p) => p.expenses > 0 || p.purchases > 0);
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        <StatTile
          icon={<Receipt />}
          tone="bad"
          label={t("المصروفات التشغيلية", "Operating expenses")}
          value={money(k.expenses.value)}
        />
        <StatTile
          icon={<Truck />}
          label={t("المشتريات", "Purchases")}
          value={money(k.purchases.value)}
        />
        <StatTile
          icon={<BadgePercent />}
          tone="warn"
          label={t("المصروفات من المبيعات", "Expenses to sales")}
          value={percentText(ratio)}
        />
        <StatTile
          icon={<Coins />}
          tone={k.netProfit.value >= 0 ? "good" : "bad"}
          label={t("صافي الربح التشغيلي", "Operating profit")}
          value={money(k.netProfit.value)}
        />
      </div>

      <div className="grid gap-3 sm:gap-4 xl:grid-cols-3">
        <ChartCard
          index={0}
          className="xl:col-span-2"
          icon={<Activity />}
          tone="rose"
          title={t("المصروفات والمشتريات عبر الزمن", "Expenses and purchases over time")}
        >
          {!hasFlow ? (
            <EmptyChart isAr={isAr} />
          ) : (
            <div className="h-72" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={r.timeline}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                  barGap={3}
                >
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 5" vertical={false} />
                  <XAxis dataKey="label" {...axisProps} minTickGap={18} />
                  {yAxis()}
                  <Tooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                    content={<ChartTooltip />}
                  />
                  <Bar
                    dataKey="purchases"
                    name={t("المشتريات", "Purchases")}
                    fill="var(--chart-1)"
                    fillOpacity={0.75}
                    radius={[5, 5, 0, 0]}
                    maxBarSize={16}
                    {...CHART_ANIMATION}
                  />
                  <Bar
                    dataKey="expenses"
                    name={t("المصروفات", "Expenses")}
                    fill="oklch(0.66 0.19 20)"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={16}
                    {...CHART_ANIMATION}
                    animationBegin={150}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
        <ChartCard
          index={1}
          icon={<Receipt />}
          tone="rose"
          title={t("المصروفات حسب التصنيف", "Expenses by category")}
        >
          <DonutBreakdown
            rows={r.expenseCategories}
            isAr={isAr}
            centerLabel={t("المصروفات", "Expenses")}
            limit={5}
          />
        </ChartCard>
      </div>
    </div>
  );
}
