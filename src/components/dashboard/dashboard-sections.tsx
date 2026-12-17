import * as React from "react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronDown, ChevronUp, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export type StatTone = "amber" | "emerald" | "rose" | "violet" | "sky" | "primary";

export const STAT_TONES: Record<StatTone, string> = {
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
  primary: "bg-primary/10 text-primary border-primary/20",
};

export interface StatDetail {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "good" | "bad" | "muted";
}

export interface DashboardStatCardProps {
  title: React.ReactNode;
  value: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: StatTone;
  badge?: React.ReactNode;
  /** رابط الانتقال للأقسام ذات الصفحة (اختياري). */
  to?: string;
  /** تفاصيل إضافية تظهر عند الضغط على «إظهار». */
  details?: StatDetail[];
  /** سطر إضافي صغير يظهر دائمًا أسفل القيمة (مثل الاتجاه). */
  footer?: React.ReactNode;
  highlight?: boolean;
  loading?: boolean;
  /** تلميح لإظهار الاتجاه الحقيقي (مقابل الفترة السابقة). */
  trend?: {
    value: string;
    direction: "up" | "down" | "neutral";
    isPositive?: boolean;
    label?: string;
  };
}

/**
 * بطاقة إحصائية بنفس لغة تصميم اللوحة (VortexMetricCard) مع تفاصيل قابلة للطي
 * مثل ميزة «ملاحظة وخصم اختياري» في سلة نقطة البيع: مختصرة افتراضيًا،
 * وعند «إظهار» تظهر كل الأرقام داخل البطاقة نفسها.
 */
export function DashboardStatCard({
  title,
  value,
  subtitle,
  icon,
  tone = "primary",
  badge,
  to,
  details,
  footer,
  highlight = false,
  loading = false,
  trend,
}: DashboardStatCardProps) {
  const [open, setOpen] = useState(false);
  const hasDetails = Boolean(details && details.length > 0);

  const header = (
    <div className="flex items-start justify-between gap-2">
      <div className="flex min-w-0 items-start gap-2">
        {icon && (
          <span
            className={cn(
              "grid size-8 shrink-0 place-items-center rounded-xl border shadow-xs",
              STAT_TONES[tone],
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h4 className="truncate text-[11px] font-semibold text-muted-foreground sm:text-xs">
              {title}
            </h4>
            {badge != null && (
              <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
                {badge}
              </span>
            )}
          </div>
          {loading ? (
            <span className="mt-1 block h-6 w-20 animate-pulse rounded-md bg-surface-3/70" />
          ) : (
            <div className="mt-0.5 truncate font-mono text-base font-black tracking-tight text-foreground sm:text-xl">
              {value}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const body = (
    <div className="flex flex-1 flex-col">
      {header}
      {subtitle && (
        <div className="mt-1.5 truncate text-[10px] font-medium text-muted-foreground sm:text-[11px]">
          {subtitle}
        </div>
      )}

      {(trend || footer) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/40 pt-1.5 text-[10px] sm:text-[11px]">
          {trend ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-0.5 font-bold",
                trend.direction === "up" || trend.isPositive === true
                  ? "text-emerald-600 dark:text-emerald-400"
                  : trend.direction === "down" || trend.isPositive === false
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-muted-foreground",
              )}
            >
              {trend.direction === "up" ? (
                <TrendingUp className="size-3" />
              ) : trend.direction === "down" ? (
                <TrendingDown className="size-3" />
              ) : (
                <Minus className="size-3" />
              )}
              <span>{trend.value}</span>
              {trend.label && (
                <span className="font-normal text-muted-foreground">({trend.label})</span>
              )}
            </span>
          ) : (
            <span />
          )}
          {footer && <span className="truncate text-[10px] text-muted-foreground">{footer}</span>}
        </div>
      )}

      {hasDetails && (
        <div className="mt-2">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOpen((v) => !v);
            }}
            aria-expanded={open}
            className="flex w-full items-center justify-between rounded-lg px-1 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          >
            <span>{open ? "إخفاء التفاصيل" : "تفاصيل أكثر"}</span>
            {open ? (
              <span className="inline-flex items-center gap-0.5 text-primary">
                إخفاء <ChevronUp className="size-3" />
              </span>
            ) : (
              <span className="inline-flex items-center gap-0.5 text-primary">
                إظهار <ChevronDown className="size-3" />
              </span>
            )}
          </button>
          {open && (
            <div className="mt-1 animate-in fade-in space-y-1 rounded-xl border border-border/50 bg-zinc-50/70 p-2 text-[10px] dark:bg-zinc-900/50">
              {details!.map((d, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{d.label}</span>
                  <span
                    className={cn(
                      "font-mono font-bold tabular-nums",
                      d.tone === "good"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : d.tone === "bad"
                          ? "text-rose-600 dark:text-rose-400"
                          : d.tone === "muted"
                            ? "text-muted-foreground"
                            : "text-foreground",
                    )}
                  >
                    {d.value}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const shellClass = cn(
    "group relative flex flex-col overflow-hidden rounded-2xl border bg-card p-3 shadow-sm transition-all duration-200 sm:rounded-3xl sm:p-3.5",
    highlight
      ? "border-primary/40 bg-gradient-to-br from-primary/5 via-card to-card shadow-primary/5"
      : "border-border/70 hover:border-border hover:shadow-md",
  );

  if (to) {
    return (
      <Link to={to as any} className={cn(shellClass, "block focus:outline-none")}>
        {body}
      </Link>
    );
  }
  return <div className={shellClass}>{body}</div>;
}

export interface DashboardSectionProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: StatTone;
  to?: string;
  linkLabel?: string;
  children: React.ReactNode;
}

/** قسم عملياتي: ترويسة + شبكة بطاقات (أربع بطاقات في الصف على الشاشات الواسعة). */
export function DashboardSection({
  title,
  subtitle,
  icon,
  tone = "primary",
  to,
  linkLabel,
  children,
}: DashboardSectionProps) {
  return (
    <section className="rounded-2xl border border-border/70 bg-white/60 p-2.5 shadow-xs sm:rounded-3xl sm:p-3.5 dark:bg-card/60">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {icon && (
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-xl border shadow-xs",
                STAT_TONES[tone],
              )}
            >
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-foreground">{title}</h3>
            {subtitle && (
              <p className="truncate text-[11px] font-medium text-muted-foreground">{subtitle}</p>
            )}
          </div>
        </div>
        {to && (
          <Link
            to={to as any}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1 text-[11px] font-bold text-primary transition hover:bg-primary/10"
          >
            {linkLabel ?? "الكل"}
            <ChevronLeft className="size-3.5 ltr:rotate-180" />
          </Link>
        )}
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  );
}
