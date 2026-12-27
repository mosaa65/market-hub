/**
 * مكونات شاشة التحليلات: بطاقة الرسم، التلميح، الحلقة، القوائم المرتبة،
 * خريطة الذروة، تدفق الربح، مؤشر الدائرة وشريط الملاحظات.
 * كل الحركات تحترم `prefers-reduced-motion`.
 */
import * as React from "react";
import { useEffect, useState } from "react";
import { AlertTriangle, Info, Lightbulb, TrendingDown, TrendingUp } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AnimatedNumericText } from "@/components/ui/animated-numeric-text";

/** نص رقمي بحركة العدّاد الموحدة (نفس بطاقات الكشوفات). */
export function AnimatedText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      <AnimatedNumericText>{text}</AnimatedNumericText>
    </span>
  );
}
import {
  CHART_ANIMATION,
  colorAt,
  compactNumber,
  countText,
  percentText,
} from "@/components/analytics/analytics-format";
import { formatHour, type Insight, type ShareRow } from "@/lib/analytics/analytics-engine";

/* ------------------------------------------------------------------ */
/* هيكل البطاقة                                                          */
/* ------------------------------------------------------------------ */

export function Rise({
  index = 0,
  className,
  children,
}: {
  index?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("analytics-rise", className)} style={{ animationDelay: `${index * 70}ms` }}>
      {children}
    </div>
  );
}

export function ChartCard({
  icon,
  tone = "primary",
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
  index = 0,
}: {
  icon?: React.ReactNode;
  tone?: "primary" | "emerald" | "rose" | "amber" | "sky" | "violet";
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  index?: number;
}) {
  const toneClass = {
    primary: "bg-primary/10 text-primary ring-primary/20",
    emerald: "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20 dark:text-emerald-400",
    rose: "bg-rose-500/10 text-rose-600 ring-rose-500/20 dark:text-rose-400",
    amber: "bg-amber-500/10 text-amber-600 ring-amber-500/20 dark:text-amber-400",
    sky: "bg-sky-500/10 text-sky-600 ring-sky-500/20 dark:text-sky-400",
    violet: "bg-violet-500/10 text-violet-600 ring-violet-500/20 dark:text-violet-400",
  }[tone];
  return (
    <section
      className={cn(
        "analytics-rise flex min-w-0 flex-col rounded-3xl border border-border/70 bg-card shadow-sm transition-shadow duration-300 hover:shadow-md",
        className,
      )}
      style={{ animationDelay: `${index * 70}ms` }}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon ? (
            <span
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-2xl ring-1 [&_svg]:size-4",
                toneClass,
              )}
            >
              {icon}
            </span>
          ) : null}
          <div className="min-w-0">
            <h3 className="truncate text-[13.5px] font-bold text-foreground">{title}</h3>
            {subtitle ? (
              <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </header>
      <div className={cn("min-w-0 flex-1 p-4 sm:p-5", bodyClassName)}>{children}</div>
    </section>
  );
}

export function EmptyChart({ isAr, label }: { isAr: boolean; label?: string }) {
  return (
    <div className="grid h-full min-h-40 place-items-center rounded-2xl border border-dashed border-border/70 bg-muted/20 p-6 text-center">
      <div className="space-y-1.5">
        <div className="mx-auto grid size-10 place-items-center rounded-2xl bg-muted/60 text-muted-foreground">
          <Info className="size-4" />
        </div>
        <p className="text-xs font-semibold text-muted-foreground">
          {label ?? (isAr ? "لا توجد بيانات في هذه الفترة" : "No data in this period")}
        </p>
      </div>
    </div>
  );
}

