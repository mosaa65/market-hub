/**
 * إشعار «الخطوة التالية» بين مراحل المطحنة (الاستلام ← الطحن ← التسليم).
 *
 * تصميم أفقي مدمج: العنوان والتفاصيل في الأعلى على شكل شرائح قصيرة في سطر واحد
 * (تلتف فقط عند الحاجة)، ثم صف أزرار أفقي بعرض البطاقة: زر الانتقال الأساسي
 * وزر «إخفاء». يمنع ذلك تكدّس النص عمودياً بجوار الأزرار كما في الإشعار الافتراضي.
 */
import { ArrowLeft, CheckCircle2, X } from "lucide-react";

export interface MillingNextStepToastProps {
  title: string;
  details?: string[];
  actionLabel: string;
  onAction: () => void;
  onDismiss: () => void;
}

export function MillingNextStepToast({
  title,
  details = [],
  actionLabel,
  onAction,
  onDismiss,
}: MillingNextStepToastProps) {
  return (
    <div
      dir="rtl"
      role="status"
      className="w-[var(--width,356px)] max-w-[calc(100vw-24px)] overflow-hidden rounded-2xl border border-emerald-500/25 bg-card text-card-foreground shadow-[0_12px_32px_-12px_rgba(0,0,0,0.25)]"
    >
      <div className="flex items-start gap-2.5 px-3.5 pt-3 pb-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-4" strokeWidth={2.3} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-bold leading-6 text-foreground">{title}</p>
          {details.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {details.map((d) => (
                <span
                  key={d}
                  className="max-w-full truncate whitespace-nowrap rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium leading-4 text-muted-foreground"
                >
                  {d}
                </span>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق"
          className="-me-1 -mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-2 border-t border-border/60 bg-muted/30 px-3.5 py-2">
        <button
          type="button"
          onClick={onAction}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          {actionLabel}
          <ArrowLeft className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-lg border border-border bg-background px-3 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          إخفاء
        </button>
      </div>
    </div>
  );
}
