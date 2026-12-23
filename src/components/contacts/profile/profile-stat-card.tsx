/**
 * بطاقة إجمالي لملف العميل/المورد — بنفس لغة بطاقات نافذة التفاصيل
 * («التواصل» و«الحساب والائتمان»): عنوان بأيقونة، رقم بارز، ثم صفوف
 * «تسمية ← قيمة» مفصولة بخطوط رفيعة. أنيقة ومقروءة وتحمل معلومة أكثر من
 * خانة رقم مجردة.
 */
import { AutoFitText } from "@/components/ui/auto-fit-text";
import { AnimatedNumericText } from "@/components/ui/animated-numeric-text";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatTone = "default" | "primary" | "emerald" | "amber" | "sky" | "rose";

const VALUE_TONE: Record<StatTone, string> = {
  default: "text-foreground",
  primary: "text-primary",
  emerald: "text-emerald-600 dark:text-emerald-400",
  amber: "text-amber-600 dark:text-amber-400",
  sky: "text-sky-600 dark:text-sky-400",
  rose: "text-rose-600 dark:text-rose-400",
};

const ICON_TONE: Record<StatTone, string> = {
  default: "bg-muted text-muted-foreground",
  primary: "bg-primary/10 text-primary",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  sky: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
};

const SURFACE_TONE: Partial<Record<StatTone, string>> = {
  emerald: "border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.07] via-card to-card",
  amber: "border-amber-500/25 bg-gradient-to-br from-amber-500/[0.08] via-card to-card",
  sky: "border-sky-500/25 bg-gradient-to-br from-sky-500/[0.07] via-card to-card",
  rose: "border-rose-500/25 bg-gradient-to-br from-rose-500/[0.07] via-card to-card",
};

export interface StatRow {
  label: string;
  value: ReactNode;
  tone?: StatTone;
}

export function ProfileStatCard({
  icon,
  title,
  value,
  tone = "default",
  iconTone,
  highlight = false,
  hint,
  hintDot,
  meter,
  meterTone = "emerald",
  rows = [],
  className,
}: {
  icon: ReactNode;
  title: string;
  value: ReactNode;
  tone?: StatTone;
  /** لون مربع الأيقونة؛ افتراضياً لون الرقم. */
  iconTone?: StatTone;
  /** بطاقة الرصيد: خلفية ملوّنة خفيفة بلون حالتها. */
  highlight?: boolean;
  hint?: string;
  hintDot?: string;
  /** شريط تقدم صغير (0–100) تحت الرقم، مثل نسبة التحصيل. */
  meter?: number;
  meterTone?: "emerald" | "primary" | "amber";
  rows?: StatRow[];
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border border-border/70 bg-card p-3.5 shadow-sm sm:p-4",
        highlight && SURFACE_TONE[tone],
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-lg [&_svg]:size-3.5",
            ICON_TONE[iconTone ?? (tone === "default" ? "primary" : tone)],
          )}
        >
          {icon}
        </span>
        <span className="truncate text-xs font-bold text-foreground">{title}</span>
      </div>

      <AutoFitText
        className={cn(
          "mt-2.5 font-mono text-lg font-black tabular-nums sm:text-xl",
          VALUE_TONE[tone],
        )}
      >
        {typeof value === "string" || typeof value === "number" ? (
          <AnimatedNumericText>{value}</AnimatedNumericText>
        ) : (
          value
        )}
      </AutoFitText>

      {meter !== undefined && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-700",
              meterTone === "primary"
                ? "bg-primary"
                : meterTone === "amber"
                  ? "bg-amber-500"
                  : "bg-emerald-500",
            )}
            style={{ width: `${Math.max(0, Math.min(100, meter))}%` }}
          />
        </div>
      )}

      {hint && (
        <span className="mt-1 flex items-center gap-1.5 truncate text-[10px] font-medium text-muted-foreground">
          {hintDot && <span className={cn("size-1.5 shrink-0 rounded-full", hintDot)} />}
          {hint}
        </span>
      )}

      {rows.length > 0 && (
        <div className="mt-auto pt-2.5">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-2 border-t border-border/40 py-1.5 text-[11px] text-muted-foreground last:pb-0"
            >
              <span className="truncate">{row.label}</span>
              <span
                className={cn(
                  "shrink-0 font-mono font-semibold tabular-nums",
                  VALUE_TONE[row.tone ?? "default"],
                )}
              >
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