/** مفتاح تبديل صغير داخل رأس البطاقة. */
export function MiniToggle<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string }[];
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-full border border-border/60 bg-muted/40 p-0.5">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={item.value === value}
          onClick={() => onChange(item.value)}
          className={cn(
            "h-7 rounded-full px-2.5 text-[11px] font-bold transition-all duration-200",
            item.value === value
              ? "bg-card text-foreground shadow-sm ring-1 ring-border/60"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* تلميح الرسوم                                                          */
/* ------------------------------------------------------------------ */

export interface TooltipRow {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string | number;
  payload?: Record<string, unknown>;
}

export function ChartTooltip({
  active,
  payload,
  label,
  format = (v: number) => money(v),
  formatters,
}: {
  active?: boolean;
  payload?: TooltipRow[];
  label?: React.ReactNode;
  format?: (v: number) => string;
  formatters?: Record<string, (v: number) => string>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-44 rounded-2xl border border-border/70 bg-popover/95 px-3.5 py-2.5 text-popover-foreground shadow-xl backdrop-blur-md">
      {label != null && label !== "" ? (
        <div className="mb-1.5 border-b border-border/60 pb-1.5 text-[11px] font-bold text-muted-foreground">
          {label}
        </div>
      ) : null}
      <div className="space-y-1">
        {payload.map((row, i) => {
          const key = String(row.dataKey ?? row.name ?? i);
          const fmt = formatters?.[key] ?? format;
          return (
            <div key={key} className="flex items-center justify-between gap-4 text-xs">
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full" style={{ background: row.color }} />
                {row.name}
              </span>
              <span className="font-mono font-bold tabular-nums text-foreground">
                {fmt(Number(row.value ?? 0))}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* شريط ينمو                                                            */
/* ------------------------------------------------------------------ */

function useMounted(delay = 40) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setMounted(true), delay);
    return () => window.clearTimeout(id);
  }, [delay]);
  return mounted;
}

export function GrowBar({
  pct,
  color,
  index = 0,
  className,
}: {
  pct: number;
  color?: string;
  index?: number;
  className?: string;
}) {
  const mounted = useMounted();
  const width = Math.max(0, Math.min(100, pct));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted/70", className)}>
      <div
        className="h-full rounded-full transition-[width] duration-[900ms] ease-out motion-reduce:transition-none"
        style={{
          width: mounted ? `${width}%` : "0%",
          background: color ?? "linear-gradient(90deg, var(--chart-1), var(--chart-4))",
          transitionDelay: `${index * 55}ms`,
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* الحلقة (Donut) مع وسيلة إيضاح                                         */
/* ------------------------------------------------------------------ */

export function DonutBreakdown({
  rows,
  isAr,
  centerLabel,
  format = (v: number) => money(v),
  limit = 6,
  height = 190,
}: {
  rows: ShareRow[];
  isAr: boolean;
  centerLabel: string;
  format?: (v: number) => string;
  limit?: number;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <EmptyChart isAr={isAr} />;
  const head = rows.slice(0, limit);
  const rest = rows.slice(limit);
  const data = rest.length
    ? [
        ...head,
        {
          key: "__other",
          name: isAr ? "أخرى" : "Other",
          value: rest.reduce((a, r) => a + r.value, 0),
          share: rest.reduce((a, r) => a + r.share, 0),
        },
      ]
    : head;
  const total = data.reduce((a, r) => a + r.value, 0);
  const focus = hover != null ? data[hover] : null;
  return (
    <div className="@container">
      <div className="grid items-center gap-4 @lg:grid-cols-[minmax(0,180px)_1fr]">
        <div className="relative mx-auto w-full max-w-[190px]" style={{ height }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius="68%"
                outerRadius="96%"
                paddingAngle={2.5}
                cornerRadius={6}
                stroke="none"
                onMouseEnter={(_, i) => setHover(i)}
                onMouseLeave={() => setHover(null)}
                {...CHART_ANIMATION}
              >
                {data.map((row, i) => (
                  <Cell
                    key={row.key}
                    fill={colorAt(i)}
                    opacity={hover == null || hover === i ? 1 : 0.35}
                    style={{ transition: "opacity 200ms" }}
                  />
                ))}
              </Pie>
              <Tooltip content={<ChartTooltip format={format} />} />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div className="max-w-[70%]">
              <div className="truncate text-[10px] font-semibold text-muted-foreground">
                {focus ? focus.name : centerLabel}
              </div>
              <div className="font-mono text-sm font-black tabular-nums text-foreground">
                {focus ? percentText(focus.share) : compactNumber(total)}
              </div>
            </div>
          </div>
        </div>
        <ul className="min-w-0 space-y-2">
          {data.map((row, i) => (
            <li
              key={row.key}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              className={cn(
                "rounded-xl px-2 py-1.5 transition-colors",
                hover === i ? "bg-muted/60" : "hover:bg-muted/40",
              )}
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: colorAt(i) }}
                  />
                  <span className="truncate font-semibold text-foreground">{row.name}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-mono text-[11px] font-bold tabular-nums text-foreground">
                    {format(row.value)}
                  </span>
                  <span className="w-11 text-end font-mono text-[10px] text-muted-foreground tabular-nums">
                    {percentText(row.share)}
                  </span>
                </span>
              </div>
              <GrowBar pct={row.share} color={colorAt(i)} index={i} className="mt-1.5 h-1" />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* قائمة مرتبة                                                          */
/* ------------------------------------------------------------------ */

export function RankedList({
  rows,
  isAr,
  format = (v: number) => money(v),
  meta,
  limit = 8,
  scaleMax,
}: {
  rows: { key: string; name: string; value: number; share?: number }[];
  isAr: boolean;
  format?: (v: number) => string;
  meta?: (row: { key: string; name: string; value: number }, index: number) => React.ReactNode;
  limit?: number;
  /** سقف ثابت لطول الشريط (مثل 100 للنسب المئوية) بدل أكبر قيمة في القائمة. */
  scaleMax?: number;
}) {
  if (!rows.length) return <EmptyChart isAr={isAr} />;
  const list = rows.slice(0, limit);
  const max = scaleMax ?? Math.max(...list.map((r) => Math.abs(r.value)), 1);
  return (
    <ol className="space-y-2.5">
      {list.map((row, i) => (
        <li key={row.key} className="group">
          <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
            <span className="flex min-w-0 items-center gap-2">
              <RankBadge rank={i + 1} />
              <span className="truncate font-semibold text-foreground">{row.name}</span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {meta ? (
                <span className="text-[10.5px] text-muted-foreground">{meta(row, i)}</span>
              ) : null}
              <span className="font-mono font-bold tabular-nums text-foreground">
                {format(row.value)}
              </span>
            </span>
          </div>
          <GrowBar pct={(Math.abs(row.value) / max) * 100} color={colorAt(i)} index={i} />
        </li>
      ))}
    </ol>
  );
}

export function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-lg text-[10px] font-black tabular-nums",
        rank === 1
          ? "bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 shadow-sm"
          : rank === 2
            ? "bg-gradient-to-br from-slate-200 to-slate-400 text-slate-900"
            : rank === 3
              ? "bg-gradient-to-br from-orange-300 to-orange-500 text-orange-950"
              : "bg-muted text-muted-foreground",
      )}
    >
      {toSystemDigits(rank)}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* خريطة الذروة (أيام × ساعات)                                           */
/* ------------------------------------------------------------------ */

export function PeakHeatmap({
  cells,
  orders,
  max,
  isAr,
}: {
  cells: number[][];
  orders: number[][];
  max: number;
  isAr: boolean;
}) {
  const mounted = useMounted(60);
  const [focus, setFocus] = useState<{ d: number; h: number } | null>(null);
  if (max <= 0) return <EmptyChart isAr={isAr} />;
  const days = isAr
    ? ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  // أعمدة الساعات من 6 صباحًا إلى 5 فجرًا لتبدأ بيوم العمل لا منتصف الليل.
  const hours = Array.from({ length: 24 }, (_, i) => (i + 6) % 24);
  const f = focus ? { rev: cells[focus.d][focus.h], ord: orders[focus.d][focus.h] } : null;
  return (
    <div className="space-y-3">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 rounded-2xl bg-muted/40 px-3 py-2 text-xs">
        {focus && f ? (
          <>
            <span className="font-bold text-foreground">
              {days[focus.d]} · {formatHour(focus.h, isAr)}
            </span>
            <span className="flex items-center gap-3">
              <span className="font-mono font-bold tabular-nums">{money(f.rev)}</span>
              <span className="text-muted-foreground">
                {countText(f.ord)} {isAr ? "فاتورة" : "orders"}
              </span>
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">
            {isAr
              ? "مرّر على أي خانة لمعرفة مبيعات تلك الساعة"
              : "Hover any cell to see that hour's sales"}
          </span>
        )}
      </div>
      <div className="overflow-x-auto custom-scrollbar pb-1" dir="ltr">
        <div className="min-w-[560px]">
          {days.map((day, d) => (
            <div key={day} className="mb-1 flex items-center gap-1">
              <span
                className="w-14 shrink-0 truncate text-end text-[10px] font-semibold text-muted-foreground"
                dir="auto"
              >
                {day}
              </span>
              {hours.map((h, col) => {
                const v = cells[d][h];
                const intensity = v > 0 ? 0.14 + (v / max) * 0.86 : 0;
                return (
                  <button
                    key={h}
                    type="button"
                    aria-label={`${day} ${formatHour(h, isAr)}`}
                    onMouseEnter={() => setFocus({ d, h })}
                    onFocus={() => setFocus({ d, h })}
                    onMouseLeave={() => setFocus(null)}
                    className={cn(
                      "h-6 flex-1 rounded-[5px] transition-[opacity,transform] duration-500 ease-out hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                      v === 0 && "bg-muted/50",
                      focus?.d === d && focus?.h === h && "ring-2 ring-foreground/60",
                    )}
                    style={{
                      background:
                        v > 0
                          ? `color-mix(in oklch, var(--chart-1) ${Math.round(intensity * 100)}%, transparent)`
                          : undefined,
                      opacity: mounted ? 1 : 0,
                      transitionDelay: `${col * 14 + d * 20}ms`,
                    }}
                  />
                );
              })}
            </div>
          ))}
          <div className="mt-1 flex items-center gap-1">
            <span className="w-14 shrink-0" />
            {hours.map((h) => (
              <span
                key={h}
                className="flex-1 text-center text-[9px] text-muted-foreground tabular-nums"
              >
                {h % 3 === 0 ? toSystemDigits(h) : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2 text-[10px] text-muted-foreground">
        <span>{isAr ? "أقل" : "Less"}</span>
        {[0.15, 0.35, 0.6, 0.85, 1].map((v) => (
          <span
            key={v}
            className="size-3 rounded-[4px]"
            style={{ background: `color-mix(in oklch, var(--chart-1) ${v * 100}%, transparent)` }}
          />
        ))}
        <span>{isAr ? "أكثر" : "More"}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* تدفق الربح (من المبيعات إلى صافي الربح)                                */
/* ------------------------------------------------------------------ */

export function ProfitFlow({
  steps,
}: {
  steps: { key: string; label: string; value: number; kind: "base" | "minus" | "result" }[];
}) {
  const max = Math.max(...steps.map((s) => Math.abs(s.value)), 1);
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => {
        const negative = s.value < 0;
        const color =
          s.kind === "minus"
            ? "var(--color-rose-500, oklch(0.64 0.21 17))"
            : s.kind === "result"
              ? negative
                ? "oklch(0.64 0.21 17)"
                : "oklch(0.7 0.17 155)"
              : "var(--chart-1)";
        return (
          <li key={s.key} className={cn(s.kind === "result" && "rounded-2xl bg-muted/40 p-2.5")}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
              <span
                className={cn(
                  "flex items-center gap-1.5",
                  s.kind === "result" ? "font-bold text-foreground" : "text-muted-foreground",
                )}
              >
                {s.kind === "minus" ? (
                  <span className="grid size-4 place-items-center rounded-full bg-rose-500/15 text-[11px] font-black text-rose-500">
                    −
                  </span>
                ) : (
                  <span className="grid size-4 place-items-center rounded-full bg-primary/15 text-[10px] font-black text-primary">
                    =
                  </span>
                )}
                {s.label}
              </span>
              <AnimatedText
                text={money(s.kind === "minus" ? -Math.abs(s.value) : s.value)}
                className={cn(
                  "font-mono font-bold tabular-nums",
                  s.kind === "minus"
                    ? "text-rose-600 dark:text-rose-400"
                    : s.kind === "result"
                      ? negative
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-emerald-600 dark:text-emerald-400"
                      : "text-foreground",
                )}
              />
            </div>
            <GrowBar
              pct={(Math.abs(s.value) / max) * 100}
              color={color}
              index={i}
              className={s.kind === "result" ? "h-2" : undefined}
            />
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ */
/* مؤشر دائري                                                           */
/* ------------------------------------------------------------------ */

export function RingGauge({
  value,
  label,
  sublabel,
  color = "var(--chart-2)",
  size = 132,
}: {
  value: number;
  label: string;
  sublabel?: string;
  color?: string;
  size?: number;
}) {
  const mounted = useMounted(80);
  const stroke = 11;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="var(--muted)"
            strokeWidth={stroke}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={mounted ? c * (1 - v / 100) : c}
            className="transition-[stroke-dashoffset] duration-[1200ms] ease-out motion-reduce:transition-none"
          />
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">
          <div>
            <AnimatedText
              text={percentText(value)}
              className="font-mono text-xl font-black tabular-nums text-foreground"
            />
            {sublabel ? <div className="text-[10px] text-muted-foreground">{sublabel}</div> : null}
          </div>
        </div>
      </div>
      <span className="text-xs font-semibold text-muted-foreground">{label}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* إحصائية صغيرة                                                        */
/* ------------------------------------------------------------------ */

export function StatTile({
  label,
  value,
  hint,
  tone = "default",
  icon,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "good" | "bad" | "warn";
  icon?: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-border/60 bg-muted/25 p-3">
      {icon ? (
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-4",
            tone === "good" && "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
            tone === "bad" && "bg-rose-500/12 text-rose-600 dark:text-rose-400",
            tone === "warn" && "bg-amber-500/12 text-amber-600 dark:text-amber-400",
            tone === "default" && "bg-primary/10 text-primary",
          )}
        >
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="truncate text-[11px] font-semibold text-muted-foreground">{label}</div>
        <AnimatedText
          text={value}
          className="block truncate font-mono text-[15px] font-black tabular-nums text-foreground"
        />
        {hint ? <div className="truncate text-[10px] text-muted-foreground">{hint}</div> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* شريط الملاحظات الذكية                                                 */
/* ------------------------------------------------------------------ */

export function InsightStrip({ insights, isAr }: { insights: Insight[]; isAr: boolean }) {
  if (!insights.length) return null;
  return (
    <div className="analytics-rise rounded-3xl border border-border/70 bg-gradient-to-br from-primary/[0.06] via-card to-card p-3 shadow-sm sm:p-4">
      <div className="mb-2.5 flex items-center gap-2 px-1 text-xs font-bold text-foreground">
        <span className="grid size-7 place-items-center rounded-xl bg-primary/12 text-primary">
          <Lightbulb className="size-3.5" />
        </span>
        {isAr ? "ما الذي تقوله أرقامك" : "What your numbers say"}
      </div>
      <div className="flex snap-x gap-2.5 overflow-x-auto pb-1 no-scrollbar">
        {insights.map((item, i) => {
          const Icon =
            item.tone === "up"
              ? TrendingUp
              : item.tone === "down"
                ? TrendingDown
                : item.tone === "warn"
                  ? AlertTriangle
                  : Info;
          return (
            <div
              key={item.id}
              className="analytics-pop flex min-w-[220px] max-w-[280px] shrink-0 snap-start items-start gap-2.5 rounded-2xl border border-border/60 bg-card/80 p-3"
              style={{ animationDelay: `${150 + i * 80}ms` }}
            >
              <span
                className={cn(
                  "grid size-8 shrink-0 place-items-center rounded-xl [&_svg]:size-4",
                  item.tone === "up" && "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
                  item.tone === "down" && "bg-rose-500/12 text-rose-600 dark:text-rose-400",
                  item.tone === "warn" && "bg-amber-500/12 text-amber-600 dark:text-amber-400",
                  item.tone === "info" && "bg-sky-500/12 text-sky-600 dark:text-sky-400",
                )}
              >
                <Icon />
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-bold leading-5 text-foreground">
                  {toSystemDigits(item.title)}
                </div>
                <div className="text-[11px] leading-4 text-muted-foreground">
                  {toSystemDigits(item.detail)}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
