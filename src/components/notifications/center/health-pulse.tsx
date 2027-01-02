/**
 * «نبض المنشأة»: مؤشر صحة تشغيلية دائري مع توزيع الخطورة وحالة كل مصدر بيانات،
 * وبجانبه بلاطات مؤشرات سريعة قابلة للنقر تنقل للقناة المعنية.
 */
import { memo, type ReactNode } from "react";
import { Activity, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { num } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { healthLevel, type HealthLevel } from "@/lib/notifications/notification-model";
import type { FeedSourceKey, FeedSourceState } from "@/lib/notifications/use-notification-feed";
import { TONE, type Tone } from "./notification-meta";

const LEVEL: Record<
  HealthLevel,
  { tone: Tone; ar: string; en: string; hintAr: string; hintEn: string; stroke: string }
> = {
  excellent: {
    tone: "emerald",
    ar: "ممتاز",
    en: "Excellent",
    hintAr: "كل شيء تحت السيطرة",
    hintEn: "Everything is under control",
    stroke: "stroke-emerald-500",
  },
  good: {
    tone: "sky",
    ar: "جيد",
    en: "Good",
    hintAr: "ملاحظات بسيطة للمتابعة",
    hintEn: "A few items to follow up",
    stroke: "stroke-sky-500",
  },
  attention: {
    tone: "amber",
    ar: "يحتاج انتباه",
    en: "Needs attention",
    hintAr: "عدة تنبيهات تنتظر إجراء",
    hintEn: "Several alerts await action",
    stroke: "stroke-amber-500",
  },
  critical: {
    tone: "rose",
    ar: "حرج",
    en: "Critical",
    hintAr: "ابدأ بالتنبيهات الحرجة الآن",
    hintEn: "Start with critical alerts now",
    stroke: "stroke-rose-500",
  },
};

const SOURCE_LABEL: Record<FeedSourceKey, [string, string]> = {
  stock: ["المخزون", "Stock"],
  parties: ["الذمم", "Debts"],
  batches: ["الصلاحية", "Expiry"],
  cash: ["الصناديق", "Cash"],
  audit: ["التدقيق", "Audit"],
};

export interface HealthPulseProps {
  isAr: boolean;
  score: number;
  danger: number;
  warn: number;
  info: number;
  sources: Record<FeedSourceKey, FeedSourceState>;
  loading: boolean;
}

export const HealthPulse = memo(function HealthPulse({
  isAr,
  score,
  danger,
  warn,
  info,
  sources,
  loading,
}: HealthPulseProps) {
  const level = LEVEL[healthLevel(score)];
  const total = Math.max(1, danger + warn + info);
  const r = 44;
  const c = 2 * Math.PI * r;
  const shown = loading ? 0 : score;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <div
        className={cn(
          "pointer-events-none absolute -top-16 -end-16 size-48 rounded-full blur-3xl",
          TONE[level.tone].soft,
          "opacity-80",
        )}
      />
      <div className="relative flex items-center gap-4">
        <div className="relative size-[104px] shrink-0">
          <svg viewBox="0 0 104 104" className="size-full -rotate-90">
            <circle cx="52" cy="52" r={r} className="fill-none stroke-muted" strokeWidth="9" />
            <circle
              cx="52"
              cy="52"
              r={r}
              className={cn(
                "fill-none transition-[stroke-dashoffset] duration-700 ease-out",
                level.stroke,
              )}
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={c * (1 - shown / 100)}
            />
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            {loading ? (
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            ) : (
              <div>
                <div className="text-2xl font-black tabular-nums leading-none text-foreground">
                  {toSystemDigits(String(score))}
                </div>
                <div className="mt-1 text-[10px] font-medium text-muted-foreground">
                  / {toSystemDigits("100")}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <Activity className="size-3.5" />
            {isAr ? "نبض المنشأة" : "Business pulse"}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-lg font-bold text-foreground">{isAr ? level.ar : level.en}</span>
            <span
              className={cn(
                "rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                TONE[level.tone].chip,
              )}
            >
              {isAr ? level.hintAr : level.hintEn}
            </span>
          </div>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className="bg-rose-500 transition-all duration-500"
              style={{ width: `${(danger / total) * 100}%` }}
            />
            <div
              className="bg-amber-500 transition-all duration-500"
              style={{ width: `${(warn / total) * 100}%` }}
            />
            <div
              className="bg-sky-500 transition-all duration-500"
              style={{ width: `${(info / total) * 100}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            <Legend dot="bg-rose-500" label={isAr ? "حرج" : "Critical"} value={danger} />
            <Legend dot="bg-amber-500" label={isAr ? "تحذير" : "Warning"} value={warn} />
            <Legend dot="bg-sky-500" label={isAr ? "معلومة" : "Info"} value={info} />
          </div>
        </div>
      </div>
      <div className="relative mt-3 flex flex-wrap gap-1.5 border-t border-border/50 pt-3">
        {(Object.keys(SOURCE_LABEL) as FeedSourceKey[]).map((k) => {
          const s = sources[k];
          if (s.status === "off") return null;
          return (
            <span
              key={k}
              className={cn(
                "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium",
                s.status === "error"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : "border-border/60 bg-muted/40 text-muted-foreground",
              )}
              title={
                s.status === "error"
                  ? isAr
                    ? "تعذّر تحميل هذا المصدر"
                    : "Failed to load this source"
                  : undefined
              }
            >
              {s.status === "loading" || s.isFetching ? (
                <Loader2 className="size-3 animate-spin" />
              ) : s.status === "error" ? (
                <AlertCircle className="size-3" />
              ) : (
                <CheckCircle2 className="size-3 text-emerald-500" />
              )}
              {isAr ? SOURCE_LABEL[k][0] : SOURCE_LABEL[k][1]}
            </span>
          );
        })}
      </div>
    </section>
  );
});

function Legend({ dot, label, value }: { dot: string; label: string; value: number }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn("size-2 rounded-full", dot)} />
      {label}
      <b className="font-bold tabular-nums text-foreground">{toSystemDigits(num(value))}</b>
    </span>
  );
}

export interface PulseTileProps {
  icon: ReactNode;
  tone: Tone;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  active?: boolean;
  onClick?: () => void;
}

/** بلاطة مؤشر قابلة للنقر بنفس لغة بلاطات إعدادات ترقيم المستندات. */
export const PulseTile = memo(function PulseTile({
  icon,
  tone,
  label,
  value,
  hint,
  active,
  onClick,
}: PulseTileProps) {
  const t = TONE[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group flex min-w-0 items-center gap-2.5 rounded-2xl border bg-card px-3 py-2.5 text-start shadow-sm transition",
        "hover:-translate-y-px hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
        active ? cn("border-transparent ring-2", t.ring) : "border-border/60",
      )}
    >
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-[18px]",
          t.icon,
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold leading-5 tabular-nums text-foreground">
          {value}
        </span>
        <span className="block truncate text-[11px] leading-4 text-muted-foreground">{label}</span>
        {hint ? (
          <span className="mt-0.5 block truncate text-[10.5px] leading-4 text-muted-foreground/80">
            {hint}
          </span>
        ) : null}
      </span>
    </button>
  );
});
