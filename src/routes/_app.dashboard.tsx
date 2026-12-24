import * as React from "react";
import { lazy, useState, useEffect, useMemo } from "react";
import { useRealtimeInvalidate } from "@/hooks/use-realtime-invalidate";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { supabase } from "@/integrations/supabase/client";
import { useI18n } from "@/lib/i18n";
import { paymentMethodLabel as paymentMethodLabelFromCatalog } from "@/lib/payments/payment-methods";
import { useModules } from "@/lib/modules";
import { useMillingMode } from "@/lib/milling-mode";
import { useAuth } from "@/lib/auth";
import { money, num } from "@/lib/format";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import { DashboardSection, DashboardStatCard } from "@/components/dashboard/dashboard-sections";
import {
  type DashboardPeriodMode,
  addDays,
  computeTrend,
  dateKey,
  formatGregorianFull,
  formatHijri,
  formatPeriodLabel,
  periodModeLabel,
  shiftAnchor,
  startOfDay,
} from "@/components/dashboard/dashboard-period";
import { useDashboardOverview } from "@/components/dashboard/use-dashboard-overview";
import { DashboardPeriodNavigator } from "@/components/dashboard/dashboard-period-navigator";
import { DashboardAttentionCard } from "@/components/dashboard/dashboard-attention-card";
import {
  ShoppingCart,
  Users,
  AlertTriangle,
  Package,
  TrendingUp,
  Wallet,
  Sparkles,
  Receipt,
  Trophy,
  Boxes,
  Sun,
  Moon,
  Sunrise,
  Crown,
  ShieldCheck,
  Clock,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  CalendarCheck,
  Radio,
  Activity,
  Zap,
  CheckCircle2,
  Banknote,
  FileText,
  Factory,
  Wheat,
  Undo2,
  Warehouse,
  HardHat,
  ScrollText,
  Layers,
  CircleDollarSign,
  LayoutGrid,
  ChevronDown,
} from "lucide-react";

export const Route = createFileRoute("/_app/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — Vortex ERP" }] }),
  component: DashboardPage,
});

const CHART_COLORS = [
  "oklch(0.62 0.21 260)",
  "oklch(0.7 0.18 180)",
  "oklch(0.72 0.18 60)",
  "oklch(0.68 0.2 340)",
  "oklch(0.75 0.15 140)",
];

const TOOLTIP_STYLE = {
  background: "var(--popover)",
  color: "var(--popover-foreground)",
  border: "1px solid var(--border)",
  borderRadius: 14,
  fontSize: 12,
  boxShadow: "var(--shadow-elegant)",
} as const;
const TOOLTIP_ITEM_STYLE = { color: "var(--popover-foreground)" } as const;
const TOOLTIP_LABEL_STYLE = { color: "var(--muted-foreground)", marginBottom: 4 } as const;
const CHART_GRID_STROKE = "var(--border)";

function paymentMethodLabel(method: string | null | undefined, isAr: boolean): string {
  // The catalogue, not a local map — see the same change in _app.analytics.tsx.
  return paymentMethodLabelFromCatalog(method, isAr ? "ar" : "en");
}

function getGreeting(hour: number, isAr: boolean) {
  if (hour >= 4 && hour < 12) {
    return {
      title: isAr ? "صباح الخير والبركة" : "Good morning",
      icon: Sunrise,
      badge: isAr ? "بداية يوم موفقة ☀️" : "Morning focus",
      color: "text-amber-500",
    };
  }
  if (hour >= 12 && hour < 17) {
    return {
      title: isAr ? "طاب يومك بكل خير" : "Good afternoon",
      icon: Sun,
      badge: isAr ? "ذروة النشاط 🌤️" : "Peak afternoon",
      color: "text-amber-400",
    };
  }
  return {
    title: isAr ? "مساء النور والمسرات" : "Good evening",
    icon: Moon,
    badge: isAr ? "أمسية سعيدة 🌙" : "Evening wrap-up",
    color: "text-indigo-400",
  };
}

function getRoleMeta(
  isPlatformSuperadmin: boolean,
  isPlatformAdmin: boolean,
  hasRole: (r: any) => boolean,
  isAr: boolean,
) {
  if (isPlatformSuperadmin) {
    return {
      label: isAr ? "السوبر أدمن 👑" : "Superadmin",
      badgeCls: "border-amber-500/40 bg-amber-500/10 text-amber-500",
      icon: Crown,
    };
  }
  if (isPlatformAdmin) {
    return {
      label: isAr ? "مدير المنصة 🛡️" : "Platform Admin",
      badgeCls: "border-primary/40 bg-primary/10 text-primary",
      icon: ShieldCheck,
    };
  }
  if (hasRole("owner")) {
    return {
      label: isAr ? "مالك النظام ⚡" : "Business Owner",
      badgeCls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500",
      icon: Crown,
    };
  }
  if (hasRole("admin")) {
    return {
      label: isAr ? "مدير النظام 👔" : "Admin",
      badgeCls: "border-primary/30 bg-primary/10 text-primary",
      icon: ShieldCheck,
    };
  }
  if (hasRole("accountant")) {
    return {
      label: isAr ? "المحاسب المالي 💼" : "Accountant",
      badgeCls: "border-blue-500/30 bg-blue-500/10 text-blue-500",
      icon: ShieldCheck,
    };
  }
  if (hasRole("cashier")) {
    return {
      label: isAr ? "كاشير 🏷️" : "Cashier",
      badgeCls: "border-cyan-500/30 bg-cyan-500/10 text-cyan-500",
      icon: ShieldCheck,
    };
  }
  return {
    label: isAr ? "عضو فريق" : "Staff Member",
    badgeCls: "border-border bg-surface-2 text-muted-foreground",
    icon: ShieldCheck,
  };
}

function avgOf(total?: number, count?: number) {
  return count ? (total ?? 0) / count : 0;
}

function trendLabel(isAr: boolean, mode?: DashboardPeriodMode) {
  switch (mode) {
    case "day":
      return isAr ? "مقابل اليوم السابق" : "vs previous day";
    case "week":
      return isAr ? "مقابل الأسبوع السابق" : "vs previous week";
    case "month":
      return isAr ? "مقابل الشهر السابق" : "vs previous month";
    case "year":
      return isAr ? "مقابل السنة السابقة" : "vs previous year";
    default:
      return isAr ? "مقابل الفترة السابقة" : "vs previous";
  }
}

/**
 * مؤشر الاتجاه مقابل الفترة السابقة المقابلة.
 * inverse: للمقاييس التي ارتفاعها سلبي (مصروفات، ذمم، مرتجعات، تكاليف).
 */
function buildTrend(
  current: number,
  previous: number,
  isAr: boolean,
  mode?: DashboardPeriodMode,
  inverse = false,
) {
  const t = computeTrend(current, previous);
  const label = trendLabel(isAr, mode);
  const isPositive =
    t.direction === "neutral" ? undefined : inverse ? t.direction === "down" : t.direction === "up";
  if (t.pct === null || (previous === 0 && current === 0)) {
    if (current === 0 && previous === 0) {
      return { value: isAr ? "ثابت" : "Flat", direction: "neutral" as const, label };
    }
    return { value: isAr ? "جديد" : "New", direction: t.direction, isPositive, label };
  }
  const sign = t.pct > 0 ? "+" : "";
  return {
    value: toSystemDigits(`${sign}${t.pct}%`),
    direction: t.direction,
    isPositive,
    label,
  };
}

