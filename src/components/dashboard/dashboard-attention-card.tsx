/**
 * DashboardAttentionCard — «نبض الفترة»: الحاوية الوسطى في صف اللوحة العلوي.
 *
 * تعرض بذكاء ما يحتاج انتباه المستخدم أولًا بدل أرقام عامة:
 * 1) ميزان النقد للفترة (وارد / صادر / صافي) بشريط نسبة.
 * 2) قائمة تنبيهات مرتّبة حسب الخطورة (نفاد مخزون، آجل، مستحقات موردين…)،
 *    تُعرض أعلى 3 افتراضيًا مع زر «إظهار الكل».
 */
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  CircleDollarSign,
  PackageX,
  Receipt,
  Truck,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { money, num } from "@/lib/format";
import type { DashboardOverview } from "@/components/dashboard/use-dashboard-overview";

type Severity = "critical" | "warning" | "info";

interface AttentionItem {
  key: string;
  severity: Severity;
  icon: React.ReactNode;
  title: string;
  detail: string;
  to: string;
  search?: Record<string, unknown>;
}

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_STYLE: Record<Severity, string> = {
  critical: "border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-400",
  warning: "border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  info: "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400",
};

export interface DashboardAttentionCardProps {
  data: DashboardOverview | undefined;
  loading: boolean;
  isAr: boolean;
  isCurrentDay: boolean;
  periodLabel: string;
  className?: string;
}

