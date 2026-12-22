/**
 * لوحة مؤشرات ملف المورد — توأم لوحة العميل: شريط أرقام واحد مضغوط + نشاط
 * آخر 12 شهراً (مشتريات مقابل مدفوعات) + الفواتير المفتوحة للمتابعة والسداد.
 */
import { useMemo } from "react";
import { AlertTriangle, Banknote, BarChart3, Hourglass, ShoppingCart, Wallet } from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import type { SupplierMovement } from "@/lib/statements/adapters/supplier-movements";
import { monthKey } from "@/components/customers/profile/profile-months";
import { ProfileStatCard } from "@/components/contacts/profile/profile-stat-card";
import {
  ProfileActivityChart,
  type ChartMonth,
} from "@/components/contacts/profile/profile-activity-chart";
import { invoicePaidAtIssue } from "./supplier-profile-utils";

export interface SupplierProfileStats {
  invoicesCount: number;
  paymentsCount: number;
  returnsCount: number;
  totalInvoiced: number;
  totalPaid: number;
  totalRemaining: number;
  totalReturns: number;
  avgInvoice: number;
  lastActivity: string | null;
  balance: number;
}

/* ─────────────── بطاقات الإجماليات ─────────────── */

export function SupplierKpiStrip({
  stats,
  isAr,
  openCount,
}: {
  stats: SupplierProfileStats;
  isAr: boolean;
  openCount: number;
}) {
  const { balance } = stats;
  const payable = balance > 0.009;
  const advance = balance < -0.009;
  const paidRate =
    stats.totalInvoiced > 0 ? Math.min(100, (stats.totalPaid / stats.totalInvoiced) * 100) : 0;
  const n = (v: number) => toSystemDigits(v);

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
      <ProfileStatCard
        icon={<Wallet />}
        title={
          payable
            ? isAr
              ? "مستحق للمورد"
              : "Owed to supplier"
            : advance
              ? isAr
                ? "دفعة مقدمة لدى المورد"
                : "Advance with supplier"
              : isAr
                ? "الرصيد الحالي"
                : "Current balance"
        }
        value={money(Math.abs(balance))}
        tone={payable ? "amber" : advance ? "sky" : "default"}
        highlight
        hintDot={payable ? "bg-amber-500" : advance ? "bg-sky-500" : "bg-muted-foreground"}
        hint={
          payable
            ? isAr
              ? "مطلوب سداده للمورد"
              : "To pay"
            : advance
              ? isAr
                ? "تُخصم من المشتريات الآجلة القادمة"
                : "Offsets upcoming credit purchases"
              : isAr
                ? "لا توجد مستحقات"
                : "Nothing owed"
        }
        rows={[
          {
            label: isAr ? "آخر حركة" : "Last activity",
            value: stats.lastActivity ? (
              <Ltr>{formatFormalDate(stats.lastActivity, { isRtl: isAr })}</Ltr>
            ) : (
              "—"
            ),
          },
        ]}
      />
      <ProfileStatCard
        icon={<ShoppingCart />}
        title={isAr ? "إجمالي المشتريات" : "Total purchases"}
        value={money(stats.totalInvoiced)}
        tone="default"
        iconTone="primary"
        rows={[
          { label: isAr ? "عدد الفواتير" : "Invoices", value: n(stats.invoicesCount) },
          {
            label: isAr ? "متوسط الفاتورة" : "Avg. invoice",
            value: <Ltr>{money(stats.avgInvoice)}</Ltr>,
          },
        ]}
      />
      <ProfileStatCard
        icon={<Banknote />}
        title={isAr ? "المدفوع للمورد" : "Paid"}
        value={money(stats.totalPaid)}
        tone="emerald"
        meter={stats.totalInvoiced > 0 ? paidRate : undefined}
        rows={[
          {
            label: isAr ? "نسبة السداد" : "Paid rate",
            value: stats.totalInvoiced > 0 ? `${n(Math.round(paidRate))}٪` : "—",
            tone: "emerald",
          },
          { label: isAr ? "سندات الصرف" : "Vouchers", value: n(stats.paymentsCount) },
        ]}
      />
      <ProfileStatCard
        icon={<Hourglass />}
        title={isAr ? "متبقٍ على الفواتير" : "Open dues"}
        value={money(stats.totalRemaining)}
        tone={stats.totalRemaining > 0.009 ? "amber" : "default"}
        iconTone="amber"
        rows={[
          {
            label: isAr ? "غير مسددة" : "Unpaid",
            value: n(openCount),
            tone: openCount > 0 ? "amber" : "default",
          },
          {
            label: isAr
              ? `المرتجعات (${n(stats.returnsCount)})`
              : `Returns (${stats.returnsCount})`,
            value: <Ltr>{money(stats.totalReturns)}</Ltr>,
            tone: stats.totalReturns > 0 ? "sky" : "default",
          },
        ]}
      />
    </div>
  );
}