function DashboardPage() {
  const { isModuleEnabled } = useModules();
  const { t, lang, dir } = useI18n();
  const isAr = lang === "ar";
  const { user, isPlatformAdmin, isPlatformSuperadmin, hasRole } = useAuth();

  // User Profile
  const { data: profile } = useQuery({
    queryKey: ["current-user-profile", user?.id],
    enabled: Boolean(user?.id),
    queryFn: async () => {
      if (!user?.id) return null;
      const { data } = await supabase
        .from("profiles")
        .select("full_name, avatar_url")
        .eq("id", user.id)
        .maybeSingle();
      return data;
    },
  });

  const userName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    (user?.email ? user.email.split("@")[0] : isAr ? "موسى" : "User");

  // Period selection & live clock state
  const [periodMode, setPeriodMode] = useState<DashboardPeriodMode>("day");
  const [anchorDate, setAnchorDate] = useState<Date>(() => startOfDay(new Date()));
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const now = currentTime;
  const currentHour = now.getHours();
  const greeting = getGreeting(currentHour, isAr);
  const roleMeta = getRoleMeta(isPlatformSuperadmin, isPlatformAdmin, hasRole, isAr);
  const { isMillingActive } = useMillingMode();

  const { data, isLoading } = useDashboardOverview(periodMode, anchorDate, isAr);
  // تحديث لحظي لمؤشرات اللوحة عند أي بيع أو شراء أو تحصيل أو صرف أو مصروف.
  useRealtimeInvalidate(
    "dashboard",
    [
      "sales_invoices",
      "purchase_invoices",
      "sales_returns",
      "purchase_returns",
      "customer_payments",
      "supplier_payments",
      "expense_entries",
      "inventory",
    ],
    [["dashboard-overview"]],
  );
  const tr = (current?: number, previous?: number, inverse = false) =>
    buildTrend(current ?? 0, previous ?? 0, isAr, periodMode, inverse);
  /** مؤشر للمقاييس اللحظية التي لا فترة سابقة لها (المخزون، عدد الموظفين). */
  const liveTrend = {
    value: isAr ? "لحظي" : "Live",
    direction: "neutral" as const,
    label: isAr ? "الحالة الآن" : "current state",
  };

  const paymentPie = Object.entries(data?.paySplit ?? {}).map(([name, value]) => ({ name, value }));
  const paymentTotal = paymentPie.reduce((sum, p) => sum + Number(p.value || 0), 0);

  const periodLabel = data ? formatPeriodLabel(data.range, isAr, now) : "";
  const todayKey = dateKey(startOfDay(now));
  const anchorKey = dateKey(anchorDate);
  const isSelectedToday = periodMode === "day" && anchorKey === todayKey;
  const isSelectedYesterday =
    periodMode === "day" && anchorKey === dateKey(addDays(startOfDay(now), -1));

  const goToday = () => {
    setPeriodMode("day");
    setAnchorDate(startOfDay(new Date()));
  };
  const goYesterday = () => {
    setPeriodMode("day");
    setAnchorDate(addDays(startOfDay(new Date()), -1));
  };
  const stepPeriod = (delta: number) => {
    setAnchorDate((prev) => shiftAnchor(periodMode, prev, delta));
  };

  const GreetingIcon = greeting.icon;

  // إظهار/إخفاء أقسام الإجماليات (يُحفظ اختيار المستخدم)
  const [showTotals, setShowTotals] = useState<boolean>(false);
  useEffect(() => {
    try {
      setShowTotals(window.localStorage.getItem("dashboard.showTotals") === "1");
    } catch {
      /* ignore */
    }
  }, []);
  const toggleTotals = () => {
    setShowTotals((v) => {
      const next = !v;
      try {
        window.localStorage.setItem("dashboard.showTotals", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // الساعة الحية + التاريخ الميلادي والهجري (تُعرض داخل حاوية الموجز)
  const gregorianFull = formatGregorianFull(now, isAr);
  const hijri = formatHijri(now, isAr);
  const clockH = now.getHours();
  const clockTime = `${String(clockH % 12 || 12).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")} ${isAr ? (clockH >= 12 ? "م" : "ص") : clockH >= 12 ? "PM" : "AM"}`;

  /*
   * Metric cards live inside the executive deck grid so that, on tablet-width
   * content (iPad, or a desktop with the sidebar collapsed), they sit beside the
   * calendar as a 2×2 block instead of leaving a half-empty row.
   */
  const metricCards = (
    <div className="grid h-full grid-cols-2 gap-3 sm:gap-4 @4xl:grid-cols-4">
      <Link to="/sales" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={isAr ? "المبيعات" : "Sales"}
          value={money(data?.sales.total ?? 0)}
          subtitle={`${num(data?.sales.count ?? 0)} ${isAr ? "فاتورة" : "invoices"} · ${periodLabel}`}
          badge={isAr ? "مبيعات" : "Sales"}
          currency=""
          loading={isLoading}
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<ShoppingCart className="size-4 sm:size-5" />}
          iconClassName="bg-primary/10 text-primary"
          trend={tr(data?.sales.total, data?.sales.prevTotal)}
        />
      </Link>

      <Link to="/payments" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={isAr ? "التحصيلات" : "Collections"}
          value={money(data?.receipts.total ?? 0)}
          subtitle={`${num(data?.receipts.count ?? 0)} ${isAr ? "سند قبض" : "receipts"} · ${periodLabel}`}
          badge={isAr ? "سندات قبض" : "Receipts"}
          currency=""
          loading={isLoading}
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<Banknote className="size-4 sm:size-5" />}
          iconClassName="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          trend={tr(data?.receipts.total, data?.receipts.prevTotal)}
        />
      </Link>

      <Link to="/finance" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={isAr ? "المصروفات التشغيلية" : "Expenses"}
          value={money(data?.expenses.total ?? 0)}
          subtitle={`${num(data?.expenses.count ?? 0)} ${isAr ? "مصروف" : "expenses"} · ${periodLabel}`}
          currency=""
          loading={isLoading}
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<Wallet className="size-4 sm:size-5" />}
          iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400"
          trend={tr(data?.expenses.total, data?.expenses.prevTotal, true)}
        />
      </Link>

      <Link to="/debts" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={isAr ? "الذمم المستحقة" : "Receivables"}
          value={money(data?.fixed.receivables ?? 0)}
          subtitle={
            isAr
              ? `أرصدة ${num(data?.fixed.topDebtors.length ?? 0)} عملاء · تراكمي`
              : `${num(data?.fixed.topDebtors.length ?? 0)} customers · cumulative`
          }
          trend={liveTrend}
          badge={isAr ? "تحصيل" : "Collect"}
          currency=""
          loading={isLoading}
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<CircleDollarSign className="size-4 sm:size-5" />}
          iconClassName={
            (data?.fixed.receivables ?? 0) > 0
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          }
          highlight={(data?.fixed.receivables ?? 0) > 0}
        />
      </Link>
    </div>
  );

  return (
    <>
      {/* ═══════════════════════════════════════════════════════════════════════
          TOP EXECUTIVE BANNER — PURPOSE-BUILT MOBILE & LUXURY DESKTOP
          ═══════════════════════════════════════════════════════════════════════ */}
      <div className="mb-4 w-full rounded-2xl sm:rounded-3xl border border-border/70 bg-white dark:bg-card p-3 sm:px-5 sm:py-3.5 shadow-xs transition-all">
        {/* MOBILE VIEW (sm:hidden): Purpose-built luxury executive card */}
        <div className="flex sm:hidden flex-col gap-2.5">
          {/* Main Top Row: Avatar + Greeting & Name + Status & Role Badges */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Luxury Avatar with Status Dot */}
              <div className="relative shrink-0">
                {profile?.avatar_url ? (
                  <img
                    src={profile.avatar_url}
                    alt={userName}
                    className="size-10 rounded-full object-cover ring-2 ring-amber-500/30 shadow-2xs"
                  />
                ) : (
                  <div className="grid size-10 place-items-center rounded-full bg-gradient-to-tr from-amber-500/15 via-zinc-800/20 to-emerald-500/15 dark:from-amber-400/15 dark:via-zinc-800/60 dark:to-emerald-400/15 border border-border/60 shadow-2xs">
                    <roleMeta.icon className="size-5 text-amber-500 dark:text-amber-400" />
                  </div>
                )}
                <span
                  className="absolute -bottom-0.5 -end-0.5 flex size-3 items-center justify-center"
                  title={isAr ? "جلسة موثقة ومتصلة لحظياً" : "Live Session"}
                >
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500 ring-2 ring-card" />
                </span>
              </div>

              {/* Greeting & Name */}
              <div className="min-w-0">
                <div className="flex items-center gap-1 text-[11px] font-bold text-muted-foreground">
                  <GreetingIcon className={`size-3 shrink-0 ${greeting.color}`} />
                  <span className="truncate">{greeting.title}،</span>
                </div>
                <h2 className="text-sm font-black text-foreground tracking-tight truncate leading-tight">
                  {userName}
                </h2>
              </div>
            </div>

            {/* Badges Stack */}
            <div className="flex flex-col items-end gap-1 shrink-0">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-bold shadow-2xs ${roleMeta.badgeCls}`}
              >
                <span>{roleMeta.label}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>{isAr ? "متصل لحظياً" : "Live"}</span>
              </span>
            </div>
          </div>

          {/* Context / Subtitle Bar on Mobile */}
          <div className="flex items-center justify-between rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-border/50 px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
            <span className="truncate font-medium">
              {isAr ? "لوحة القيادة التنفيذية • متابعة مباشرة" : "Command Deck • Live Ops"}
            </span>
            <span className="shrink-0 font-medium text-amber-600 dark:text-amber-400 text-[10px]">
              {greeting.badge}
            </span>
          </div>
        </div>

        {/* DESKTOP / TABLET VIEW (hidden sm:flex): Crisp Horizontal Executive Banner */}
        <div className="hidden sm:flex flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* User Avatar */}
            <div className="relative shrink-0">
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={userName}
                  className="size-11 sm:size-12 rounded-full object-cover ring-2 ring-amber-500/30 shadow-xs"
                />
              ) : (
                <div className="relative grid size-11 sm:size-12 place-items-center rounded-full bg-gradient-to-tr from-amber-500/15 via-zinc-800/20 to-emerald-500/15 dark:from-amber-400/15 dark:via-zinc-800/60 dark:to-emerald-400/15 border border-border/60 shadow-xs">
                  <roleMeta.icon className="size-5 sm:size-6 text-amber-500 dark:text-amber-400" />
                </div>
              )}
              <span
                className="absolute -bottom-0.5 -end-0.5 flex size-3.5 items-center justify-center"
                title={isAr ? "جلسة موثقة ومتصلة لحظياً" : "Live Session"}
              >
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-500 ring-2 ring-card shadow-xs" />
              </span>
            </div>

            {/* Smart Greeting & User Name */}
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-xs sm:text-sm font-semibold text-muted-foreground flex items-center gap-1.5">
                  <GreetingIcon className={`size-3.5 sm:size-4 ${greeting.color}`} />
                  <span>{greeting.title}،</span>
                </span>
                <span className="text-sm sm:text-base md:text-lg font-black text-foreground tracking-tight">
                  {userName}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] sm:text-xs font-bold shadow-xs ${roleMeta.badgeCls}`}
                >
                  <span>{roleMeta.label}</span>
                </span>
                <span className="hidden md:inline-flex items-center text-[10.5px] font-medium text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-full px-2 py-0.2">
                  {greeting.badge}
                </span>
              </div>
              <p className="text-xs sm:text-[13px] text-muted-foreground font-medium truncate">
                {isAr
                  ? "لوحة القيادة التنفيذية • متابعة مباشرة لتدفقات الأعمال والعمليات التشغيلية"
                  : "Executive Command Deck • Live operational monitoring & business workflows"}
              </p>
            </div>
          </div>

          {/* Live System Indicator Badge */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-xs sm:text-[13px] font-semibold text-emerald-600 dark:text-emerald-400 shadow-xs">
              <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>{isAr ? "مركز العمليات متصل" : "Command Deck Active"}</span>
            </span>
          </div>
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════
          EXECUTIVE DECK — ثلاث حاويات: (الموجز + الساعة + الإطلاق) · (نبض الفترة) · (التنقّل الزمني)
          على اللابتوب تُكبَّر الحاويات الثلاث وحدها (zoom) كأنها بمقاس متصفح 105–110%
          دون أن تتجاوز عرض العمود: الأداة تحسب العرض داخل الحاوية تلقائيًا.
          ═══════════════════════════════════════════════════════════════════════ */}
      <div className="@container mb-6 space-y-4">
        <div className="grid grid-cols-1 items-stretch gap-3 sm:gap-4 @2xl:grid-cols-2 @4xl:grid-cols-12">
          {/* Card 1: Operational Briefing + Live Clock + Quick Launchers (4 cols) */}
          <div className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border/70 bg-white p-3 shadow-xs sm:rounded-3xl sm:p-3.5 @4xl:col-span-4 lg:[zoom:1.05] xl:[zoom:1.1] dark:bg-card">
            <div className="relative space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="grid size-8 place-items-center rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-600 sm:size-9 dark:text-amber-400">
                    <Activity className="size-4 sm:size-4.5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold tracking-tight text-foreground sm:text-[15px]">
                      {isAr ? "الموجز التنفيذي والجاهزية اليومية" : "Executive Operations Briefing"}
                    </h3>
                    <p className="text-[11px] font-medium text-muted-foreground sm:text-xs">
                      {isAr
                        ? "كفاءة حركة النقد ومسارات الإنجاز الفوري"
                        : "Cash velocity & rapid execution paths"}
                    </p>
                  </div>
                </div>
                <span className="hidden items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 sm:inline-flex dark:text-emerald-400">
                  <CheckCircle2 className="size-3" />
                  <span>{isAr ? "تشغيلي" : "Optimal"}</span>
                </span>
              </div>

              {/* Live Clock — يملأ المكان بين الموجز وأزرار الإطلاق */}
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-border/60 bg-gradient-to-b from-zinc-50/80 to-white px-3 py-4 text-center dark:from-zinc-900/60 dark:to-card">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-muted-foreground">
                  <Clock className="size-3 animate-pulse text-amber-500" />
                  <span>{isAr ? "التوقيت المحلي" : "Local time"}</span>
                  <Radio className="size-1.5 animate-pulse text-emerald-500" />
                </div>
                <div
                  dir="ltr"
                  className="mt-1.5 font-mono text-3xl font-black leading-none tracking-widest text-foreground sm:text-[38px]"
                >
                  {clockTime}
                </div>
                <div className="mt-3 space-y-1 text-[11px] font-semibold text-muted-foreground">
                  <div className="flex items-center justify-center gap-1.5">
                    <CalendarCheck className="size-3 shrink-0 text-amber-500" />
                    <span>{gregorianFull}</span>
                  </div>
                  {hijri && (
                    <div className="flex items-center justify-center gap-1.5 text-[10.5px]">
                      <Moon className="size-3 shrink-0 text-primary" />
                      <span>{hijri}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Fast Launchers Dock — زران في كل صف يملآن الحاوية */}
            <div className="relative mt-3 border-t border-border/50 pt-2.5">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold text-muted-foreground sm:text-xs">
                  {isAr ? "مسارات الإطلاق السريع:" : "Fast Actions:"}
                </span>
                <span className="text-[10px] font-medium text-muted-foreground/80">
                  {isAr ? "اختصارات سريعة" : "Shortcuts"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Link
                  to="/pos"
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 px-2.5 text-[11.5px] font-bold text-white shadow-xs transition-all hover:from-amber-600 hover:to-amber-700 active:scale-95 sm:text-xs"
                >
                  <Zap className="size-3 sm:size-3.5" />
                  <span>{isAr ? "نقطة البيع" : "POS"}</span>
                  <kbd className="rounded bg-black/20 px-1.5 py-0.5 text-[9px] font-mono">F2</kbd>
                </Link>

                <Link
                  to="/sales"
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 px-2.5 text-[11.5px] font-semibold text-foreground transition-all hover:bg-zinc-100 active:scale-95 sm:text-xs dark:bg-zinc-900/60 dark:hover:bg-zinc-800"
                >
                  <Receipt className="size-3 text-muted-foreground sm:size-3.5" />
                  <span>{isAr ? "الفواتير" : "Invoices"}</span>
                </Link>

                <Link
                  to="/debts"
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 px-2.5 text-[11.5px] font-semibold text-foreground transition-all hover:bg-zinc-100 active:scale-95 sm:text-xs dark:bg-zinc-900/60 dark:hover:bg-zinc-800"
                >
                  <Wallet className="size-3 text-amber-500 sm:size-3.5" />
                  <span>{isAr ? "الديون" : "Debts"}</span>
                </Link>

                <Link
                  to={"/products" as any}
                  search={{ barcode: undefined } as any}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 px-2.5 text-[11.5px] font-semibold text-foreground transition-all hover:bg-zinc-100 active:scale-95 sm:text-xs dark:bg-zinc-900/60 dark:hover:bg-zinc-800"
                >
                  <Package className="size-3 text-muted-foreground sm:size-3.5" />
                  <span>{isAr ? "المنتجات" : "Products"}</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Card 2: نبض الفترة — أهم ما يحتاج الانتباه (الوسط) */}
          <DashboardAttentionCard
            data={data}
            loading={isLoading}
            isAr={isAr}
            isCurrentDay={isSelectedToday}
            periodLabel={periodLabel}
            className="@2xl:order-last @2xl:col-span-2 @4xl:order-none @4xl:col-span-4 lg:[zoom:1.05] xl:[zoom:1.1]"
          />

          {/* Card 3: التنقّل الزمني المتكيّف (يوم/أسبوع/شهر/سنة) */}
          <DashboardPeriodNavigator
            mode={periodMode}
            anchor={anchorDate}
            now={now}
            isAr={isAr}
            onChange={(m, a) => {
              setPeriodMode(m);
              setAnchorDate(startOfDay(a));
            }}
            className="@4xl:col-span-4 lg:[zoom:1.05] xl:[zoom:1.1]"
          />

          <div className="min-w-0 @2xl:order-last @2xl:col-span-2 @4xl:order-none @4xl:col-span-12">
            {metricCards}
          </div>
        </div>
      </div>

      {/* Charts row */}
      <div className="mt-6 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="panel-elevated lg:col-span-2 p-5 rounded-3xl border border-border/80 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold">{t("dash.revenue_trend")}</h3>
              <p className="text-xs text-muted-foreground">{t("dash.last_14_days")}</p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-primary" /> {isAr ? "الإيراد" : "Revenue"}
              <span className="ms-2 h-2 w-2 rounded-full bg-chart-2" />{" "}
              {isAr ? "الطلبات" : "Orders"}
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.fixed.daily ?? []}>
                <defs>
                  <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary, #3b82f6)" stopOpacity={0.4} />
                    <stop offset="100%" stopColor="var(--primary, #3b82f6)" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#06b6d4" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="#06b6d4" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={CHART_GRID_STROKE} strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="day"
                  stroke="currentColor"
                  className="text-muted-foreground opacity-60"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  yAxisId="rev"
                  stroke="currentColor"
                  className="text-muted-foreground opacity-60"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : `${v}`)}
                />
                <YAxis
                  yAxisId="orders"
                  orientation="right"
                  stroke="currentColor"
                  className="text-muted-foreground opacity-40"
                  fontSize={10}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  itemStyle={TOOLTIP_ITEM_STYLE}
                  labelStyle={TOOLTIP_LABEL_STYLE}
                  formatter={(val: any, name: any) => [
                    name === "revenue"
                      ? money(Number(val))
                      : `${num(Number(val))} ${isAr ? "طلب" : "orders"}`,
                    name === "revenue"
                      ? isAr
                        ? "الإيراد"
                        : "Revenue"
                      : isAr
                        ? "عدد الفواتير"
                        : "Orders",
                  ]}
                />
                <Area
                  yAxisId="rev"
                  type="monotone"
                  dataKey="revenue"
                  name="revenue"
                  stroke="var(--primary, #3b82f6)"
                  strokeWidth={2.5}
                  fill="url(#g1)"
                />
                <Area
                  yAxisId="orders"
                  type="monotone"
                  dataKey="orders"
                  name="orders"
                  stroke="#06b6d4"
                  strokeWidth={2}
                  fill="url(#g2)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel-elevated flex flex-col rounded-3xl border border-border/80 p-4 shadow-sm sm:p-5">
          <DashCardHeader
            icon={<Wallet className="size-4" />}
            tone="sky"
            title={isAr ? "توزيع طرق الدفع" : "Payment mix"}
            subtitle={t("dash.last_30_days")}
            badge={paymentPie.length ? toSystemDigits(paymentPie.length) : undefined}
          />
          {paymentPie.length === 0 ? (
            <div className="grid flex-1 place-items-center py-10 text-xs text-muted-foreground">
              {t("common.no_data")}
            </div>
          ) : (
            <>
              <div className="relative mx-auto mt-1 h-36 w-36 shrink-0">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie
                      data={paymentPie}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={46}
                      outerRadius={66}
                      paddingAngle={paymentPie.length > 1 ? 2 : 0}
                      cornerRadius={6}
                      strokeWidth={0}
                    >
                      {paymentPie.map((_, i) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      itemStyle={TOOLTIP_ITEM_STYLE}
                      labelStyle={TOOLTIP_LABEL_STYLE}
                      formatter={(val: any, itemName: any) => [
                        money(Number(val)),
                        String(itemName ?? ""),
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
                  <div>
                    <span className="block text-[9px] font-bold text-muted-foreground">
                      {isAr ? "الإجمالي" : "Total"}
                    </span>
                    <span className="block font-mono text-xs font-black tabular-nums text-foreground">
                      {money(paymentTotal)}
                    </span>
                  </div>
                </div>
              </div>
              <ul className="custom-scrollbar mt-3 max-h-40 space-y-2 overflow-y-auto pe-0.5">
                {paymentPie.map((p, i) => {
                  const pct = paymentTotal > 0 ? (p.value / paymentTotal) * 100 : 0;
                  const color = CHART_COLORS[i % CHART_COLORS.length];
                  return (
                    <li key={p.name} className="text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="size-2.5 shrink-0 rounded-full ring-2 ring-background"
                            style={{ background: color }}
                          />
                          <span className="truncate font-semibold text-foreground">{p.name}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="font-mono font-bold tabular-nums text-foreground">
                            {money(p.value)}
                          </span>
                          <span className="w-10 rounded-full bg-surface-2 px-1.5 py-0.5 text-center font-mono text-[10px] font-bold tabular-nums text-muted-foreground">
                            {toSystemDigits(Math.round(pct))}%
                          </span>
                        </span>
                      </div>
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(3, pct)}%`, background: color }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      </div>

      {/* ═══════════════════════════════════════════════════════════════════════
          إجماليات العمليات — أقسام ببطاقات (أربع بطاقات لكل قسم) تتفعّل حسب الوحدات
          ═══════════════════════════════════════════════════════════════════════ */}
      {/* شريط إظهار/إخفاء تفاصيل الإجماليات — بعرض الشاشة تحت الرسوم */}
      <button
        type="button"
        onClick={toggleTotals}
        aria-expanded={showTotals}
        className="group mt-4 flex w-full items-center justify-between gap-3 rounded-2xl border border-border/70 bg-white px-3 py-2.5 text-start shadow-xs transition-all hover:border-primary/30 hover:shadow-sm sm:rounded-3xl sm:px-4 dark:bg-card"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
            <LayoutGrid className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-foreground">
              {isAr ? "إجماليات العمليات" : "Operations totals"}
            </span>
            <span className="block truncate text-[11px] font-medium text-muted-foreground">
              {isAr
                ? "المبيعات · المشتريات · المصروفات · سندات القبض والصرف · الرواتب · الإنتاج"
                : "Sales · Purchases · Expenses · Receipts & payouts · Payroll · Production"}
              {" · "}
              {periodLabel}
            </span>
          </span>
        </span>
        <span
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-bold transition-all ${
            showTotals
              ? "border border-border/70 bg-zinc-50 text-foreground dark:bg-zinc-900/60"
              : "bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-xs"
          }`}
        >
          {showTotals ? (isAr ? "إخفاء" : "Hide") : isAr ? "إظهار المزيد" : "Show more"}
          <ChevronDown
            className={`size-3.5 transition-transform duration-300 ${showTotals ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      {showTotals && (
        <div className="mt-4 space-y-6 animate-in fade-in slide-in-from-top-2 duration-300">
          {/* ── المبيعات ── */}
          <DashboardSection
            title={isAr ? "المبيعات" : "Sales"}
            subtitle={periodLabel}
            icon={<ShoppingCart className="size-4" />}
            tone="primary"
            to="/sales"
          >
            <DashboardStatCard
              title={isAr ? "إجمالي المبيعات" : "Total sales"}
              value={money(data?.sales.total ?? 0)}
              subtitle={`${num(data?.sales.count ?? 0)} ${isAr ? "فاتورة مبيعات" : "sales invoices"}`}
              icon={<ShoppingCart className="size-4" />}
              tone="primary"
              trend={tr(data?.sales.total, data?.prev.sales.total)}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "المحصّل من المبيعات" : "Collected on sales"}
              value={money(data?.sales.paid ?? 0)}
              subtitle={isAr ? "المدفوع ضمن الفواتير" : "Paid within invoices"}
              icon={<Banknote className="size-4" />}
              tone="emerald"
              trend={tr(data?.sales.paid, data?.prev.sales.paid)}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "المتبقي على العملاء" : "Customer balance (unpaid)"}
              value={money(data?.sales.unpaid ?? 0)}
              subtitle={isAr ? "آجل فواتير الفترة" : "Credit from period invoices"}
              icon={<Users className="size-4" />}
              tone="amber"
              trend={tr(data?.sales.unpaid, data?.prev.sales.unpaid, true)}
              loading={isLoading}
              to="/debts"
            />
            <DashboardStatCard
              title={isAr ? "متوسط الفاتورة" : "Average invoice"}
              value={money(data?.sales.avg ?? 0)}
              subtitle={isAr ? "متوسط قيمة الفاتورة الواحدة" : "Per invoice value"}
              icon={<Receipt className="size-4" />}
              tone="sky"
              trend={tr(data?.sales.avg, data?.prev.sales.avg)}
              loading={isLoading}
            />
          </DashboardSection>

          {/* ── المشتريات ── */}
          {isModuleEnabled("purchases") && (
            <DashboardSection
              title={isAr ? "المشتريات" : "Purchases"}
              subtitle={periodLabel}
              icon={<FileText className="size-4" />}
              tone="violet"
              to="/purchases"
            >
              <DashboardStatCard
                title={isAr ? "إجمالي المشتريات" : "Total purchases"}
                value={money(data?.purchases.total ?? 0)}
                subtitle={`${num(data?.purchases.count ?? 0)} ${isAr ? "فاتورة شراء" : "purchase invoices"}`}
                icon={<FileText className="size-4" />}
                tone="violet"
                trend={tr(data?.purchases.total, data?.prev.purchases.total, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "المدفوع للموردين" : "Paid to suppliers"}
                value={money(data?.purchases.paid ?? 0)}
                subtitle={isAr ? "المسدد ضمن فواتير الشراء" : "Paid within purchase invoices"}
                icon={<Banknote className="size-4" />}
                tone="emerald"
                trend={tr(data?.purchases.paid, data?.prev.purchases.paid)}
                loading={isLoading}
                to="/payment-vouchers"
              />
              <DashboardStatCard
                title={isAr ? "المتبقي على الموردين" : "Owed to suppliers"}
                value={money(data?.purchases.owed ?? 0)}
                subtitle={isAr ? "آجل فواتير شراء الفترة" : "Credit from period purchases"}
                icon={<Wallet className="size-4" />}
                tone="amber"
                trend={tr(data?.purchases.owed, data?.prev.purchases.owed, true)}
                loading={isLoading}
                to="/suppliers"
              />
              <DashboardStatCard
                title={isAr ? "متوسط فاتورة الشراء" : "Avg purchase invoice"}
                value={money(avgOf(data?.purchases.total, data?.purchases.count))}
                subtitle={isAr ? "متوسط قيمة فاتورة الشراء" : "Per purchase invoice"}
                icon={<Layers className="size-4" />}
                tone="sky"
                trend={tr(
                  avgOf(data?.purchases.total, data?.purchases.count),
                  avgOf(data?.prev.purchases.total, data?.prev.purchases.count),
                  true,
                )}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── المصروفات ── */}
          {isModuleEnabled("expenses") && (
            <DashboardSection
              title={isAr ? "المصروفات" : "Expenses"}
              subtitle={periodLabel}
              icon={<Wallet className="size-4" />}
              tone="amber"
              to="/expenses"
            >
              <DashboardStatCard
                title={isAr ? "إجمالي المصروفات" : "Total expenses"}
                value={money(data?.expenses.total ?? 0)}
                subtitle={`${num(data?.expenses.count ?? 0)} ${isAr ? "قيد مصروف" : "expense entries"}`}
                icon={<Wallet className="size-4" />}
                tone="amber"
                trend={tr(data?.expenses.total, data?.prev.expenses.total, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "المدفوع من المصروفات" : "Paid expenses"}
                value={money(data?.expenses.paid ?? 0)}
                subtitle={isAr ? "المسدد فعليًا من القيود" : "Settled from entries"}
                icon={<Banknote className="size-4" />}
                tone="emerald"
                trend={tr(data?.expenses.paid, data?.prev.expenses.paid, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "المتبقي من المصروفات" : "Unpaid expenses"}
                value={money(data?.expenses.unpaid ?? 0)}
                subtitle={isAr ? "مستحق لم يُسدد بعد" : "Outstanding, not yet paid"}
                icon={<AlertTriangle className="size-4" />}
                tone="rose"
                trend={tr(data?.expenses.unpaid, data?.prev.expenses.unpaid, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عدد المصروفات" : "Expense entries"}
                value={num(data?.expenses.count ?? 0)}
                subtitle={isAr ? "قيود مرحّلة خلال الفترة" : "Posted entries in period"}
                icon={<Receipt className="size-4" />}
                tone="sky"
                trend={tr(data?.expenses.count, data?.prev.expenses.count, true)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── سندات القبض (المقبوضات) ── */}
          {isModuleEnabled("payments") && (
            <DashboardSection
              title={isAr ? "سندات القبض" : "Receipt vouchers"}
              subtitle={periodLabel}
              icon={<Banknote className="size-4" />}
              tone="emerald"
              to="/payments"
            >
              <DashboardStatCard
                title={isAr ? "إجمالي المقبوضات" : "Total receipts"}
                value={money(data?.receipts.total ?? 0)}
                subtitle={`${num(data?.receipts.count ?? 0)} ${isAr ? "سند قبض" : "receipt vouchers"}`}
                icon={<Banknote className="size-4" />}
                tone="emerald"
                trend={tr(data?.receipts.total, data?.prev.receipts.total)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عدد سندات القبض" : "Receipt vouchers count"}
                value={num(data?.receipts.count ?? 0)}
                subtitle={isAr ? "سندات مسجلة خلال الفترة" : "Vouchers in period"}
                icon={<ScrollText className="size-4" />}
                tone="primary"
                trend={tr(data?.receipts.count, data?.prev.receipts.count)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "متوسط السند" : "Average voucher"}
                value={money(data?.receipts.avg ?? 0)}
                subtitle={isAr ? "متوسط قيمة سند القبض" : "Per receipt voucher"}
                icon={<CircleDollarSign className="size-4" />}
                tone="sky"
                trend={tr(data?.receipts.avg, data?.prev.receipts.avg)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عملاء سددوا" : "Customers paid"}
                value={num(data?.receipts.customers ?? 0)}
                subtitle={isAr ? "عملاء مختلفون سددوا دفعات" : "Distinct paying customers"}
                icon={<Users className="size-4" />}
                tone="amber"
                trend={tr(data?.receipts.customers, data?.prev.receipts.customers)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── سندات الصرف (المدفوعات للموردين) ── */}
          {isModuleEnabled("payments") && (
            <DashboardSection
              title={isAr ? "سندات الصرف" : "Payment vouchers"}
              subtitle={periodLabel}
              icon={<ScrollText className="size-4" />}
              tone="rose"
              to="/payment-vouchers"
            >
              <DashboardStatCard
                title={isAr ? "إجمالي سندات الصرف" : "Total payment vouchers"}
                value={money(data?.payments.total ?? 0)}
                subtitle={`${num(data?.payments.count ?? 0)} ${isAr ? "سند صرف" : "payment vouchers"}`}
                icon={<ScrollText className="size-4" />}
                tone="rose"
                trend={tr(data?.payments.total, data?.prev.payments.total, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عدد سندات الصرف" : "Payment vouchers count"}
                value={num(data?.payments.count ?? 0)}
                subtitle={isAr ? "سندات مسجلة خلال الفترة" : "Vouchers in period"}
                icon={<Receipt className="size-4" />}
                tone="primary"
                trend={tr(data?.payments.count, data?.prev.payments.count, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "متوسط السند" : "Average voucher"}
                value={money(data?.payments.avg ?? 0)}
                subtitle={isAr ? "متوسط قيمة سند الصرف" : "Per payment voucher"}
                icon={<CircleDollarSign className="size-4" />}
                tone="sky"
                trend={tr(data?.payments.avg, data?.prev.payments.avg, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "موردون مستفيدون" : "Suppliers paid"}
                value={num(data?.payments.suppliers ?? 0)}
                subtitle={isAr ? "موردون مختلفون استلموا دفعات" : "Distinct suppliers paid"}
                icon={<Users className="size-4" />}
                tone="amber"
                trend={tr(data?.payments.suppliers, data?.prev.payments.suppliers)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── الرواتب والموظفون (وحدة HR) ── */}
          {isModuleEnabled("hr") && (
            <DashboardSection
              title={isAr ? "الرواتب والموظفين" : "Payroll & employees"}
              subtitle={periodLabel}
              icon={<HardHat className="size-4" />}
              tone="violet"
              to="/hr/payroll"
            >
              <DashboardStatCard
                title={isAr ? "الموظفون النشطون" : "Active employees"}
                value={num(data?.hr.activeEmployees ?? 0)}
                subtitle={
                  isAr
                    ? `من أصل ${num(data?.hr.totalEmployees ?? 0)} موظف`
                    : `of ${num(data?.hr.totalEmployees ?? 0)} employees`
                }
                icon={<HardHat className="size-4" />}
                tone="violet"
                trend={liveTrend}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "إجمالي الرواتب" : "Payroll total"}
                value={money(data?.hr.payrollTotal ?? 0)}
                subtitle={`${num(data?.hr.payrollRuns ?? 0)} ${isAr ? "تشغيلة رواتب" : "payroll runs"}`}
                icon={<CircleDollarSign className="size-4" />}
                tone="emerald"
                trend={tr(data?.hr.payrollTotal, data?.prev.payroll.payrollTotal, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "صافي الرواتب" : "Net payroll"}
                value={money(data?.hr.payrollNet ?? 0)}
                subtitle={`${num(data?.hr.payrollEmployees ?? 0)} ${isAr ? "موظف ضمن المسير" : "employees on payroll"}`}
                icon={<Banknote className="size-4" />}
                tone="primary"
                trend={tr(data?.hr.payrollNet, data?.prev.payroll.payrollNet, true)}
                loading={isLoading}
                to="/hr/payroll"
              />
              <DashboardStatCard
                title={isAr ? "الاستقطاعات" : "Deductions"}
                value={money(data?.hr.payrollDeductions ?? 0)}
                subtitle={isAr ? "خصومات واستقطاعات المسير" : "Payroll deductions"}
                icon={<Layers className="size-4" />}
                tone="rose"
                trend={tr(data?.hr.payrollDeductions, data?.prev.payroll.payrollDeductions)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── الإنتاج ── */}
          <DashboardSection
            title={isAr ? "الإنتاج" : "Production"}
            subtitle={periodLabel}
            icon={<Factory className="size-4" />}
            tone="sky"
            to="/production"
          >
            <DashboardStatCard
              title={isAr ? "أوامر الإنتاج" : "Production orders"}
              value={num(data?.production.orders ?? 0)}
              subtitle={`${num(data?.production.postedOrders ?? 0)} ${isAr ? "أمر معتمد" : "posted orders"}`}
              icon={<Factory className="size-4" />}
              tone="sky"
              trend={tr(data?.production.orders, data?.prev.production.orders)}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "إجمالي تكاليف الإنتاج" : "Total production cost"}
              value={money(data?.production.totalCost ?? 0)}
              subtitle={isAr ? "للأوامر المعتمدة فقط" : "Posted orders only"}
              icon={<CircleDollarSign className="size-4" />}
              tone="amber"
              trend={tr(data?.production.totalCost, data?.prev.production.totalCost, true)}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "تكلفة المواد" : "Material cost"}
              value={money(data?.production.materialCost ?? 0)}
              subtitle={isAr ? "المواد الخام المستهلكة" : "Raw materials consumed"}
              icon={<Boxes className="size-4" />}
              tone="violet"
              trend={tr(data?.production.materialCost, data?.prev.production.materialCost, true)}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "تكاليف التحويل" : "Conversion cost"}
              value={money(data?.production.conversionCost ?? 0)}
              subtitle={isAr ? "عمالة وتشغيل مباشر" : "Direct labor & overhead"}
              icon={<Layers className="size-4" />}
              tone="emerald"
              trend={tr(
                data?.production.conversionCost,
                data?.prev.production.conversionCost,
                true,
              )}
              loading={isLoading}
            />
          </DashboardSection>

          {/* ── المطحنة (وحدة + وضع المطحنة مفعّل) ── */}
          {isModuleEnabled("milling_operations") && isMillingActive && (
            <DashboardSection
              title={isAr ? "المطحنة" : "Milling"}
              subtitle={periodLabel}
              icon={<Wheat className="size-4" />}
              tone="amber"
              to="/milling/performance"
            >
              <DashboardStatCard
                title={isAr ? "مستندات الطحن" : "Milling documents"}
                value={num(data?.milling.documents ?? 0)}
                subtitle={isAr ? "مستندات خدمة الطحن" : "Milling service documents"}
                icon={<Wheat className="size-4" />}
                tone="amber"
                trend={tr(data?.milling.documents, data?.prev.milling.documents)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "إجمالي أجور الطحن" : "Milling fee revenue"}
                value={money(data?.milling.feeRevenue ?? 0)}
                subtitle={isAr ? "بعد الخصومات" : "Net of discounts"}
                icon={<CircleDollarSign className="size-4" />}
                tone="emerald"
                trend={tr(data?.milling.feeRevenue, data?.prev.milling.feeRevenue)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "الكميات المطحونة" : "Milled quantity"}
                value={`${num(data?.milling.milledKg ?? 0)} ${isAr ? "كجم" : "kg"}`}
                subtitle={`${num(data?.milling.milledBags ?? 0)} ${isAr ? "كيس" : "bags"}`}
                icon={<Boxes className="size-4" />}
                tone="sky"
                trend={tr(data?.milling.milledKg, data?.prev.milling.milledKg)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "تكاليف تشغيل المطحنة" : "Milling operation costs"}
                value={money(data?.milling.operationCosts ?? 0)}
                subtitle={isAr ? "ديزل + أجور مباشرة" : "Diesel + direct labor"}
                icon={<Layers className="size-4" />}
                tone="rose"
                trend={tr(data?.milling.operationCosts, data?.prev.milling.operationCosts, true)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── المرتجعات (وحدة returns) ── */}
          {isModuleEnabled("returns") && (
            <DashboardSection
              title={isAr ? "المرتجعات" : "Returns"}
              subtitle={periodLabel}
              icon={<Undo2 className="size-4" />}
              tone="rose"
              to="/sales-returns"
            >
              <DashboardStatCard
                title={isAr ? "مرتجعات المبيعات" : "Sales returns"}
                value={money(data?.returns.salesTotal ?? 0)}
                subtitle={`${num(data?.returns.salesCount ?? 0)} ${isAr ? "مرتجع مبيعات" : "sales returns"}`}
                icon={<Undo2 className="size-4" />}
                tone="rose"
                trend={tr(data?.returns.salesTotal, data?.prev.returns.salesTotal, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عدد مرتجعات المبيعات" : "Sales returns count"}
                value={num(data?.returns.salesCount ?? 0)}
                subtitle={isAr ? "مستندات مرتجع من العملاء" : "Customer return documents"}
                icon={<Receipt className="size-4" />}
                tone="amber"
                trend={tr(data?.returns.salesCount, data?.prev.returns.salesCount, true)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "مرتجعات المشتريات" : "Purchase returns"}
                value={money(data?.returns.purchaseTotal ?? 0)}
                subtitle={`${num(data?.returns.purchaseCount ?? 0)} ${isAr ? "مرتجع مشتريات" : "purchase returns"}`}
                icon={<Undo2 className="size-4" />}
                tone="violet"
                trend={tr(data?.returns.purchaseTotal, data?.prev.returns.purchaseTotal)}
                loading={isLoading}
              />
              <DashboardStatCard
                title={isAr ? "عدد مرتجعات المشتريات" : "Purchase returns count"}
                value={num(data?.returns.purchaseCount ?? 0)}
                subtitle={isAr ? "مستندات مرتجع للموردين" : "Supplier return documents"}
                icon={<Receipt className="size-4" />}
                tone="sky"
                trend={tr(data?.returns.purchaseCount, data?.prev.returns.purchaseCount)}
                loading={isLoading}
              />
            </DashboardSection>
          )}

          {/* ── المخزون ── */}
          <DashboardSection
            title={isAr ? "المخزون" : "Inventory"}
            subtitle={periodLabel}
            icon={<Warehouse className="size-4" />}
            tone="emerald"
            to="/inventory"
          >
            <DashboardStatCard
              title={isAr ? "تنبيهات المخزون" : "Stock alerts"}
              value={num(data?.inventory.lowStockCount ?? 0)}
              subtitle={isAr ? "أصناف تحت الحد الأدنى" : "Below min stock"}
              icon={<AlertTriangle className="size-4" />}
              tone="amber"
              trend={liveTrend}
              loading={isLoading}
              highlight={(data?.inventory.lowStockCount ?? 0) > 0}
            />
            <DashboardStatCard
              title={isAr ? "أصناف نافدة" : "Out of stock"}
              value={num(data?.inventory.outOfStockCount ?? 0)}
              subtitle={isAr ? "رصيدها صفر أو أقل" : "Zero or negative stock"}
              icon={<Boxes className="size-4" />}
              tone="rose"
              trend={liveTrend}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "أصناف ضمن الحد" : "Healthy items"}
              value={num(data?.inventory.healthyCount ?? 0)}
              subtitle={isAr ? "فوق الحد الأدنى للمخزون" : "Above minimum stock"}
              icon={<CheckCircle2 className="size-4" />}
              tone="emerald"
              trend={liveTrend}
              loading={isLoading}
            />
            <DashboardStatCard
              title={isAr ? "إجمالي الأصناف" : "Total products"}
              value={num(data?.inventory.totalProducts ?? 0)}
              subtitle={isAr ? "كل الأصناف المعرّفة" : "All defined products"}
              icon={<Package className="size-4" />}
              tone="primary"
              trend={liveTrend}
              loading={isLoading}
            />
          </DashboardSection>
        </div>
      )}

      {/* أفضل المنتجات • أحدث المبيعات — قوائم مدمجة بارتفاع محدود */}
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <DashListCard
          icon={<Trophy className="size-4" />}
          tone="amber"
          title={t("dash.top_products")}
          subtitle={t("dash.last_30_days")}
          badge={
            data?.fixed.topProducts?.length
              ? toSystemDigits(data.fixed.topProducts.length)
              : undefined
          }
          empty={(data?.fixed.topProducts.length ?? 0) === 0}
          emptyLabel={t("common.no_data")}
        >
          {(data?.fixed.topProducts ?? []).map((tp, i) => {
            const max = data!.fixed.topProducts[0].total || 1;
            const pct = Math.min(100, Math.max(4, (tp.total / max) * 100));
            const name =
              (lang === "ar"
                ? tp.product?.name_ar || tp.product?.name
                : tp.product?.name || tp.product?.name_ar) || "—";
            return (
              <li key={i} className="flex items-center gap-2.5 px-1 py-2">
                <RankBadge rank={i + 1} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-foreground sm:text-[13px]">
                      {name}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-black tabular-nums text-foreground">
                      {money(tp.total)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          i === 0
                            ? "bg-gradient-to-l from-amber-400 to-amber-600"
                            : i === 1
                              ? "bg-gradient-to-l from-slate-300 to-slate-500"
                              : i === 2
                                ? "bg-gradient-to-l from-orange-500 to-amber-800"
                                : "bg-primary/60"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
                      {num(tp.qty)} {isAr ? "مباع" : "sold"}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </DashListCard>

        <DashListCard
          icon={<Receipt className="size-4" />}
          tone="emerald"
          title={t("dash.recent_sales")}
          subtitle={isAr ? "أحدث حركات الفواتير المسجلة" : "Latest invoice activity"}
          action={
            <Link
              to="/sales"
              className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10"
            >
              {isAr ? "السجل كامل" : "Full log"}
              <ChevronLeft className="size-3.5 ltr:rotate-180" />
            </Link>
          }
          empty={(data?.fixed.recent.length ?? 0) === 0}
          emptyLabel={t("dash.no_invoices_hint")}
        >
          {(data?.fixed.recent ?? []).map((r: any) => {
            const isPaid = r.status === "paid";
            const isPartial = r.status === "partial";
            const customerName = r.customers?.name ?? (isAr ? "عميل نقدي" : "Walk-in");
            const statusCls = isPaid
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : isPartial
                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                : "bg-surface-2 text-muted-foreground";
            const statusLabel = isPaid
              ? isAr
                ? "مدفوعة"
                : "Paid"
              : isPartial
                ? isAr
                  ? "جزئي"
                  : "Partial"
                : isAr
                  ? "معلقة"
                  : "Pending";
            return (
              <li key={r.id} className="flex items-center gap-2.5 px-1 py-2">
                <PartyAvatar name={customerName} className="size-8 text-xs" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-bold text-foreground sm:text-[13px]">
                    {customerName}
                  </div>
                  <div className="flex items-center gap-1.5 truncate font-mono text-[10px] text-muted-foreground">
                    <span>{toSystemDigits(r.invoice_number ?? "")}</span>
                    <span className="opacity-50">•</span>
                    <span>{formatFormalDate(r.created_at, { isRtl: isAr })}</span>
                  </div>
                </div>
                <div className="shrink-0 text-end">
                  <div className="font-mono text-xs font-black tabular-nums text-foreground">
                    {money(Number(r.total))}
                  </div>
                  <span
                    className={`mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[9px] font-bold ${statusCls}`}
                  >
                    <span
                      className={`size-1 rounded-full ${isPaid ? "bg-emerald-500" : isPartial ? "bg-amber-500" : "bg-muted-foreground"}`}
                    />
                    {statusLabel}
                  </span>
                </div>
              </li>
            );
          })}
        </DashListCard>
      </div>

      {/* منتجات على وشك النفاد • أعلى الديون */}
      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <DashListCard
          icon={<Boxes className="size-4" />}
          tone="rose"
          title={isAr ? "منتجات على وشك النفاد" : "Low stock alerts"}
          subtitle={isAr ? "المنتجات تحت الحد الأدنى" : "Products below minimum"}
          badge={
            data?.fixed.lowStock.length ? toSystemDigits(data.fixed.lowStock.length) : undefined
          }
          action={
            <Link
              to="/products"
              search={{ barcode: undefined, productId: undefined }}
              className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10"
            >
              {isAr ? "الكل" : "All"}
              <ChevronLeft className="size-3.5 ltr:rotate-180" />
            </Link>
          }
          empty={(data?.fixed.lowStock.length ?? 0) === 0}
          emptyLabel={`✓ ${isAr ? "المخزون بحالة جيدة" : "All stock is healthy"}`}
          emptyTone="good"
        >
          {(data?.fixed.lowStock ?? []).map((p: any) => {
            const name = (isAr ? p.name_ar || p.name : p.name || p.name_ar) || "—";
            const stock = Number(p.stock ?? 0);
            const min = Number(p.min_stock ?? 0);
            const ratio = min > 0 ? Math.max(0, Math.min(1, stock / min)) : 0;
            const out = stock <= 0;
            return (
              <li key={p.id} className="flex items-center gap-2.5 px-1 py-2">
                <span
                  className={`grid size-8 shrink-0 place-items-center rounded-full ${
                    out
                      ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                      : "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                  }`}
                >
                  <Package className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-foreground sm:text-[13px]">
                      {name}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[11px] font-black tabular-nums ${
                        out
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {toSystemDigits(num(stock))}
                      <span className="font-semibold text-muted-foreground">
                        {" "}
                        / {toSystemDigits(num(min))}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className={`h-full rounded-full ${out ? "bg-rose-500" : "bg-amber-500"}`}
                      style={{ width: `${Math.max(3, ratio * 100)}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </DashListCard>

        <DashListCard
          icon={<Users className="size-4" />}
          tone="violet"
          title={isAr ? "أعلى الديون" : "Top debtors"}
          subtitle={isAr ? "أعلى أرصدة العملاء المستحقة" : "Largest customer balances"}
          action={
            <Link
              to="/debts"
              className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10"
            >
              {isAr ? "الكل" : "All"}
              <ChevronLeft className="size-3.5 ltr:rotate-180" />
            </Link>
          }
          empty={(data?.fixed.topDebtors.length ?? 0) === 0}
          emptyLabel={`✓ ${isAr ? "لا توجد ذمم" : "No outstanding balances"}`}
          emptyTone="good"
        >
          {(data?.fixed.topDebtors ?? []).map((c: any) => {
            const maxDebt = Number(data?.fixed.topDebtors?.[0]?.balance ?? 0) || 1;
            const pct = Math.min(100, Math.max(4, (Number(c.balance) / maxDebt) * 100));
            return (
              <li key={c.id} className="flex items-center gap-2.5 px-1 py-2">
                <PartyAvatar name={c.name ?? "—"} className="size-8 text-xs" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-foreground sm:text-[13px]">
                      {c.name}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-black tabular-nums text-rose-600 dark:text-rose-400">
                      {money(Number(c.balance))}
                    </span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-gradient-to-l from-rose-400 to-rose-600"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </li>
            );
          })}
        </DashListCard>
      </div>
    </>
  );
}

type DashTone = "amber" | "emerald" | "rose" | "violet" | "sky";

const DASH_TONES: Record<DashTone, string> = {
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
};

/** ترويسة بطاقة موحّدة: أيقونة دائرية + عنوان + وصف + شارة/إجراء. */
function DashCardHeader({
  icon,
  tone,
  title,
  subtitle,
  badge,
  action,
}: {
  icon: React.ReactNode;
  tone: DashTone;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-full border ${DASH_TONES[tone]}`}
        >
          {icon}
        </span>
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 truncate text-sm font-bold text-foreground">
            {title}
            {badge != null && (
              <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-[10px] font-bold text-muted-foreground">
                {badge}
              </span>
            )}
          </h3>
          {subtitle && (
            <p className="truncate text-[11px] font-medium text-muted-foreground">{subtitle}</p>
          )}
        </div>
      </div>
      {action}
    </div>
  );
}

/** بطاقة قائمة مدمجة: صفوف رفيعة بفواصل، وارتفاع أقصى مع تمرير داخلي. */
function DashListCard({
  icon,
  tone,
  title,
  subtitle,
  badge,
  action,
  empty,
  emptyLabel,
  emptyTone = "muted",
  children,
}: {
  icon: React.ReactNode;
  tone: DashTone;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  empty: boolean;
  emptyLabel: React.ReactNode;
  emptyTone?: "muted" | "good";
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-3xl border border-border/80 bg-card p-3.5 shadow-sm sm:p-4">
      <DashCardHeader
        icon={icon}
        tone={tone}
        title={title}
        subtitle={subtitle}
        badge={badge}
        action={action}
      />
      {empty ? (
        <div
          className={`grid place-items-center py-8 text-xs ${
            emptyTone === "good" ? "text-emerald-500" : "text-muted-foreground"
          }`}
        >
          {emptyLabel}
        </div>
      ) : (
        <ul className="custom-scrollbar -mx-1 max-h-[296px] divide-y divide-border/50 overflow-y-auto px-1">
          {children}
        </ul>
      )}
    </div>
  );
}

/** رقم الترتيب: دائرة — ذهبية/فضية/برونزية للثلاثة الأوائل. */
function RankBadge({ rank }: { rank: number }) {
  const medal =
    rank === 1
      ? "bg-gradient-to-br from-amber-300 to-amber-600 text-white ring-amber-400/40 shadow-amber-500/30"
      : rank === 2
        ? "bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800 ring-slate-300/50 shadow-slate-400/30"
        : rank === 3
          ? "bg-gradient-to-br from-orange-400 to-amber-800 text-white ring-orange-500/40 shadow-orange-700/30"
          : "bg-surface-2 text-muted-foreground ring-border/60";
  return (
    <span
      className={`grid size-8 shrink-0 place-items-center rounded-full font-mono text-xs font-black shadow-sm ring-1 ${medal}`}
      aria-label={`${rank}`}
    >
      {rank <= 3 ? (
        <span className="flex flex-col items-center leading-none">
          <Crown className="mb-px size-2.5" />
          {toSystemDigits(rank)}
        </span>
      ) : (
        toSystemDigits(rank)
      )}
    </span>
  );
}

function MiniBadge({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "pos" | "neg" | "warn" | "neutral";
}) {
  const cls =
    tone === "pos"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
      : tone === "neg"
        ? "border-rose-500/30 bg-rose-500/10 text-rose-500"
        : tone === "neutral"
          ? "border-primary/25 bg-primary/5 text-primary"
          : "border-amber-500/30 bg-amber-500/10 text-amber-500";
  return (
    <div className={`rounded-full border px-3 py-1 text-xs backdrop-blur shadow-sm ${cls}`}>
      <span className="opacity-70">{label}:</span>{" "}
      <span className="font-bold font-mono">{value}</span>
    </div>
  );
}
