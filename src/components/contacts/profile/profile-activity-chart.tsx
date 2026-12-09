/**
 * رسم النشاط الشهري لملف العميل/المورد (آخر 12 شهراً).
 *
 * سلسلتان متجاورتان لكل شهر (مبيعات/تحصيل أو مشتريات/مدفوعات) على شبكة
 * خطوط إرشادية خفيفة وخط متوسط متقطع. المرور أو اللمس على شهر يرفع فقاعة
 * فوق عموده ويحدّث شريط التركيز أعلى البطاقة، وفي الأسفل ملخص السنة:
 * المجموعان وأفضل شهر. كله بعناصر HTML خفيفة بلا مكتبة رسوم.
 */
import { useMemo, useState, type ReactNode } from "react";
import { Crown, TrendingDown, TrendingUp } from "lucide-react";
import { Ltr } from "@/components/ltr-value";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { monthLabel } from "@/components/customers/profile/profile-months";

export interface ChartMonth {
  key: string;
  /** السلسلة الأساسية: المبيعات أو المشتريات. */
  primary: number;
  /** السلسلة الثانوية: التحصيل أو المدفوعات. */
  secondary: number;
  count: number;
}

export function ProfileActivityChart({
  months,
  isAr,
  icon,
  title,
  primaryLabel,
  secondaryLabel,
  countUnit,
  emptyText,
}: {
  months: ChartMonth[];
  isAr: boolean;
  icon: ReactNode;
  title: string;
  primaryLabel: string;
  secondaryLabel: string;
  /** وحدة العدد في شريط التركيز: «فاتورة». */
  countUnit: string;
  emptyText: string;
}) {
  const [hover, setHover] = useState<number | null>(null);

  const summary = useMemo(() => {
    const totalPrimary = months.reduce((s, m) => s + m.primary, 0);
    const totalSecondary = months.reduce((s, m) => s + m.secondary, 0);
    const activeMonths = months.filter((m) => m.primary > 0).length;
    const avg = activeMonths > 0 ? totalPrimary / activeMonths : 0;
    const best = months.reduce<ChartMonth | null>(
      (b, m) => (m.primary > 0 && (!b || m.primary > b.primary) ? m : b),
      null,
    );
    return { totalPrimary, totalSecondary, avg, best };
  }, [months]);

  const rawMax = Math.max(1, ...months.map((m) => Math.max(m.primary, m.secondary)));
  // سقف «مستدير» قليلاً كي لا يلامس أعلى عمود حافة البطاقة.
  const max = rawMax * 1.12;
  const active = hover ?? months.length - 1;
  const focus = months[active];
  const prev = months[active - 1];
  const change =
    prev && prev.primary > 0 ? ((focus.primary - prev.primary) / prev.primary) * 100 : null;
  const hasAny = months.some((m) => m.primary > 0 || m.secondary > 0);
  const avgPct = summary.avg > 0 ? (summary.avg / max) * 100 : 0;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm">
      {/* الرأس */}
      <div className="flex items-start justify-between gap-3 p-3.5 pb-0 sm:p-4 sm:pb-0">
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-3.5">
            {icon}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-xs font-bold text-foreground">{title}</h3>
            <p className="text-[10px] text-muted-foreground">
              {monthLabel(focus.key, isAr, true)} · {toSystemDigits(focus.count)} {countUnit}
            </p>
          </div>
        </div>
        <div className="shrink-0 text-end">
          <p className="font-mono text-base font-black tabular-nums text-foreground">
            <Ltr>{money(focus.primary)}</Ltr>
          </p>
          <p className="flex items-center justify-end gap-1.5 text-[10px]">
            <span className="text-emerald-600 dark:text-emerald-400">
              {secondaryLabel} <Ltr>{money(focus.secondary)}</Ltr>
            </span>
            {change !== null && Number.isFinite(change) && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-bold",
                  change >= 0
                    ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "bg-rose-500/10 text-rose-600 dark:text-rose-400",
                )}
              >
                {change >= 0 ? (
                  <TrendingUp className="size-2.5" />
                ) : (
                  <TrendingDown className="size-2.5" />
                )}
                {toSystemDigits(Math.abs(Math.round(change)))}٪
              </span>
            )}
          </p>
        </div>
      </div>

      {/* منطقة الرسم */}
      {hasAny ? (
        <div className="relative mx-3.5 mt-3 flex-1 sm:mx-4" dir="ltr">
          <div className="relative h-32">
            {/* خطوط إرشادية */}
            {[0, 33, 66].map((p) => (
              <div
                key={p}
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/50"
                style={{ bottom: `${p}%` }}
              />
            ))}
            {/* خط المتوسط */}
            {avgPct > 0 && (
              <div
                className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-primary/45"
                style={{ bottom: `${avgPct}%` }}
              >
                <span className="absolute -top-2 right-0 rounded bg-card px-1 text-[8px] font-bold text-primary/80">
                  {isAr ? "المتوسط" : "avg"}
                </span>
              </div>
            )}

            <div
              className="absolute inset-0 flex items-end gap-1 sm:gap-1.5"
              onMouseLeave={() => setHover(null)}
            >
              {months.map((m, i) => {
                const isActive = i === active;
                const pH = Math.max(m.primary > 0 ? 3 : 0, (m.primary / max) * 100);
                const sH = Math.max(m.secondary > 0 ? 3 : 0, (m.secondary / max) * 100);
                return (
                  <button
                    key={m.key}
                    type="button"
                    onMouseEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onClick={() => setHover(i)}
                    className={cn(
                      "group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-md outline-none transition-colors",
                      isActive ? "bg-primary/[0.06]" : "hover:bg-muted/40",
                    )}
                    aria-label={`${monthLabel(m.key, isAr, true)}: ${money(m.primary)}`}
                  >
                    {isActive && m.primary > 0 && (
                      <span
                        className="pointer-events-none absolute z-20 -translate-y-full whitespace-nowrap rounded-md bg-foreground px-1.5 py-0.5 font-mono text-[9px] font-bold text-background shadow-md"
                        style={{ bottom: `calc(${Math.max(pH, sH)}% + 4px)` }}
                      >
                        {money(m.primary)}
                      </span>
                    )}
                    <span
                      className={cn(
                        "w-[42%] max-w-[11px] rounded-t-[4px] bg-gradient-to-t transition-all duration-500",
                        isActive
                          ? "from-primary/80 to-primary"
                          : "from-primary/25 to-primary/45 group-hover:from-primary/45 group-hover:to-primary/70",
                      )}
                      style={{ height: `${pH}%` }}
                    />
                    <span
                      className={cn(
                        "w-[42%] max-w-[11px] rounded-t-[4px] bg-gradient-to-t transition-all duration-500",
                        isActive
                          ? "from-emerald-500/80 to-emerald-400"
                          : "from-emerald-500/20 to-emerald-500/40 group-hover:from-emerald-500/40 group-hover:to-emerald-500/65",
                      )}
                      style={{ height: `${sH}%` }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
          {/* أسماء الأشهر */}
          <div className="mt-1.5 flex gap-1 sm:gap-1.5">
            {months.map((m, i) => (
              <span
                key={m.key}
                className={cn(
                  "flex-1 text-center text-[9px] leading-none",
                  i === active ? "font-black text-foreground" : "text-muted-foreground",
                )}
              >
                {isAr ? toSystemDigits(String(Number(m.key.slice(5)))) : monthLabel(m.key, false)}
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div className="mx-3.5 mt-3 grid flex-1 place-items-center rounded-xl border border-dashed border-border/70 py-8 text-[11px] text-muted-foreground sm:mx-4">
          {emptyText}
        </div>
      )}

      {/* ملخص السنة */}
      <div className="mt-3 grid grid-cols-3 border-t border-border/60 bg-muted/20 text-center">
        <SummaryCell
          dot="bg-primary"
          label={primaryLabel}
          value={<Ltr>{money(summary.totalPrimary)}</Ltr>}
        />
        <SummaryCell
          dot="bg-emerald-500"
          label={secondaryLabel}
          value={<Ltr>{money(summary.totalSecondary)}</Ltr>}
          className="border-x border-border/60"
        />
        <SummaryCell
          icon={<Crown className="size-2.5 text-amber-500" />}
          label={isAr ? "أفضل شهر" : "Best month"}
          value={summary.best ? monthLabel(summary.best.key, isAr) : "—"}
        />
      </div>
    </div>
  );
}

function SummaryCell({
  dot,
  icon,
  label,
  value,
  className,
}: {
  dot?: string;
  icon?: ReactNode;
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 px-2 py-2", className)}>
      <span className="flex items-center justify-center gap-1 text-[9px] font-medium text-muted-foreground">
        {dot && <span className={cn("size-1.5 rounded-full", dot)} />}
        {icon}
        {label}
      </span>
      <span className="block truncate font-mono text-[11px] font-bold tabular-nums text-foreground">
        {value}
      </span>
    </div>
  );
}
