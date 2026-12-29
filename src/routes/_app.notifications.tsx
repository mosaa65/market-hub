import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { money, num } from "@/lib/format";
import {
  AlertTriangle,
  PackageX,
  Users,
  Truck,
  Bell,
  CheckCircle2,
  Search,
  ArrowUpRight,
  Filter,
  RefreshCw,
  ShieldAlert,
  HardDriveDownload,
  Download,
  Database,
  Loader2,
  CalendarClock,
  TrendingDown,
} from "lucide-react";
import { PeriodControl } from "@/components/ui/period-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dateKey } from "@/components/dashboard/dashboard-period";
import { toSystemDigits } from "@/lib/format-preferences";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { useBackupHealth } from "@/lib/backup/use-backup-center";
import { formatRelative, type ProtectionState } from "@/lib/backup/control-plane";
import { toast } from "@/components/ui/sonner";
import {
  DueRemindersPanel,
  useDueReminderStats,
} from "@/components/payment-reminders/due-reminders-panel";
import {
  type AlertKind,
  type AlertLimitFilter,
  type NotificationsTab,
  computeAlertCounts,
  matchesAlertLimit,
  matchesAlertPeriod,
  matchesAlertSearch,
  matchesAlertTab,
  normalizeAlertDay,
} from "@/lib/notifications/alert-filters";

const NOTIFICATION_TABS: readonly NotificationsTab[] = [
  "all",
  "danger",
  "stock",
  "finance",
  "backup",
  "due",
];