export function DashboardAttentionCard({
  data,
  loading,
  isAr,
  isCurrentDay,
  periodLabel,
  className,
}: DashboardAttentionCardProps) {
  const [showAll, setShowAll] = useState(false);

  const cashIn = (data?.sales.paid ?? 0) + (data?.receipts.total ?? 0);
  const cashOut =
    (data?.expenses.paid ?? 0) + (data?.purchases.paid ?? 0) + (data?.payments.total ?? 0);
  const net = cashIn - cashOut;
  const flowTotal = cashIn + cashOut;
  const inPct = flowTotal > 0 ? Math.round((cashIn / flowTotal) * 100) : 50;

  const items: AttentionItem[] = [];
  if (data) {
    const inv = data.inventory;
    if (inv.outOfStockCount > 0) {
      items.push({
        key: "oos",
        severity: "critical",
        icon: <PackageX className="size-3.5" />,
        title: isAr
          ? `${num(inv.outOfStockCount)} صنف نفد من المخزون`
          : `${num(inv.outOfStockCount)} out of stock`,
        detail: isAr ? "مبيعات ضائعة محتملة — أعد الطلب" : "Potential lost sales — reorder",
        to: "/inventory",
        search: { productId: undefined },
      });
    }
    const low = Math.max(0, inv.lowStockCount - inv.outOfStockCount);
    if (low > 0) {
      items.push({
        key: "low",
        severity: "warning",
        icon: <AlertTriangle className="size-3.5" />,
        title: isAr ? `${num(low)} صنف تحت الحد الأدنى` : `${num(low)} below minimum`,
        detail: isAr ? "راجع كميات الطلب" : "Review reorder quantities",
        to: "/inventory",
        search: { productId: undefined },
      });
    }
    if (data.sales.unpaid > 0) {
      items.push({
        key: "credit",
        severity:
          data.sales.total > 0 && data.sales.unpaid / data.sales.total > 0.4
            ? "critical"
            : "warning",
        icon: <CircleDollarSign className="size-3.5" />,
        title: isAr
          ? `آجل غير محصّل ${money(data.sales.unpaid)}`
          : `Uncollected ${money(data.sales.unpaid)}`,
        detail:
          data.sales.total > 0
            ? isAr
              ? `${num(Math.round((data.sales.unpaid / data.sales.total) * 100))}% من مبيعات الفترة`
              : `${num(Math.round((data.sales.unpaid / data.sales.total) * 100))}% of period sales`
            : "",
        to: "/debts",
      });
    }
    if (data.purchases.owed > 0) {
      items.push({
        key: "supplier",
        severity: "warning",
        icon: <Truck className="size-3.5" />,
        title: isAr
          ? `مستحق للموردين ${money(data.purchases.owed)}`
          : `Owed to suppliers ${money(data.purchases.owed)}`,
        detail: isAr
          ? `من ${num(data.purchases.count)} فاتورة شراء`
          : `From ${num(data.purchases.count)} purchases`,
        to: "/purchases",
      });
    }
    if (data.expenses.unpaid > 0) {
      items.push({
        key: "exp",
        severity: "info",
        icon: <Receipt className="size-3.5" />,
        title: isAr
          ? `مصروفات غير مسددة ${money(data.expenses.unpaid)}`
          : `Unpaid expenses ${money(data.expenses.unpaid)}`,
        detail: isAr ? "التزامات قائمة" : "Open obligations",
        to: "/expenses",
      });
    }
    if (isCurrentDay && data.sales.count === 0) {
      items.push({
        key: "nosales",
        severity: "info",
        icon: <Zap className="size-3.5" />,
        title: isAr ? "لا توجد مبيعات اليوم بعد" : "No sales today yet",
        detail: isAr ? "ابدأ من نقطة البيع" : "Start from POS",
        to: "/pos",
      });
    }
    items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  }

  const visible = showAll ? items : items.slice(0, 3);
  const criticalCount = items.filter((i) => i.severity === "critical").length;

  return (
    <div
      className={cn(
        "relative flex flex-col gap-2.5 overflow-hidden rounded-2xl border border-border/70 bg-white p-3 shadow-xs sm:rounded-3xl sm:p-3.5 dark:bg-card",
        className,
      )}
    >
      {/* رأس */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-bold tracking-tight text-foreground sm:text-[15px]">
            {isAr ? "نبض الفترة" : "Period pulse"}
          </h3>
          <p className="truncate text-[11px] font-medium text-muted-foreground">{periodLabel}</p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
            criticalCount > 0
              ? SEVERITY_STYLE.critical
              : items.length > 0
                ? SEVERITY_STYLE.warning
                : "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
          )}
        >
          {items.length > 0 ? (
            <>
              <AlertTriangle className="size-3" />
              {isAr ? `${num(items.length)} يحتاج انتباه` : `${num(items.length)} need attention`}
            </>
          ) : (
            <>
              <CheckCircle2 className="size-3" />
              {isAr ? "سليم" : "Healthy"}
            </>
          )}
        </span>
      </div>

      {/* ميزان النقد */}
      <div className="rounded-2xl border border-border/60 bg-gradient-to-b from-zinc-50/80 to-white p-2.5 dark:from-zinc-900/60 dark:to-card">
        <div className="flex items-end justify-between gap-2">
          <div className="min-w-0 flex-1">
            <span className="block text-[10.5px] font-semibold text-muted-foreground">
              {isAr ? "صافي حركة النقد" : "Net cash flow"}
            </span>
            {loading ? (
              <span className="mt-1 block h-6 w-24 animate-pulse rounded-md bg-surface-3/70" />
            ) : (
              <AutoFitText
                className={cn(
                  "font-mono text-lg font-black tracking-tight sm:text-xl",
                  net >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400",
                )}
              >
                {`${net >= 0 ? "+" : "−"}${money(Math.abs(net))}`}
              </AutoFitText>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-0.5 text-[10.5px] font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <ArrowDownLeft className="size-3" />
              {money(cashIn)}
            </span>
            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
              <ArrowUpRight className="size-3" />
              {money(cashOut)}
            </span>
          </div>
        </div>
        <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-zinc-200/70 dark:bg-zinc-800">
          <span
            className="h-full bg-gradient-to-l from-emerald-400 to-emerald-600 transition-all duration-500"
            style={{ width: `${flowTotal > 0 ? inPct : 0}%` }}
          />
          <span
            className="h-full bg-gradient-to-l from-rose-400 to-rose-600 transition-all duration-500"
            style={{ width: `${flowTotal > 0 ? 100 - inPct : 0}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between text-[9.5px] font-medium text-muted-foreground">
          <span>{isAr ? "وارد: مبيعات نقدية + سندات قبض" : "In: cash sales + receipts"}</span>
          <span>
            {isAr ? "صادر: مصروفات + مشتريات + سندات صرف" : "Out: expenses + purchases + payouts"}
          </span>
        </div>
      </div>

      {/* قائمة الانتباه */}
      <div className="flex flex-1 flex-col gap-1.5">
        {loading && !data ? (
          Array.from({ length: 3 }).map((_, i) => (
            <span key={i} className="block h-10 animate-pulse rounded-xl bg-surface-3/60" />
          ))
        ) : items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-emerald-500/30 bg-emerald-500/5 p-3 text-[11.5px] font-bold text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-4" />
            {isAr ? "لا توجد تنبيهات — كل المؤشرات سليمة" : "No alerts — all indicators healthy"}
          </div>
        ) : (
          visible.map((it) => (
            <Link
              key={it.key}
              to={it.to as any}
              search={it.search as any}
              className="group flex items-center gap-2 rounded-xl border border-border/60 bg-zinc-50/70 px-2 py-1.5 transition-all hover:border-primary/30 hover:bg-white dark:bg-zinc-900/50 dark:hover:bg-zinc-900"
            >
              <span
                className={cn(
                  "grid size-7 shrink-0 place-items-center rounded-lg border",
                  SEVERITY_STYLE[it.severity],
                )}
              >
                {it.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[11.5px] font-bold text-foreground">
                  {it.title}
                </span>
                {it.detail && (
                  <span className="block truncate text-[10px] font-medium text-muted-foreground">
                    {it.detail}
                  </span>
                )}
              </span>
              <ChevronLeft className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5 rotate-180 rtl:rotate-0" />
            </Link>
          ))
        )}
        {items.length > 3 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="mt-auto inline-flex h-7 items-center justify-center gap-1 rounded-lg text-[10.5px] font-bold text-primary transition hover:bg-primary/5"
          >
            <ChevronDown className={cn("size-3 transition-transform", showAll && "rotate-180")} />
            {showAll
              ? isAr
                ? "إخفاء"
                : "Show less"
              : isAr
                ? `إظهار الكل (${num(items.length)})`
                : `Show all (${num(items.length)})`}
          </button>
        )}
      </div>
    </div>
  );
}