/* ─────────────── نشاط آخر 12 شهراً ─────────────── */

export function SupplierActivityChart({
  movements,
  isAr,
}: {
  movements: SupplierMovement[];
  isAr: boolean;
}) {
  const months = useMemo<ChartMonth[]>(() => {
    const now = new Date();
    const list: ChartMonth[] = [];
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      list.push({
        key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
        primary: 0,
        secondary: 0,
        count: 0,
      });
    }
    const index = new Map(list.map((row, i) => [row.key, i]));
    for (const m of movements) {
      const i = index.get(monthKey(m.occurredAt));
      if (i === undefined) continue;
      if (m.kind === "invoice") {
        list[i].primary += m.amount;
        list[i].count += 1;
        list[i].secondary += invoicePaidAtIssue(m);
      } else if (m.kind === "payment") {
        list[i].secondary += m.amount;
      } else if (m.kind === "refund") {
        list[i].secondary -= m.amount;
      }
    }
    return list;
  }, [movements]);

  return (
    <ProfileActivityChart
      months={months}
      isAr={isAr}
      icon={<BarChart3 />}
      title={isAr ? "التوريد آخر 12 شهراً" : "Purchases · last 12 months"}
      primaryLabel={isAr ? "مشتريات" : "Purchases"}
      secondaryLabel={isAr ? "مدفوعات" : "Paid"}
      countUnit={isAr ? "فاتورة" : "invoices"}
      emptyText={isAr ? "لا توريد خلال آخر 12 شهراً" : "No activity in the last 12 months"}
    />
  );
}

/* ─────────────── الفواتير غير المسددة ─────────────── */

export function SupplierOpenInvoices({
  movements,
  isAr,
  onOpenInvoice,
  onPay,
}: {
  movements: SupplierMovement[];
  isAr: boolean;
  onOpenInvoice: (invoiceId: string) => void;
  onPay?: () => void;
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
    <div className="flex h-full flex-col rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-xs font-bold text-foreground">
            <span className="grid size-7 place-items-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Hourglass className="size-3.5" />
            </span>
            {isAr ? "فواتير غير مسددة" : "Unpaid invoices"}
            {open.length > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300">
                {toSystemDigits(open.length)}
              </span>
            )}
          </h3>
          <p className="mt-1 text-[10px] text-muted-foreground">
            {isAr ? "الأقدم أولاً — لجدولة السداد" : "Oldest first"}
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
          {isAr ? "لا مستحقات مفتوحة للمورد ✓" : "Nothing outstanding ✓"}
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
                      {m.reference ?? "—"}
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
          {onPay && (
            <button
              type="button"
              onClick={onPay}
              className="mt-2 inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 text-[11px] font-bold text-primary transition hover:bg-primary/15"
            >
              <Banknote className="size-3.5" />
              {isAr ? "سداد المستحقات" : "Pay dues"}
            </button>
          )}
        </>
      )}
    </div>
  );
}