export const Route = createFileRoute("/_app/notifications")({
  head: () => ({ meta: [{ title: "Notifications — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { tab?: NotificationsTab } =>
    typeof search.tab === "string" && (NOTIFICATION_TABS as readonly string[]).includes(search.tab)
      ? { tab: search.tab as NotificationsTab }
      : {},
  component: NotificationsPage,
});

/** فلتر الحدود: يحصر التنبيهات بحسب الحد الذي تجاوزته. */
const LIMIT_FILTERS: readonly AlertLimitFilter[] = [
  "all",
  "credit_over",
  "safety",
  "out",
  "negative",
];

const LIMIT_FILTER_LABELS: Record<AlertLimitFilter, [string, string]> = {
  all: ["كل الحدود", "All limits"],
  credit_over: ["تجاوز الحد الائتماني", "Over credit limit"],
  safety: ["تحت حد الأمان", "Below safety stock"],
  out: ["نفاد المخزون", "Out of stock"],
  negative: ["رصيد سالب", "Negative stock"],
};

/** يوم آخر تحديث بالتوقيت المحلي (YYYY-MM-DD) لمقارنته بالفترة المختارة. */
const dayOf = (value: string | null | undefined): string | undefined =>
  normalizeAlertDay(value, dateKey);

interface AlertItem {
  id: string;
  kind: AlertKind;
  title: string;
  sub: string;
  meta?: string;
  severity: "danger" | "warn" | "info";
  actionUrl: string;
  /** معاملات الرابط، مثل الصنف المطلوب شراؤه في فاتورة المشتريات. */
  actionSearch?: Record<string, string>;
  actionLabel: string;
  isBackupReminder?: boolean;
  /** يوم آخر حركة أو تحديث مرتبط بالتنبيه (YYYY-MM-DD). */
  date?: string;
  /** العميل تجاوز حده الائتماني. */
  overLimit?: boolean;
}

function NotificationsPage() {
  const { t, lang } = useI18n();
  const isAr = lang === "ar";
  const { tab: initialTab } = Route.useSearch();
  const [activeTab, setActiveTab] = useState<NotificationsTab>(initialTab ?? "all");
  // الانتقال من تلميح الجرس أثناء فتح الصفحة يغيّر التبويب مباشرة.
  useEffect(() => {
    if (initialTab) setActiveTab(initialTab);
  }, [initialTab]);
  const dueStats = useDueReminderStats();
  const [searchQuery, setSearchQuery] = useState("");
  const [period, setPeriod] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const [limitFilter, setLimitFilter] = useState<AlertLimitFilter>("all");
  const backupHealth = useBackupHealth();

  // Ultra-fast cached React Query with 60s stale time
  const { data: queryAlerts = [], isLoading } = useQuery({
    queryKey: ["vortex-system-notifications", lang],
    staleTime: 60_000,
    gcTime: 300_000,
    queryFn: async (): Promise<AlertItem[]> => {
      const [prodsRes, invRes, custsRes, suppsRes] = await Promise.all([
        supabase
          .from("products")
          .select("id,name,name_ar,min_stock,updated_at,created_at")
          .eq("is_active", true)
          .limit(300),
        supabase.from("inventory").select("product_id,quantity,updated_at"),
        supabase
          .from("customers")
          .select("id,name,balance,credit_limit,updated_at,created_at")
          .gt("balance", 0)
          .order("balance", { ascending: false })
          .limit(50),
        supabase
          .from("suppliers")
          .select("id,name,balance,updated_at,created_at")
          .gt("balance", 0)
          .order("balance", { ascending: false })
          .limit(50),
      ]);

      const stock = new Map<string, number>();
      const lastMove = new Map<string, string>();
      (invRes.data ?? []).forEach((i: any) => {
        stock.set(i.product_id, (stock.get(i.product_id) ?? 0) + Number(i.quantity));
        const prev = lastMove.get(i.product_id);
        if (i.updated_at && (!prev || i.updated_at > prev))
          lastMove.set(i.product_id, i.updated_at);
      });

      const items: AlertItem[] = [];

      // 1) Stock alerts
      (prodsRes.data ?? []).forEach((p: any) => {
        const q = stock.get(p.id) ?? 0;
        const min = Number(p.min_stock ?? 0);
        const name = isAr ? (p.name_ar ?? p.name) : p.name;
        const date = dayOf(lastMove.get(p.id) ?? p.updated_at ?? p.created_at);
        if (q < 0) {
          // بيع تمّ والرصيد غير كافٍ: الكمية المباعة تجاوزت المتوفر في المخزون.
          items.push({
            id: `neg-${p.id}`,
            date,
            kind: "negative",
            title: name,
            sub: isAr
              ? `تم البيع برصيد سالب — الرصيد الحالي (${num(q)})، يلزم شراء ${num(Math.abs(q))} على الأقل لتسويته`
              : `Sold below zero — current balance (${q}); buy at least ${Math.abs(q)} to settle it`,
            severity: "danger",
            actionUrl: "/purchase-invoice",
            actionSearch: { productId: p.id },
            actionLabel: isAr ? "شراء" : "Purchase",
          });
        } else if (q === 0) {
          items.push({
            id: `out-${p.id}`,
            date,
            kind: "out",
            title: name,
            sub: isAr ? "نفد رصيد المخزون تماماً (0 متوفر)" : "Completely out of stock (0 on hand)",
            severity: "danger",
            actionUrl: "/purchase-invoice",
            actionSearch: { productId: p.id },
            actionLabel: isAr ? "شراء" : "Purchase",
          });
        } else if (q <= min && min > 0) {
          items.push({
            id: `low-${p.id}`,
            date,
            kind: "low",
            title: name,
            sub: isAr
              ? `الكمية الحالية (${num(q)}) أقل من أو تساوي حد الأمان (${num(min)})`
              : `Quantity (${q}) ≤ safety limit (${min})`,
            severity: "warn",
            actionUrl: "/inventory",
            actionLabel: isAr ? "معاينة المخزون" : "Check stock",
          });
        }
      });

      // 2) Customer debts
      (custsRes.data ?? []).forEach((c: any) => {
        const over = Number(c.credit_limit) > 0 && Number(c.balance) > Number(c.credit_limit);
        items.push({
          id: `cust-${c.id}`,
          date: dayOf(c.updated_at ?? c.created_at),
          overLimit: over,
          kind: "debt_c",
          title: c.name,
          sub: over
            ? isAr
              ? `تجاوز الحد الائتماني المسموح (${money(Number(c.credit_limit))})`
              : `Exceeded credit limit (${money(Number(c.credit_limit))})`
            : isAr
              ? "مستحقات ذمم مدينة غير مسددة"
              : "Outstanding customer debt",
          meta: money(Number(c.balance)),
          severity: over ? "danger" : "info",
          actionUrl: "/debts",
          actionLabel: isAr ? "تحصيل الآن" : "Collect",
        });
      });

      // 3) Supplier payables
      (suppsRes.data ?? []).forEach((s: any) => {
        items.push({
          id: `supp-${s.id}`,
          date: dayOf(s.updated_at ?? s.created_at),
          kind: "debt_s",
          title: s.name,
          sub: isAr ? "مستحقات للمورد واجبة السداد" : "Payable balance due to supplier",
          meta: money(Number(s.balance)),
          severity: "warn",
          actionUrl: "/settlements",
          actionLabel: isAr ? "سداد المورد" : "Settle",
        });
      });

      return items;
    },
  });

  // Backup health comes from the server worker heartbeat, not the browser.
  const alerts = useMemo(() => {
    const backupAlert = buildBackupAlert(backupHealth, isAr);
    return backupAlert ? [backupAlert, ...queryAlerts] : queryAlerts;
  }, [backupHealth, queryAlerts, isAr]);

  // تطبيق الفترة والحدود والبحث قبل حساب العدّادات والبطاقات لتنعكس فورًا على المؤشرات.
  const scopedAlerts = useMemo(() => {
    return alerts.filter(
      (alert) =>
        matchesAlertPeriod(alert, period) &&
        matchesAlertLimit(alert, limitFilter) &&
        matchesAlertSearch(alert, searchQuery),
    );
  }, [alerts, period, limitFilter, searchQuery]);

  const counts = useMemo(() => computeAlertCounts(scopedAlerts), [scopedAlerts]);

  const filteredAlerts = useMemo(() => {
    return scopedAlerts.filter((alert) => matchesAlertTab(alert, activeTab));
  }, [scopedAlerts, activeTab]);

  const hasPeriodFilter = Boolean(period.from || period.to);
  const hasExtraFilters = Boolean(hasPeriodFilter || limitFilter !== "all" || searchQuery.trim());
  const resetFilters = () => {
    setPeriod({ from: "", to: "" });
    setLimitFilter("all");
    setSearchQuery("");
  };

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        title={t("notifications.title")}
        subtitle={
          isAr
            ? "مركز التنبيهات الذكي لرصد المخزون الحرج، الذمم المالية، ومواعيد النسخ الاحتياطي المحلي"
            : "Smart alert hub for critical stock, outstanding balances, and backup health"
        }
      />

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-5">
        <div
          onClick={() => setActiveTab("due")}
          className="col-span-2 cursor-pointer lg:col-span-1"
        >
          <VortexMetricCard
            title={isAr ? "مواعيد السداد" : "Payment Due Dates"}
            value={num(dueStats.open)}
            currency=""
            subtitle={
              dueStats.urgent > 0
                ? isAr
                  ? `${num(dueStats.urgent)} مستحقة اليوم أو متأخرة`
                  : `${num(dueStats.urgent)} due today or overdue`
                : isAr
                  ? "وعود سداد العملاء"
                  : "Customer payment promises"
            }
            badge={dueStats.urgent > 0 ? (isAr ? "مستحق" : "Due") : undefined}
            icon={<CalendarClock className="size-5" />}
            iconClassName="bg-sky-500/10 text-sky-600 dark:text-sky-400"
            highlight={activeTab === "due"}
          />
        </div>

        <div onClick={() => setActiveTab("danger")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "تنبيهات حرجة" : "Critical Alerts"}
            value={num(counts.danger)}
            currency=""
            subtitle={isAr ? "تحتاج تدخل فوري" : "Requires urgent action"}
            badge={isAr ? "عاجل" : "Urgent"}
            icon={<ShieldAlert className="size-5" />}
            iconClassName="bg-rose-500/10 text-rose-600 dark:text-rose-400"
            highlight={activeTab === "danger"}
          />
        </div>

        <div onClick={() => setActiveTab("stock")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "نواقص المخزون" : "Stock Warnings"}
            value={num(counts.stock)}
            currency=""
            subtitle={isAr ? "أصناف نفدت أو قاربت أو بيعت بالسالب" : "Low, out or negative stock"}
            icon={<PackageX className="size-5" />}
            iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400"
            highlight={activeTab === "stock"}
          />
        </div>

        <div onClick={() => setActiveTab("finance")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "الذمم والديون" : "Financial Debts"}
            value={num(counts.finance)}
            currency=""
            subtitle={isAr ? "مستحقات عملاء وموردين" : "Receivables & payables"}
            icon={<Users className="size-5" />}
            iconClassName="bg-primary/10 text-primary"
            highlight={activeTab === "finance"}
          />
        </div>

        <div onClick={() => setActiveTab("backup")} className="cursor-pointer">
          <VortexMetricCard
            title={isAr ? "النسخ الاحتياطي" : "Backups"}
            value={num(counts.backup)}
            currency=""
            subtitle={isAr ? "مواعيد التحميل للجهاز" : "Device download schedule"}
            icon={<HardDriveDownload className="size-5" />}
            iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            highlight={activeTab === "backup"}
          />
        </div>
      </div>

      {activeTab === "due" ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <CalendarClock className="size-4 text-sky-600" />
              {isAr ? "تذكيرات مواعيد السداد" : "Payment due reminders"}
            </h2>
            <button
              type="button"
              onClick={() => setActiveTab("all")}
              className="rounded-xl px-2.5 py-1 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground"
            >
              {isAr ? "عودة لكل التنبيهات" : "Back to all alerts"}
            </button>
          </div>
          <DueRemindersPanel isAr={isAr} />
        </>
      ) : (
        <>
          {/* Filter and Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card p-3 shadow-xs">
            {/* Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => setActiveTab("all")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "all"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "الكل" : "All"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.total)}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("due")}
                className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-muted-foreground transition-all hover:bg-surface-2 hover:text-foreground"
              >
                <span>{isAr ? "مواعيد السداد" : "Due dates"}</span>
                {dueStats.urgent > 0 && (
                  <span className="rounded-full bg-sky-500/15 px-1.5 py-0.2 font-mono text-[10px] text-sky-600 dark:text-sky-300">
                    {num(dueStats.urgent)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("danger")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "danger"
                    ? "bg-rose-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "حرجة وعاجلة" : "Critical"}</span>
                {counts.danger > 0 && (
                  <span className="rounded-full bg-rose-500/20 text-rose-500 dark:text-rose-300 px-1.5 py-0.2 text-[10px] font-mono">
                    {num(counts.danger)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("backup")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "backup"
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "النسخ الاحتياطي" : "Backup"}</span>
                {counts.backup > 0 && (
                  <span className="rounded-full bg-white/20 text-white px-1.5 py-0.2 text-[10px] font-mono">
                    {num(counts.backup)}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveTab("stock")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "stock"
                    ? "bg-amber-600 text-white shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "المخزون" : "Stock"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.stock)}
                </span>
              </button>

              <button
                onClick={() => setActiveTab("finance")}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                  activeTab === "finance"
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                }`}
              >
                <span>{isAr ? "المالية والديون" : "Finance"}</span>
                <span className="rounded-full bg-black/10 dark:bg-white/10 px-1.5 py-0.2 text-[10px] font-mono">
                  {num(counts.finance)}
                </span>
              </button>
            </div>

            {/* Quick Search */}
            <div className="relative min-w-[200px] sm:min-w-[260px]">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isAr ? "بحث في التنبيهات..." : "Search alerts..."}
                className="w-full rounded-xl border border-border/80 bg-surface-2/60 ps-8 pe-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30 transition"
              />
            </div>
          </div>

          {/* الفترة والحدود */}
          <div className="flex flex-wrap items-center gap-2">
            <PeriodControl
              from={period.from}
              to={period.to}
              lang={lang}
              onChange={(next) => setPeriod({ from: next.from, to: next.to })}
            />
            {hasPeriodFilter && (
              <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-primary/25 bg-primary/5 px-2.5 text-[11px] font-bold text-primary">
                <span className="font-mono">
                  {toSystemDigits(period.from || "...")} — {toSystemDigits(period.to || "...")}
                </span>
                <span className="text-muted-foreground">·</span>
                <span className="font-mono">
                  {isAr
                    ? `${num(scopedAlerts.length)} من ${num(alerts.length)}`
                    : `${num(scopedAlerts.length)} of ${num(alerts.length)}`}
                </span>
              </span>
            )}
            <Select
              value={limitFilter}
              onValueChange={(v) => setLimitFilter(v as AlertLimitFilter)}
            >
              <SelectTrigger className="h-9 w-auto min-w-[160px] rounded-xl text-xs font-semibold">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIMIT_FILTERS.map((key) => (
                  <SelectItem key={key} value={key} className="text-xs">
                    {isAr ? LIMIT_FILTER_LABELS[key][0] : LIMIT_FILTER_LABELS[key][1]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {hasExtraFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-xl px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                {isAr ? "مسح الفلاتر" : "Clear filters"}
              </button>
            )}
          </div>

          {/* Notifications List Container */}
          <div className="overflow-hidden rounded-3xl border border-border/80 bg-card shadow-sm">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
                <RefreshCw className="size-6 animate-spin text-primary" />
                <span className="text-xs font-medium">
                  {isAr ? "جاري فحص مؤشرات النظام والتنبيهات..." : "Checking system alerts..."}
                </span>
              </div>
            ) : filteredAlerts.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div
                  className={`grid size-14 place-items-center rounded-2xl mb-3 shadow-inner ${
                    hasExtraFilters
                      ? "bg-muted/60 text-muted-foreground"
                      : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  {hasExtraFilters ? (
                    <Filter className="size-6" />
                  ) : (
                    <CheckCircle2 className="size-7" />
                  )}
                </div>
                <h3 className="text-base font-bold text-foreground">
                  {hasExtraFilters
                    ? isAr
                      ? "لا توجد تنبيهات مطابقة للفترة أو الفلتر"
                      : "No alerts match the selected period or filter"
                    : isAr
                      ? "لا توجد تنبيهات في هذا القسم"
                      : "All clear in this section"}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground max-w-sm">
                  {hasExtraFilters
                    ? hasPeriodFilter
                      ? isAr
                        ? `لا توجد تنبيهات بآخر حركة ضمن الفترة (${toSystemDigits(period.from || "...")} — ${toSystemDigits(period.to || "...")}).`
                        : `No alerts have activity within (${period.from || "..."} — ${period.to || "..."}).`
                      : isAr
                        ? "جرّب تعديل عوامل التصفية أو مسح البحث لعرض جميع التنبيهات."
                        : "Try adjusting the filters or clearing search to view all alerts."
                    : isAr
                      ? "كافة مؤشرات المخزون والذمم والنسخ الاحتياطي ضمن الحدود المستقرة."
                      : "All indicators are operating within normal limits."}
                </p>
                {hasExtraFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-3 rounded-xl border border-border/80 bg-surface px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-surface-2 transition"
                  >
                    {isAr ? "مسح الفلاتر" : "Clear filters"}
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {filteredAlerts.map((alert) => {
                  const isDanger = alert.severity === "danger";
                  const isWarn = alert.severity === "warn";
                  const isBackup = alert.kind === "backup_due";

                  return (
                    <div
                      key={alert.id}
                      className={`group flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 sm:p-4 transition-all duration-150 ${
                        isBackup
                          ? "bg-amber-500/5 hover:bg-amber-500/10 border-s-4 border-s-amber-500"
                          : "hover:bg-surface-2/50"
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {/* Severity Icon */}
                        <div
                          className={`grid size-10 shrink-0 place-items-center rounded-2xl shadow-xs transition-transform duration-200 group-hover:scale-105 ${
                            isBackup
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30"
                              : isDanger
                                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                                : isWarn
                                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                  : "bg-primary/10 text-primary border border-primary/20"
                          }`}
                        >
                          {isBackup ? (
                            <HardDriveDownload className="size-5" />
                          ) : alert.kind === "negative" ? (
                            <TrendingDown className="size-5" />
                          ) : alert.kind === "out" ? (
                            <PackageX className="size-5" />
                          ) : alert.kind === "low" ? (
                            <AlertTriangle className="size-5" />
                          ) : alert.kind === "debt_c" ? (
                            <Users className="size-5" />
                          ) : (
                            <Truck className="size-5" />
                          )}
                        </div>

                        {/* Alert Text Details */}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-foreground truncate">
                              {alert.title}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[9px] sm:text-[10px] font-bold ${
                                isBackup
                                  ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                                  : isDanger
                                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                    : isWarn
                                      ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                      : "bg-primary/15 text-primary"
                              }`}
                            >
                              {isBackup
                                ? isAr
                                  ? "النسخ الاحتياطي"
                                  : "Backups"
                                : alert.kind === "negative"
                                  ? isAr
                                    ? "رصيد سالب"
                                    : "Negative stock"
                                  : alert.kind === "out"
                                    ? isAr
                                      ? "نفاد مخزون"
                                      : "Out of stock"
                                    : alert.kind === "low"
                                      ? isAr
                                        ? "حد أمان"
                                        : "Low stock"
                                      : alert.kind === "debt_c"
                                        ? isAr
                                          ? "ذمم عملاء"
                                          : "Customer Debt"
                                        : isAr
                                          ? "ذمم موردين"
                                          : "Supplier Payable"}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground leading-relaxed">
                            {alert.sub}
                          </p>
                          {alert.date && (
                            <p className="text-[10px] text-muted-foreground/80">
                              {isAr ? "آخر حركة: " : "Last activity: "}
                              {toSystemDigits(alert.date)}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Right side: Amount Meta & Action Button */}
                      <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/40 shrink-0">
                        {alert.meta && (
                          <span className="font-mono font-bold text-xs sm:text-sm text-foreground bg-surface-2 px-2.5 py-1 rounded-xl border border-border/70">
                            {alert.meta}
                          </span>
                        )}

                        {isBackup ? (
                          <Link
                            to="/settings"
                            search={{ section: "backup" }}
                            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-3.5 text-xs font-bold transition-all shadow-md active:scale-95"
                          >
                            <span>{alert.actionLabel}</span>
                            <ArrowUpRight className="size-3.5" />
                          </Link>
                        ) : (
                          <Link
                            to={alert.actionUrl}
                            search={alert.actionSearch}
                            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 text-xs font-semibold text-foreground hover:bg-primary hover:text-primary-foreground hover:border-primary transition-all active:scale-95 shadow-xs"
                          >
                            <span>{alert.actionLabel}</span>
                            <ArrowUpRight className="size-3.5" />
                          </Link>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function buildBackupAlert(health: ProtectionState | null, isAr: boolean): AlertItem | null {
  if (!health?.alert) return null;
  const since = formatRelative(health.lastSuccessAt, isAr);
  const copy: Record<
    string,
    { title: [string, string]; sub: [string, string]; severity: "danger" | "warn" }
  > = {
    setup: {
      title: ["نسخ احتياطي", "Backup"],
      sub: ["أنشئ نسخة احتياطية لحماية بياناتك.", "Create a backup to protect your data."],
      severity: "warn",
    },
    offline: {
      title: ["عامل النسخ الاحتياطي متوقف", "The backup worker is offline"],
      sub: [
        "توقفت إشارة الحاوية؛ لن تُنفَّذ النسخ المجدولة حتى تعود.",
        "Its heartbeat stopped; scheduled backups will not run until it is back.",
      ],
      severity: "danger",
    },
    failing: {
      title: ["فشلت آخر نسخة احتياطية", "The last backup failed"],
      sub: [
        `آخر نسخة ناجحة ${since}. راجع السبب وأعد المحاولة.`,
        `Last success ${since}. Check the cause and retry.`,
      ],
      severity: "danger",
    },
    stale: {
      title: ["النسخ الاحتياطي متأخر", "Backups are overdue"],
      sub: [`آخر نسخة ناجحة ${since}.`, `Last success ${since}.`],
      severity: "warn",
    },
    never: {
      title: ["لا توجد نسخة احتياطية ناجحة بعد", "No successful backup yet"],
      sub: [
        "العامل جاهز؛ أنشئ أول نسخة الآن.",
        "The worker is ready; create the first backup now.",
      ],
      severity: "warn",
    },
  };
  const entry = copy[health.level];
  if (!entry) return null;
  return {
    id: `backup-health-${health.level}`,
    kind: "backup_due",
    title: isAr ? entry.title[0] : entry.title[1],
    sub: isAr ? entry.sub[0] : entry.sub[1],
    severity: entry.severity,
    actionUrl: "/settings",
    actionLabel: isAr ? "فتح النسخ الاحتياطي" : "Open backups",
    isBackupReminder: true,
    date: normalizeAlertDay(health.lastSuccessAt, dateKey),
  };
}
