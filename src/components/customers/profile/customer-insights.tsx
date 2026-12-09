/**
 * لوحة مؤشرات ملف العميل — شريط أرقام واحد مضغوط + نشاط آخر 12 شهراً +
 * الفواتير المفتوحة. كل شيء يُحسب من حركات الدفتر الموحدة نفسها التي يعرضها
 * السجل، فلا يظهر رقم هنا يختلف عن مجموع السجل.
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BarChart3,
  Hourglass,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { CustomerMovement } from "@/lib/statements/adapters/customer-movements";
import { monthKey, monthLabel } from "./profile-months";

export interface CustomerProfileStats {
  invoicesCount: number;
  receiptsCount: number;
  totalInvoiced: number;
  totalPaid: number;
  totalRemaining: number;
  avgInvoice: number;
  lastActivity: string | null;
  balance: number;
}

/* ─────────────── شريط المؤشرات ─────────────── */

export function CustomerKpiStrip({
  stats,
  isAr,
  openCount,
}: {
  stats: CustomerProfileStats;
  isAr: boolean;
  openCount: number;
}) {
  const { balance } = stats;
  const balanceTone =
    balance > 0
      ? "text-amber-600 dark:text-amber-300"
      : balance < 0
        ? "text-emerald-600 dark:text-emerald-300"
        : "text-foreground";
  const balanceLabel =
    balance > 0
      ? isAr
        ? "مستحق على العميل"
        : "Due from customer"
      : balance < 0
        ? isAr
          ? "رصيد دائن للعميل"
          : "Customer credit"
        : isAr
          ? "الحساب خالص"
          : "Settled";
  const collectionRate =
    stats.totalInvoiced > 0 ? Math.min(100, (stats.totalPaid / stats.totalInvoiced) * 100) : 0;

  return (
    <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm sm:grid-cols-3 xl:grid-cols-5">
      {/* الرصيد — الخانة الأبرز */}
      <div
        className={cn(
          "col-span-2 border-b border-border/60 p-3.5 sm:col-span-3 xl:col-span-1 xl:border-b-0 xl:border-e",
          balance > 0
            ? "bg-gradient-to-br from-amber-500/12 to-transparent"
            : balance < 0
              ? "bg-gradient-to-br from-emerald-500/12 to-transparent"
              : "",
        )}
      >
        <p className="text-[10px] font-bold text-muted-foreground">{balanceLabel}</p>
        <p className={cn("mt-0.5 font-mono text-xl font-black tabular-nums", balanceTone)}>
          <Ltr>{money(Math.abs(balance))}</Ltr>
        </p>
        <p className="text-[10px] text-muted-foreground">
          {balance > 0
            ? isAr
              ? `${toSystemDigits(openCount)} فاتورة مفتوحة`
              : `${openCount} open invoices`
            : balance < 0
              ? isAr
                ? "يُخصم تلقائياً من البيع الآجل"
                : "Applied on credit sales"
              : isAr
                ? "لا مستحقات"
                : "No dues"}
        </p>
      </div>
      <Kpi
        label={isAr ? "إجمالي المبيعات" : "Total sales"}
        value={money(stats.totalInvoiced)}
        hint={
          isAr ? `${toSystemDigits(stats.invoicesCount)} فاتورة` : `${stats.invoicesCount} invoices`
        }
      />
      <Kpi
        label={isAr ? "المحصّل" : "Collected"}
        value={money(stats.totalPaid)}
        tone="emerald"
        hint={
          stats.totalInvoiced > 0
            ? isAr
              ? `نسبة التحصيل ${toSystemDigits(Math.round(collectionRate))}٪`
              : `${Math.round(collectionRate)}% collected`
            : isAr
              ? "لا فواتير بعد"
              : "No invoices yet"
        }
        meter={stats.totalInvoiced > 0 ? collectionRate : undefined}
      />
      <Kpi
        label={isAr ? "متبقٍ على الفواتير" : "Open dues"}
        value={money(stats.totalRemaining)}
        tone={stats.totalRemaining > 0 ? "amber" : "default"}
        hint={
          isAr
            ? `${toSystemDigits(stats.receiptsCount)} سند قبض`
            : `${stats.receiptsCount} receipts`
        }
      />
      <Kpi
        label={isAr ? "متوسط الفاتورة" : "Avg. invoice"}
        value={money(stats.avgInvoice)}
        hint={
          stats.lastActivity
            ? `${isAr ? "آخر حركة" : "Last"} ${formatFormalDate(stats.lastActivity, { isRtl: isAr })}`
            : isAr
              ? "لا حركات بعد"
              : "No activity"
        }
        className="col-span-2 sm:col-span-1"
      />
    </div>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone = "default",
  meter,
  className,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "emerald" | "amber";
  meter?: number;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "min-w-0 border-b border-e border-border/60 p-3.5 last:border-e-0 xl:border-b-0",
        className,
      )}
    >
      <p className="truncate text-[10px] font-bold text-muted-foreground">{label}</p>
      <p
        className={cn(
          "mt-0.5 truncate font-mono text-[15px] font-black tabular-nums",
          tone === "emerald"
            ? "text-emerald-600 dark:text-emerald-300"
            : tone === "amber"
              ? "text-amber-600 dark:text-amber-300"
              : "text-foreground",
        )}
      >
        <Ltr>{value}</Ltr>
      </p>
      {meter !== undefined && (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${meter}%` }} />
        </div>
      )}
      {hint && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/* ─────────────── نشاط آخر 12 شهراً ─────────────── */

export function CustomerActivityChart({
  movements,
  isAr,
}: {
  movements: CustomerMovement[];
  isAr: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);

  const months = useMemo(() => {
    const now = new Date();
    const list: Array<{ key: string; sales: number; collected: number; count: number }> = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      list.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        sales: 0,
        collected: 0,
        count: 0,
      });
    }
    const index = new Map(list.map((row, i) => [row.key, i]));
    for (const m of movements) {
      const i = index.get(monthKey(m.occurredAt));
      if (i === undefined) continue;
      if (m.kind === "invoice") {
        list[i].sales += m.amount;
        list[i].count += 1;
        // ما دُفع عند إصدار الفاتورة يدخل التحصيل في شهرها.
        list[i].collected += m.credit;
      } else if (m.kind === "receipt") {
        list[i].collected += m.credit;
      }
    }
    return list;
  }, [movements]);

  const max = Math.max(1, ...months.map((m) => Math.max(m.sales, m.collected)));
  const active = hover ?? months.length - 1;
  const focus = months[active];
  const prev = months[active - 1];
  const change = prev && prev.sales > 0 ? ((focus.sales - prev.sales) / prev.sales) * 100 : null;
  const hasAny = months.some((m) => m.sales > 0 || m.collected > 0);

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <BarChart3 className="size-3.5 text-primary" />
            {isAr ? "النشاط آخر 12 شهراً" : "Last 12 months"}
          </h3>
          <p className="mt-1 text-[10px] text-muted-foreground">
            {monthLabel(focus.key, isAr, true)} ·{" "}
            {isAr ? `${toSystemDigits(focus.count)} فاتورة` : `${focus.count} invoices`}
          </p>
        </div>
        <div className="text-end">
          <p className="font-mono text-sm font-black tabular-nums text-foreground">
            <Ltr>{money(focus.sales)}</Ltr>
          </p>
          <p className="flex items-center justify-end gap-1 text-[10px]">
            <span className="text-emerald-600 dark:text-emerald-300">
              {isAr ? "حُصّل" : "In"} <Ltr>{money(focus.collected)}</Ltr>
            </span>
            {change !== null && Number.isFinite(change) && (
              <span
                className={cn(
                  "inline-flex items-center font-bold",
                  change >= 0
                    ? "text-emerald-600 dark:text-emerald-300"
                    : "text-rose-600 dark:text-rose-300",
                )}
              >
                {change >= 0 ? (
                  <TrendingUp className="size-3" />
                ) : (
                  <TrendingDown className="size-3" />
                )}
                {toSystemDigits(Math.abs(Math.round(change)))}٪
              </span>
            )}
          </p>
        </div>
      </div>

      {hasAny ? (
        <div
          className="mt-3 flex h-24 flex-1 items-end gap-1 sm:gap-1.5"
          dir="ltr"
          onMouseLeave={() => setHover(null)}
        >
          {months.map((m, i) => (
            <button
              key={m.key}
              type="button"
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onClick={() => setHover(i)}
              className="group relative flex h-full flex-1 flex-col items-center justify-end gap-1 outline-none"
              aria-label={`${monthLabel(m.key, isAr, true)}: ${money(m.sales)}`}
            >
              <div className="flex h-full w-full items-end justify-center gap-[2px]">
                <span
                  className={cn(
                    "w-1/2 max-w-[10px] rounded-t-sm transition-all",
                    i === active ? "bg-primary" : "bg-primary/30 group-hover:bg-primary/60",
                  )}
                  style={{ height: `${Math.max(m.sales > 0 ? 4 : 0, (m.sales / max) * 100)}%` }}
                />
                <span
                  className={cn(
                    "w-1/2 max-w-[10px] rounded-t-sm transition-all",
                    i === active
                      ? "bg-emerald-500"
                      : "bg-emerald-500/30 group-hover:bg-emerald-500/60",
                  )}
                  style={{
                    height: `${Math.max(m.collected > 0 ? 4 : 0, (m.collected / max) * 100)}%`,
                  }}
                />
              </div>
              <span
                className={cn(
                  "text-[9px] leading-none",
                  i === active ? "font-bold text-foreground" : "text-muted-foreground",
                )}
              >
                {isAr ? toSystemDigits(String(Number(m.key.slice(5)))) : monthLabel(m.key, false)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-3 grid flex-1 place-items-center rounded-xl border border-dashed border-border/70 py-6 text-[11px] text-muted-foreground">
          {isAr ? "لا نشاط خلال آخر 12 شهراً" : "No activity in the last 12 months"}
        </div>
      )}

      <div className="mt-2 flex items-center gap-3 text-[10px] text-muted-foreground">
        <Legend className="bg-primary">{isAr ? "مبيعات" : "Sales"}</Legend>
        <Legend className="bg-emerald-500">{isAr ? "تحصيل" : "Collected"}</Legend>
      </div>
    </div>
  );
}

function Legend({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("size-2 rounded-sm", className)} />
      {children}
    </span>
  );
}

/* ─────────────── الفواتير المفتوحة ─────────────── */

export function CustomerOpenInvoices({
  movements,
  isAr,
  onOpenInvoice,
  onCollect,
}: {
  movements: CustomerMovement[];
  isAr: boolean;
  onOpenInvoice: (invoiceId: string) => void;
  onCollect?: () => void;
}) {
  const open = useMemo(
    () =>
      movements
        .filter((m) => m.kind === "invoice" && m.invoice && m.invoice.remaining > 0.009)
        .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : 1)),
    [movements],
  );
  const total = open.reduce((sum, m) => sum + (m.invoice?.remaining ?? 0), 0);
  const now = Date.now();

  return (
    <div className="flex h-full flex-col rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <Hourglass className="size-3.5 text-amber-500" />
            {isAr ? "الفواتير المفتوحة" : "Open invoices"}
            {open.length > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300">
                {toSystemDigits(open.length)}
              </span>
            )}
          </h3>
          <p className="mt-1 text-[10px] text-muted-foreground">
            {isAr ? "الأقدم أولاً — للمتابعة والتحصيل" : "Oldest first"}
          </p>
        </div>
        {open.length > 0 && (
          <p className="font-mono text-sm font-black tabular-nums text-amber-600 dark:text-amber-300">
            <Ltr>{money(total)}</Ltr>
          </p>
        )}
      </div>

      {open.length === 0 ? (
        <div className="mt-3 grid flex-1 place-items-center rounded-xl border border-dashed border-emerald-500/30 bg-emerald-500/5 py-6 text-center text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
          {isAr ? "كل الفواتير مسددة ✓" : "All invoices are settled ✓"}
        </div>
      ) : (
        <>
          <ul className="mt-2.5 max-h-[148px] flex-1 space-y-1 overflow-y-auto pe-0.5">
            {open.map((m) => {
              const days = Math.max(
                0,
                Math.floor((now - new Date(m.occurredAt).getTime()) / 86_400_000),
              );
              const old = days > 30;
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    onClick={() => m.invoice && onOpenInvoice(m.invoice.id)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-[11px] transition hover:bg-muted/60"
                  >
                    <span className="font-mono font-bold text-foreground">
                      #{m.reference ?? "—"}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-0.5 rounded px-1 text-[10px]",
                        old
                          ? "bg-rose-500/10 text-rose-600 dark:text-rose-300"
                          : "text-muted-foreground",
                      )}
                    >
                      {old && <AlertTriangle className="size-2.5" />}
                      {isAr ? `منذ ${toSystemDigits(days)} يوم` : `${days}d`}
                    </span>
                    <span className="ms-auto font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      <Ltr>{money(m.invoice?.remaining ?? 0)}</Ltr>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {onCollect && (
            <button
              type="button"
              onClick={onCollect}
              className="mt-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 text-[11px] font-bold text-primary transition hover:bg-primary/15"
            >
              <Wallet className="size-3.5" />
              {isAr ? "تحصيل المستحقات" : "Collect dues"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
