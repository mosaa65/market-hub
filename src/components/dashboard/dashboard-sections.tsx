import * as React from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { VortexMetricCard } from "@/components/vortex-ui/finance/vortex-metric-card";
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

const TONE_ICON: Record<StatTone, string> = {
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
  violet: "bg-violet-500/10 text-violet-600 dark:text-violet-400",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  primary: "bg-primary/10 text-primary",
};

function asText(node: React.ReactNode): string | undefined {
  if (node == null || node === false) return undefined;
  if (typeof node === "string" || typeof node === "number") return String(node);
  return undefined;
}

/**
 * بطاقة إجمالي — مطابقة تمامًا لبطاقات اللوحة الرئيسية (VortexMetricCard):
 * نفس الشكل والأيقونة والمسافات. لا تحتوي تفاصيل قابلة للطي داخلها؛ ميزة
 * «إظهار / إخفاء» أصبحت على مستوى قسم الإجماليات كاملًا في اللوحة.
 */
export function DashboardStatCard({
  title,
  value,
  subtitle,
  icon,
  tone = "primary",
  badge,
  to,
  footer,
  highlight = false,
  loading = false,
  trend,
}: DashboardStatCardProps) {
  // العدّادات (badge) أُلغيت من بطاقات الإجماليات؛ المعلومة تُكتب في سطر الوصف أسفل الخط.
  void badge;
  const card = (
    <VortexMetricCard
      title={asText(title) ?? ""}
      value={asText(value) ?? ""}
      subtitle={asText(subtitle) ?? asText(footer)}
      currency=""
      loading={loading}
      className="h-full flex flex-col justify-between p-3 sm:p-4 rounded-xl sm:rounded-2xl"
      icon={icon && <span className="[&>svg]:size-4 sm:[&>svg]:size-5">{icon}</span>}
      iconClassName={TONE_ICON[tone]}
      trend={trend}
      highlight={highlight}
    />
  );
  if (to) {
    return (
      <Link to={to as any} className="block h-full focus:outline-none">
        {card}
      </Link>
    );
  }
  return <div className="h-full">{card}</div>;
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

/**
 * قسم عملياتي — بلا حاوية: عنوان نصي مع أيقونة دائرية ووصف الفترة، ورابط «الكل»
 * نصي في الطرف المقابل، ثم شبكة البطاقات مباشرة (أربع بطاقات في الصف على الواسعة).
 */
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
    <section className="space-y-2.5 sm:space-y-3">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && (
            <span
              className={cn(
                "grid size-8 shrink-0 place-items-center rounded-full border shadow-xs sm:size-9 [&>svg]:size-4",
                STAT_TONES[tone],
              )}
            >
              {icon}
            </span>
          )}
          <div className="flex min-w-0 items-baseline gap-2">
            <h3 className="truncate text-sm font-black tracking-tight text-foreground sm:text-[15px]">
              {title}
            </h3>
            {subtitle && (
              <span className="truncate text-[11px] font-medium text-muted-foreground sm:text-xs">
                {subtitle}
              </span>
            )}
          </div>
        </div>
        {to && (
          <Link
            to={to as any}
            className="group/all inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
          >
            {linkLabel ?? "الكل"}
            <ChevronLeft className="size-3.5 transition-transform group-hover/all:-translate-x-0.5 ltr:rotate-180 ltr:group-hover/all:translate-x-0.5" />
          </Link>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{children}</div>
    </section>
  );
}
