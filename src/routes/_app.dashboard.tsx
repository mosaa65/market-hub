import * as React from "react";
import { lazy, useState, useEffect, useMemo } from "react";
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
import { useAuth } from "@/lib/auth";
import { money, num } from "@/lib/format";
import { PartyAvatar } from "@/components/commerce/party-picker";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
import {
  ArrowUpRight,
  ArrowDownRight,
  DollarSign,
  ShoppingCart,
  Users,
  AlertTriangle,
  Package,
  TrendingUp,
  Wallet,
  ArrowRight,
  Sparkles,
  Receipt,
  Trophy,
  UserCheck,
  Award,
  Boxes,
  Sun,
  Moon,
  Sunrise,
  Crown,
  ShieldCheck,
  Calendar as CalendarIcon,
  CalendarDays,
  Clock,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  CalendarCheck,
  Radio,
  Activity,
  Zap,
  CheckCircle2,
} from "lucide-react";
const DashboardCharts = lazy(() => import("@/components/dashboard/dashboard-charts"));
import { nestApi } from "@/lib/api/nest-client";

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

  // Selected Date, Calendar View Month & Live Clock State
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => new Date());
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

  const { data } = useQuery({
    queryKey: ["dashboard-v2"],
    staleTime: 180_000, // 3 minutes cache for dashboard metrics
    queryFn: async () => {
      const since = new Date(Date.now() - 30 * 86400_000).toISOString();
      const since14 = new Date(Date.now() - 14 * 86400_000).toISOString();
      const [sales, customers, products, inv, items, recent, expenses] = await Promise.all([
        supabase
          .from("sales_invoices")
          .select("id,invoice_number,total,paid,payment_method,created_at,status,customer_id")
          // sales_invoices.status is lowercase — exclude drafts/cancelled only.
          .not("status", "in", "(draft,cancelled)")
          .gte("created_at", since),
        supabase
          .from("customers")
          .select("id,name,balance", { count: "exact" })
          .eq("is_active", true)
          .limit(500),
        supabase.from("products").select("id,name,name_ar,min_stock,sale_price").limit(1000),
        supabase.from("inventory").select("product_id,quantity").limit(2000),
        supabase
          .from("sales_invoice_items")
          .select(
            "product_id,quantity,total,invoice_id,sales_invoices!inner(created_at,customer_id)",
          )
          .gte("sales_invoices.created_at", since)
          .limit(2000),
        supabase
          .from("sales_invoices")
          .select("id,invoice_number,total,status,created_at,customers(name)")
          .gte("created_at", since14)
          .order("created_at", { ascending: false })
          .limit(8),
        (supabase as any)
          .from("expense_entries")
          .select("total_amount,paid_amount,status,expense_date,created_at")
          .in("status", ["POSTED", "PARTIALLY_PAID", "PAID", "CLOSED"])
          .gte("expense_date", since.slice(0, 10)),
      ]);

      const salesRows = sales.data ?? [];
      const stockMap = new Map<string, number>();
      (inv.data ?? []).forEach((r: any) =>
        stockMap.set(r.product_id, (stockMap.get(r.product_id) ?? 0) + Number(r.quantity)),
      );
      const lowStock = (products.data ?? []).filter(
        (p: any) => (stockMap.get(p.id) ?? 0) <= Number(p.min_stock ?? 0),
      );

      const daily: { day: string; revenue: number; orders: number }[] = [];
      for (let i = 13; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400_000);
        const key = d.toISOString().slice(0, 10);
        const label = formatFormalDate(d, { isRtl: lang === "ar" }).slice(5);
        const rows = salesRows.filter((r) => (r as any).created_at.slice(0, 10) === key);
        daily.push({
          day: label,
          revenue: rows.reduce((a, r: any) => a + Number(r.total), 0),
          orders: rows.length,
        });
      }

      const prodAgg = new Map<string, { qty: number; total: number }>();
      (items.data ?? []).forEach((it: any) => {
        const cur = prodAgg.get(it.product_id) ?? { qty: 0, total: 0 };
        cur.qty += Number(it.quantity);
        cur.total += Number(it.total);
        prodAgg.set(it.product_id, cur);
      });
      const prodMap = new Map((products.data ?? []).map((p: any) => [p.id, p]));
      const topProducts = Array.from(prodAgg.entries())
        .map(([id, v]) => ({ ...v, product: prodMap.get(id) as any }))
        .filter((x) => x.product)
        .sort((a, b) => b.total - a.total)
        .slice(0, 5);

      const paySplit: Record<string, number> = {};
      salesRows.forEach((r: any) => {
        const label = paymentMethodLabel(r.payment_method, lang === "ar");
        paySplit[label] = (paySplit[label] ?? 0) + Number(r.paid);
      });

      const totalRev = salesRows.reduce((a, r: any) => a + Number(r.total), 0);
      const totalPaid = salesRows.reduce((a, r: any) => a + Number(r.paid), 0);
      const expRows = (expenses.data ?? []) as any[];
      const totalExpenses = expRows.reduce((a, r) => a + Number(r.total_amount || 0), 0);
      const totalExpenseCashPaid = expRows.reduce((a, r) => a + Number(r.paid_amount || 0), 0);
      const receivables = (customers.data ?? []).reduce(
        (a, r: any) => a + Math.max(0, Number(r.balance ?? 0)),
        0,
      );
      const topDebtors = (customers.data ?? [])
        .filter((c: any) => Number(c.balance) > 0)
        .sort((a: any, b: any) => Number(b.balance) - Number(a.balance))
        .slice(0, 5);

      return {
        allSalesRows: salesRows,
        revenue: totalRev,
        collected: totalPaid,
        orders: salesRows.length,
        customers: customers.count ?? 0,
        alerts: lowStock.length,
        expenses: totalExpenses,
        receivables,
        netCash: totalPaid - totalExpenseCashPaid,
        daily,
        topProducts,
        paySplit,
        recent: recent.data ?? [],
        lowStock: lowStock.slice(0, 6).map((p: any) => ({ ...p, stock: stockMap.get(p.id) ?? 0 })),
        topDebtors,
      };
    },
  });

  const paymentPie = Object.entries(data?.paySplit ?? {}).map(([name, value]) => ({ name, value }));
  const paymentTotal = paymentPie.reduce((sum, p) => sum + Number(p.value || 0), 0);

  const GreetingIcon = greeting.icon;

  /*
   * Metric cards live inside the executive deck grid so that, on tablet-width
   * content (iPad, or a desktop with the sidebar collapsed), they sit beside the
   * calendar as a 2×2 block instead of leaving a half-empty row.
   */
  const metricCards = (
    <div className="grid h-full grid-cols-2 gap-3 sm:gap-4 @4xl:grid-cols-4">
      <Link to="/sales" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={t("dash.sales")}
          value={num(data?.orders ?? 0)}
          subtitle={lang === "ar" ? "مبيعات آخر 30 يوماً" : "Last 30 days"}
          badge={lang === "ar" ? "فواتير" : "Orders"}
          currency=""
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<ShoppingCart className="size-4 sm:size-5" />}
          iconClassName="bg-primary/10 text-primary"
          trend={{
            value: "+4.2%",
            direction: "up",
            isPositive: true,
            label: lang === "ar" ? "نمو" : "growth",
          }}
        />
      </Link>

      <Link to="/customers" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={t("dash.customers")}
          value={num(data?.customers ?? 0)}
          subtitle={lang === "ar" ? "عملاء نشطون مسجلون" : "Registered customers"}
          badge={lang === "ar" ? "عميل" : "Clients"}
          currency=""
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<Users className="size-4 sm:size-5" />}
          iconClassName="bg-cyan-500/10 text-cyan-600 dark:text-cyan-400"
          trend={{
            value: "+2",
            direction: "up",
            isPositive: true,
            label: lang === "ar" ? "جديد" : "new",
          }}
        />
      </Link>

      <Link to="/finance" className="block focus:outline-none h-full">
        <VortexMetricCard
          title={lang === "ar" ? "المصروفات التشغيلية" : "Expenses"}
          value={money(data?.expenses ?? 0)}
          subtitle={lang === "ar" ? "المصروفات المسجلة" : "Logged expenses"}
          currency=""
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<Wallet className="size-4 sm:size-5" />}
          iconClassName="bg-amber-500/10 text-amber-600 dark:text-amber-400"
          trend={{
            value: "-3%",
            direction: "down",
            isPositive: true,
            label: lang === "ar" ? "وفورات" : "savings",
          }}
        />
      </Link>

      <Link
        to="/inventory"
        search={{ productId: undefined }}
        className="block focus:outline-none h-full"
      >
        <VortexMetricCard
          title={lang === "ar" ? "تنبيهات المخزون" : "Stock alerts"}
          value={num(data?.alerts ?? 0)}
          subtitle={
            (data?.alerts ?? 0) > 0
              ? lang === "ar"
                ? "منتجات تحت حد الطلب"
                : "Items below min stock"
              : lang === "ar"
                ? "المخزون بمستوى ممتاز"
                : "Stock level healthy"
          }
          currency=""
          className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
          icon={<AlertTriangle className="size-4 sm:size-5" />}
          iconClassName={
            (data?.alerts ?? 0) > 0
              ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
              : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          }
          trend={{
            value:
              (data?.alerts ?? 0) > 0
                ? `${num(data?.alerts ?? 0)}`
                : lang === "ar"
                  ? "سليم ✓"
                  : "Optimal ✓",
            direction: (data?.alerts ?? 0) > 0 ? "down" : "up",
            isPositive: (data?.alerts ?? 0) === 0,
            label: (data?.alerts ?? 0) > 0 ? (lang === "ar" ? "نواقص" : "items") : undefined,
          }}
          highlight={(data?.alerts ?? 0) > 0}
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
          EXECUTIVE WORKFLOW DECK: (OPERATIONS BRIEFING & DOCK) + (LUXURY MONTH CHRONOS)
          ═══════════════════════════════════════════════════════════════════════ */}
      <div className="@container mb-6 space-y-4">
        {(() => {
          // Date selection helpers
          const selectedDateKey = `${selectedDate.getFullYear()}-${String(selectedDate.getMonth() + 1).padStart(2, "0")}-${String(selectedDate.getDate()).padStart(2, "0")}`;
          const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
          const isSelectedToday = selectedDateKey === todayKey;

          // Calendar calculation for full month
          const calYear = calendarMonth.getFullYear();
          const calMonth = calendarMonth.getMonth();
          const firstDayOfMonth = new Date(calYear, calMonth, 1);
          const lastDayOfMonth = new Date(calYear, calMonth + 1, 0);
          const daysInMonth = lastDayOfMonth.getDate();

          // Week starts on Saturday (0) through Friday (6)
          const startOffset = (firstDayOfMonth.getDay() + 1) % 7;
          const prevMonthLastDate = new Date(calYear, calMonth, 0).getDate();

          const calendarCells = [];
          for (let i = startOffset - 1; i >= 0; i--) {
            const d = prevMonthLastDate - i;
            calendarCells.push({
              day: d,
              date: new Date(calYear, calMonth - 1, d),
              isCurrentMonth: false,
            });
          }
          for (let d = 1; d <= daysInMonth; d++) {
            calendarCells.push({
              day: d,
              date: new Date(calYear, calMonth, d),
              isCurrentMonth: true,
            });
          }
          const targetTotal = calendarCells.length > 35 ? 42 : 35;
          const nextDaysNeeded = targetTotal - calendarCells.length;
          for (let d = 1; d <= nextDaysNeeded; d++) {
            calendarCells.push({
              day: d,
              date: new Date(calYear, calMonth + 1, d),
              isCurrentMonth: false,
            });
          }

          const monthNamesAr = [
            "يناير",
            "فبراير",
            "مارس",
            "أبريل",
            "مايو",
            "يونيو",
            "يوليو",
            "أغسطس",
            "سبتمبر",
            "أكتوبر",
            "نوفمبر",
            "ديسمبر",
          ];
          const monthNamesEn = [
            "January",
            "February",
            "March",
            "April",
            "May",
            "June",
            "July",
            "August",
            "September",
            "October",
            "November",
            "December",
          ];
          const currentMonthName = isAr ? monthNamesAr[calMonth] : monthNamesEn[calMonth];

          const weekHeadersAr = ["سبت", "أحد", "إثن", "ثلا", "أرب", "خمي", "جمع"];
          const weekHeadersEn = ["Sa", "Su", "Mo", "Tu", "We", "Th", "Fr"];
          const weekHeaders = isAr ? weekHeadersAr : weekHeadersEn;

          // Sales rows calculation for selected date
          const allSales = data?.allSalesRows ?? [];
          const selectedDaySalesRows = allSales.filter(
            (r: any) => ((r.created_at || "") as string).slice(0, 10) === selectedDateKey,
          );
          const selectedDayRevenue = isSelectedToday
            ? data?.daily && data.daily.length > 0
              ? (data.daily[data.daily.length - 1]?.revenue ?? 0)
              : selectedDaySalesRows.reduce((a: number, r: any) => a + Number(r.total || 0), 0)
            : selectedDaySalesRows.reduce((a: number, r: any) => a + Number(r.total || 0), 0);
          const selectedDayOrders = isSelectedToday
            ? data?.daily && data.daily.length > 0
              ? (data.daily[data.daily.length - 1]?.orders ?? 0)
              : selectedDaySalesRows.length
            : selectedDaySalesRows.length;

          const selectedFormalDate = formatFormalDate(selectedDate, { isRtl: isAr });

          return (
            <>
              {/* Top Row: Operational Briefing + Vitals in Center + Compact Chronos on the Left */}
              <div className="grid grid-cols-1 items-stretch gap-3 sm:gap-4 @2xl:grid-cols-2 @4xl:grid-cols-12">
                {/* Card 1: Operational Briefing & Quick Launchers Dock (4 cols - Right side in RTL) */}
                <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl border border-border/70 bg-white dark:bg-card p-3 sm:p-3.5 @4xl:col-span-4 shadow-xs flex flex-col justify-between">
                  {/* Operational Briefing Header */}
                  <div className="relative space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="grid size-8 sm:size-9 place-items-center rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400">
                          <Activity className="size-4 sm:size-4.5" />
                        </div>
                        <div>
                          <h3 className="text-sm sm:text-[15px] font-bold text-foreground tracking-tight">
                            {isAr
                              ? "الموجز التنفيذي والجاهزية اليومية"
                              : "Executive Operations Briefing"}
                          </h3>
                          <p className="text-[11px] sm:text-xs text-muted-foreground font-medium">
                            {isAr
                              ? "كفاءة حركة النقد ومسارات الإنجاز الفوري"
                              : "Cash velocity & rapid execution paths"}
                          </p>
                        </div>
                      </div>
                      <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="size-3" />
                        <span>{isAr ? "تشغيلي" : "Optimal"}</span>
                      </span>
                    </div>

                    {/* Operational Pulse Metrics */}
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div className="rounded-xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 p-2 sm:p-2.5">
                        <span className="block text-[10px] sm:text-[11px] font-semibold text-muted-foreground mb-1 truncate">
                          {isAr ? "الوردية والبيع" : "Shift Status"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="size-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                          <span className="text-xs sm:text-[13px] font-bold text-foreground truncate">
                            {isAr ? "نقطة البيع نشطة" : "POS Ready"}
                          </span>
                        </div>
                      </div>

                      <div className="rounded-xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 p-2 sm:p-2.5">
                        <span className="block text-[10px] sm:text-[11px] font-semibold text-muted-foreground mb-1 truncate">
                          {isAr ? "عمليات اليوم المختار" : "Selected Day"}
                        </span>
                        <div className="flex items-center gap-1 font-mono text-xs sm:text-[13px] font-black text-foreground truncate">
                          <ShoppingCart className="size-3 text-amber-500 shrink-0" />
                          <span>
                            {num(selectedDayOrders)} {isAr ? "فاتورة" : "orders"}
                          </span>
                        </div>
                      </div>

                      <div className="rounded-xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 p-2 sm:p-2.5">
                        <span className="block text-[10px] sm:text-[11px] font-semibold text-muted-foreground mb-1 truncate">
                          {isAr ? "جاهزية البيانات" : "Data Sync"}
                        </span>
                        <div className="flex items-center gap-1 text-xs sm:text-[13px] font-bold text-foreground truncate">
                          <Zap className="size-3 text-amber-500 shrink-0" />
                          <span className="text-emerald-600 dark:text-emerald-400 truncate">
                            {isAr ? "محدثة" : "Live"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Fast Launchers Dock */}
                  <div className="relative mt-3 pt-2.5 border-t border-border/50">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] sm:text-xs font-bold text-muted-foreground">
                        {isAr ? "مسارات الإطلاق السريع:" : "Fast Actions:"}
                      </span>
                      <span className="text-[10px] font-medium text-muted-foreground/80">
                        {isAr ? "اختصارات سريعة" : "Shortcuts"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to="/pos"
                        className="inline-flex h-8 sm:h-8.5 items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-amber-600 px-2.5 sm:px-3 text-[11.5px] sm:text-xs font-bold text-white shadow-xs hover:from-amber-600 hover:to-amber-700 transition-all active:scale-95"
                      >
                        <Zap className="size-3 sm:size-3.5" />
                        <span>{lang === "ar" ? "نقطة البيع" : "POS"}</span>
                        <kbd className="hidden sm:inline-block rounded bg-black/20 px-1.5 py-0.5 text-[9px] font-mono">
                          F2
                        </kbd>
                      </Link>

                      <Link
                        to="/sales"
                        className="inline-flex h-8 sm:h-8.5 items-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 sm:px-3 text-[11.5px] sm:text-xs font-semibold text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-all active:scale-95"
                      >
                        <Receipt className="size-3 sm:size-3.5 text-muted-foreground" />
                        <span>{lang === "ar" ? "الفواتير" : "Invoices"}</span>
                      </Link>

                      <Link
                        to="/debts"
                        className="inline-flex h-8 sm:h-8.5 items-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 sm:px-3 text-[11.5px] sm:text-xs font-semibold text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-all active:scale-95"
                      >
                        <Wallet className="size-3 sm:size-3.5 text-amber-500" />
                        <span>{lang === "ar" ? "الديون" : "Debts"}</span>
                      </Link>

                      <Link
                        to={"/products" as any}
                        search={{ barcode: undefined } as any}
                        className="inline-flex h-8 sm:h-8.5 items-center gap-1.5 rounded-lg border border-border/70 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 sm:px-3 text-[11.5px] sm:text-xs font-semibold text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-all active:scale-95"
                      >
                        <Package className="size-3 sm:size-3.5 text-muted-foreground" />
                        <span>{lang === "ar" ? "المنتجات" : "Products"}</span>
                      </Link>
                    </div>
                  </div>
                </div>

                {/* Column 2: Executive Vitals Stack (4 cols - Compact, crisp & perfectly balanced with calendar) */}
                {data && (
                  <div className="relative flex flex-col justify-between gap-1.5 sm:gap-2 rounded-2xl sm:rounded-3xl border border-border/70 bg-white dark:bg-card p-2.5 sm:p-3 @4xl:col-span-4 shadow-xs">
                    {/* Vital Card 1: Selected Day Sales Velocity */}
                    <div className="group relative flex-1 overflow-hidden rounded-xl sm:rounded-2xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 px-2.5 py-1.5 sm:px-3 sm:py-2 shadow-2xs transition-all hover:bg-zinc-100/60 dark:hover:bg-zinc-900 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-1.5 text-xs text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <div className="grid size-5.5 sm:size-6 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
                            <TrendingUp className="size-3" />
                          </div>
                          <span className="truncate text-xs sm:text-[12.5px] font-bold text-foreground">
                            {isSelectedToday
                              ? isAr
                                ? "تدفق مبيعات اليوم"
                                : "Today Sales Inflow"
                              : isAr
                                ? `مبيعات (${selectedDateKey})`
                                : `Inflow (${selectedDateKey})`}
                          </span>
                        </div>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-bold ${
                            isSelectedToday
                              ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                              : "border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${isSelectedToday ? "animate-pulse bg-emerald-500" : "bg-amber-500"}`}
                          />
                          <span>
                            {isSelectedToday
                              ? isAr
                                ? "مباشر"
                                : "Live"
                              : isAr
                                ? "محدد"
                                : "Selected"}
                          </span>
                        </span>
                      </div>

                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <div className="truncate font-mono text-base sm:text-lg font-black tracking-tight text-foreground">
                          {money(selectedDayRevenue)}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-[10px] sm:text-[10.5px] text-muted-foreground">
                          <span className="flex items-center gap-1 font-medium">
                            <ShoppingCart className="size-2.5 text-muted-foreground/70" />
                            <span>
                              {num(selectedDayOrders)} {isAr ? "فواتير" : "inv"}
                            </span>
                          </span>
                          <span className="text-border/70">•</span>
                          <Link
                            to="/sales"
                            className="flex items-center gap-0.5 font-bold text-primary hover:underline"
                          >
                            <span>{isAr ? "سجل المبيعات" : "Log"}</span>
                            <ChevronLeft className="size-2.5 rotate-180 rtl:rotate-0" />
                          </Link>
                        </div>
                      </div>
                    </div>

                    {/* Vital Card 2: Market Liquidity & Receivables Exposure */}
                    <div className="group relative flex-1 overflow-hidden rounded-xl sm:rounded-2xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 px-2.5 py-1.5 sm:px-3 sm:py-2 shadow-2xs transition-all hover:bg-zinc-100/60 dark:hover:bg-zinc-900 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-1.5 text-xs text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <div className="grid size-5.5 sm:size-6 shrink-0 place-items-center rounded-lg border border-amber-500/20 bg-amber-500/10 text-amber-500">
                            <Wallet className="size-3" />
                          </div>
                          <span className="truncate text-xs sm:text-[12.5px] font-bold text-foreground">
                            {isAr ? "مستحقات السوق والذمم" : "Receivables & Market"}
                          </span>
                        </div>
                        <span className="shrink-0 rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-600 dark:text-amber-400">
                          {isAr ? "تراكمي" : "Ledger"}
                        </span>
                      </div>

                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <div className="truncate font-mono text-base sm:text-lg font-black tracking-tight text-foreground">
                          {money(data.receivables ?? 0)}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-[10px] sm:text-[10.5px] text-muted-foreground">
                          <span className="truncate font-medium">
                            {isAr ? "أرصدة عملاء" : "Customer balances"}
                          </span>
                          <span className="text-border/70">•</span>
                          <Link
                            to="/debts"
                            className="flex items-center gap-0.5 font-bold text-amber-600 hover:underline dark:text-amber-400"
                          >
                            <span>{isAr ? "متابعة" : "Collect"}</span>
                            <ChevronLeft className="size-2.5 rotate-180 rtl:rotate-0" />
                          </Link>
                        </div>
                      </div>
                    </div>

                    {/* Vital Card 3: Supply Chain Readiness & Critical Stock */}
                    <div className="group relative flex-1 overflow-hidden rounded-xl sm:rounded-2xl border border-border/60 bg-zinc-50/70 dark:bg-zinc-900/50 px-2.5 py-1.5 sm:px-3 sm:py-2 shadow-2xs transition-all hover:bg-zinc-100/60 dark:hover:bg-zinc-900 flex flex-col justify-between">
                      <div className="flex items-center justify-between gap-1.5 text-xs text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <div className="grid size-5.5 sm:size-6 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
                            <Activity className="size-3" />
                          </div>
                          <span className="truncate text-xs sm:text-[12.5px] font-bold text-foreground">
                            {isAr ? "جاهزية المخزون والإمداد" : "Stock Readiness"}
                          </span>
                        </div>
                        <span className="shrink-0 font-mono text-[9px] font-semibold text-muted-foreground">
                          {isAr ? "آلي" : "Auto"}
                        </span>
                      </div>

                      <div className="mt-1 flex items-center justify-between gap-2">
                        {(data.alerts ?? 0) > 0 ? (
                          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-0.5 text-rose-600 dark:text-rose-400">
                            <AlertTriangle className="size-3 shrink-0" />
                            <span className="truncate text-[10.5px] sm:text-xs font-bold">
                              {data.alerts} {isAr ? "أصناف دون حد الأمان" : "below reorder"}
                            </span>
                          </div>
                        ) : (
                          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="size-3 shrink-0" />
                            <span className="truncate text-[10.5px] sm:text-xs font-bold">
                              {isAr ? "المستودعات في النطاق الآمن" : "Warehouses optimal"}
                            </span>
                          </div>
                        )}

                        <div className="flex shrink-0 items-center gap-1.5 text-[10px] sm:text-[10.5px] text-muted-foreground">
                          <span className="truncate font-medium">
                            {(data.alerts ?? 0) > 0
                              ? isAr
                                ? "أمر شراء"
                                : "Reorder needed"
                              : isAr
                                ? "لا نواقص حرجة"
                                : "No critical gaps"}
                          </span>
                          <span className="text-border/70">•</span>
                          <Link
                            to="/inventory"
                            search={{ productId: undefined }}
                            className="flex items-center gap-0.5 font-bold text-primary hover:underline"
                          >
                            <span>{isAr ? "فحص" : "Inspect"}</span>
                            <ChevronLeft className="size-2.5 rotate-180 rtl:rotate-0" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Card 3: Luxury Executive Chronos & Full Month Calendar (4 cols - Now on the LEFT, compact & crisp white) */}
                <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl border border-border/70 bg-white dark:bg-card p-3 sm:p-3.5 @4xl:col-span-4 shadow-xs flex flex-col justify-between">
                  <div className="space-y-2">
                    {/* Header: Month Navigator + Live Universal Clock */}
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-2">
                      {/* Month Switcher with Circular Buttons */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCalendarMonth(new Date(calYear, calMonth - 1, 1))}
                          className="size-7 sm:size-7.5 rounded-full border border-border/70 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 text-foreground flex items-center justify-center transition-all active:scale-95 shadow-2xs"
                          title={isAr ? "الشهر السابق" : "Previous Month"}
                        >
                          <ChevronRight className="size-3.5 rtl:rotate-0 rotate-180" />
                        </button>

                        <div className="text-center min-w-[85px]">
                          <span className="block text-xs sm:text-sm font-bold text-foreground tracking-tight">
                            {currentMonthName} {calYear}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => setCalendarMonth(new Date(calYear, calMonth + 1, 1))}
                          className="size-7 sm:size-7.5 rounded-full border border-border/70 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 text-foreground flex items-center justify-center transition-all active:scale-95 shadow-2xs"
                          title={isAr ? "الشهر التالي" : "Next Month"}
                        >
                          <ChevronLeft className="size-3.5 rtl:rotate-0 rotate-180" />
                        </button>

                        {!isSelectedToday && (
                          <button
                            type="button"
                            onClick={() => {
                              const t = new Date();
                              setSelectedDate(t);
                              setCalendarMonth(new Date(t.getFullYear(), t.getMonth(), 1));
                            }}
                            className="size-7 sm:size-7.5 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20 flex items-center justify-center transition-all active:scale-95 shadow-2xs"
                            title={isAr ? "العودة لتاريخ اليوم" : "Reset to Today"}
                          >
                            <RotateCcw className="size-3" />
                          </button>
                        )}
                      </div>

                      {/* Clean Universal Digital Clock (English digits) */}
                      <div className="rounded-xl border border-border/70 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 py-1 text-end shadow-2xs">
                        <div
                          className="flex items-center gap-1.5 text-xs sm:text-sm font-black font-mono text-foreground justify-end tracking-wider"
                          dir="ltr"
                        >
                          <Clock className="size-3 text-amber-500 animate-pulse" />
                          <span>
                            {(() => {
                              const h = now.getHours();
                              const m = String(now.getMinutes()).padStart(2, "0");
                              const s = String(now.getSeconds()).padStart(2, "0");
                              const h12 = String(h % 12 || 12).padStart(2, "0");
                              const period = isAr ? (h >= 12 ? "م" : "ص") : h >= 12 ? "PM" : "AM";
                              return `${h12}:${m}:${s} ${period}`;
                            })()}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 text-[9px] sm:text-[10px] text-muted-foreground font-semibold justify-end">
                          <Radio className="size-1.5 text-emerald-500 animate-pulse" />
                          <span>{isAr ? "مزامنة حية" : "Live Sync"}</span>
                        </div>
                      </div>
                    </div>

                    {/* Full Month Calendar Grid (Compact Circular Day Buttons) */}
                    <div className="rounded-xl border border-border/50 bg-zinc-50/50 dark:bg-zinc-900/40 p-2">
                      {/* Weekday Labels Header */}
                      <div className="grid grid-cols-7 gap-1 text-center mb-1">
                        {weekHeaders.map((w, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] sm:text-[10.5px] font-bold text-muted-foreground/80 py-0.5"
                          >
                            {w}
                          </span>
                        ))}
                      </div>

                      {/* Month Day Cells */}
                      <div className="grid grid-cols-7 gap-1 place-items-center">
                        {calendarCells.map((cell, idx) => {
                          const cellDateKey = `${cell.date.getFullYear()}-${String(cell.date.getMonth() + 1).padStart(2, "0")}-${String(cell.date.getDate()).padStart(2, "0")}`;
                          const isSelected = cellDateKey === selectedDateKey;
                          const isTodayCell = cellDateKey === todayKey;

                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                setSelectedDate(cell.date);
                              }}
                              className={`size-6 sm:size-6.5 rounded-full flex items-center justify-center font-mono text-[10px] sm:text-[11px] font-semibold transition-all ${
                                isSelected
                                  ? "bg-gradient-to-tr from-amber-500 to-amber-600 text-white font-black shadow-xs scale-105 ring-2 ring-amber-500/50"
                                  : isTodayCell
                                    ? "border border-amber-500/60 bg-amber-500/10 text-amber-500 font-bold hover:bg-amber-500/20"
                                    : cell.isCurrentMonth
                                      ? "text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:scale-105"
                                      : "text-muted-foreground/35 hover:text-muted-foreground/60 text-[9px]"
                              }`}
                              title={formatFormalDate(cell.date, { isRtl: isAr })}
                            >
                              {cell.day}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Selected Date Status & Daily Filter Feedback */}
                    <div className="flex items-center justify-between text-[10.5px] sm:text-[11.5px] pt-1 text-muted-foreground">
                      <div className="flex items-center gap-1.5 font-medium truncate">
                        <CalendarCheck className="size-3 text-amber-500 shrink-0" />
                        <span className="font-mono font-bold text-foreground truncate">
                          {selectedFormalDate}
                        </span>
                        {!isSelectedToday && (
                          <span className="inline-flex items-center rounded-md bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.2 text-[8px] font-bold text-amber-600 dark:text-amber-400">
                            {isAr ? "مفلتر" : "Filtered"}
                          </span>
                        )}
                      </div>

                      <Link
                        to="/daily-journal"
                        className="text-[10.5px] sm:text-[11.5px] font-bold text-amber-500 hover:text-amber-600 dark:hover:text-amber-400 hover:underline flex items-center gap-0.5 shrink-0"
                      >
                        {isAr ? "دفتر اليومية" : "Journal"}
                        <ChevronLeft className="size-3 rtl:rotate-0 rotate-180" />
                      </Link>
                    </div>
                  </div>
                </div>
                <div className="min-w-0 @4xl:col-span-12">{metricCards}</div>
              </div>
            </>
          );
        })()}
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
              <AreaChart data={data?.daily ?? []}>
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

      {/* أفضل المنتجات • أحدث المبيعات — قوائم مدمجة بارتفاع محدود */}
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <DashListCard
          icon={<Trophy className="size-4" />}
          tone="amber"
          title={t("dash.top_products")}
          subtitle={t("dash.last_30_days")}
          badge={data?.topProducts?.length ? toSystemDigits(data.topProducts.length) : undefined}
          empty={(data?.topProducts.length ?? 0) === 0}
          emptyLabel={t("common.no_data")}
        >
          {(data?.topProducts ?? []).map((tp, i) => {
            const max = data!.topProducts[0].total || 1;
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
          empty={(data?.recent.length ?? 0) === 0}
          emptyLabel={t("dash.no_invoices_hint")}
        >
          {(data?.recent ?? []).map((r: any) => {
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
          badge={data?.lowStock.length ? toSystemDigits(data.lowStock.length) : undefined}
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
          empty={(data?.lowStock.length ?? 0) === 0}
          emptyLabel={`✓ ${isAr ? "المخزون بحالة جيدة" : "All stock is healthy"}`}
          emptyTone="good"
        >
          {(data?.lowStock ?? []).map((p: any) => {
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
          empty={(data?.topDebtors.length ?? 0) === 0}
          emptyLabel={`✓ ${isAr ? "لا توجد ذمم" : "No outstanding balances"}`}
          emptyTone="good"
        >
          {(data?.topDebtors ?? []).map((c: any) => {
            const maxDebt = Number(data?.topDebtors?.[0]?.balance ?? 0) || 1;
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
