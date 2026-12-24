import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * بند سلة الطحن — نفس هيكل بند سلة نقطة البيع (`CartLine`):
 *   السطر الأول: شارة النوع + الاسم ← إجمالي البند (+ حذف اختياري)
 *   السطر الثاني: معلومات مختصرة ← حقول الكمية × السعر
 *
 * كل بنود السلة (مواد التعبئة، أجور الطحن، أكياس العميل، الديزل، العمالة)
 * تُرسم بهذا المكوّن حتى يبقى الإيقاع والارتفاع والهوامش موحّدة، ولا يُكتب
 * حقل فوق نص أو شارة عائمة فوق حقل.
 */
export const BASKET_TONES = {
  primary: {
    badge: "bg-primary/12 text-primary",
    total: "border-primary/25 bg-primary/10 text-primary",
    bar: "bg-primary/70",
  },
  violet: {
    badge: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
    total: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    bar: "bg-violet-500/70",
  },
  sky: {
    badge: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    total: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    bar: "bg-sky-500/70",
  },
  amber: {
    badge: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    total: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    bar: "bg-amber-500/70",
  },
  slate: {
    badge: "bg-muted text-muted-foreground",
    total: "border-border/70 bg-muted/60 text-foreground",
    bar: "bg-slate-400/60",
  },
} as const;

export type BasketTone = keyof typeof BASKET_TONES;

/** خلية قراءة فقط بنفس مقاس حقل السعر (لكمية محسوبة أو سعر غير قابل للتعديل). */
export function BasketValueCell({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-6.5 min-w-[3.25rem] items-center justify-center gap-1 rounded-md border border-border/60 bg-muted/40 px-1.5 font-mono text-[11px] font-semibold tabular-nums text-foreground [unicode-bidi:isolate]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** أصناف حقل صغير داخل البند — نفس ارتفاع حقل السعر في سلة نقطة البيع. */
export const BASKET_INPUT_CLASS =
  "h-6.5 rounded-md border border-border/70 bg-background/90 px-1.5 text-center font-mono text-[11px] font-semibold tabular-nums outline-none transition hover:border-primary/40 focus:border-primary focus:ring-1 focus:ring-primary/20";

export function MillingBasketLine({
  tone,
  icon,
  badge,
  title,
  titleSuffix,
  total,
  meta,
  controls,
  invalid,
  muted,
  onRemove,
  removeLabel = "حذف البند",
}: {
  tone: BasketTone;
  icon: ReactNode;
  /** كلمة النوع داخل الشارة: «خدمة»، «تعبئة»، «ديزل»… */
  badge: string;
  title: ReactNode;
  titleSuffix?: ReactNode;
  total: string;
  meta?: ReactNode;
  controls?: ReactNode;
  invalid?: boolean;
  /** بند داخلي لا يظهر في فاتورة العميل (تكاليف التشغيل). */
  muted?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const t = BASKET_TONES[tone];
  return (
    <div
      className={cn(
        "group relative flex flex-col gap-1 overflow-hidden rounded-xl border bg-card p-2 text-card-foreground shadow-2xs transition-colors",
        invalid ? "border-destructive/45" : "border-border/80 hover:border-primary/35",
        muted && "bg-card/70",
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-2 start-0 w-[3px] rounded-full", t.bar)} />
      <div className="flex min-w-0 items-center justify-between gap-1.5 ps-1">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-bold [&_svg]:size-2.5",
              t.badge,
            )}
          >
            {icon}
            {badge}
          </span>
          <span className="min-w-0 truncate text-xs font-bold leading-tight text-foreground">
            {title}
          </span>
          {titleSuffix}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={cn(
              "inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-extrabold tabular-nums shadow-2xs [unicode-bidi:isolate]",
              t.total,
            )}
          >
            {total}
          </span>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              aria-label={removeLabel}
              title={removeLabel}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full border border-destructive/25 bg-destructive/10 text-destructive transition hover:bg-destructive hover:text-destructive-foreground active:scale-90"
            >
              <Trash2 className="size-3" />
            </button>
          )}
        </div>
      </div>
      {(meta || controls) && (
        <div className="flex min-w-0 items-center justify-between gap-1.5 border-t border-border/50 ps-1 pt-1 text-[11px]">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[10px] text-muted-foreground">
            {meta}
          </div>
          {controls && <div className="flex shrink-0 items-center gap-1">{controls}</div>}
        </div>
      )}
    </div>
  );
}

/** عنوان مجموعة صغير داخل السلة («بنود الفاتورة»، «تكاليف التشغيل»). */
export function BasketGroupLabel({
  label,
  hint,
  value,
}: {
  label: string;
  hint?: string;
  value?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5 pt-0.5 text-[10.5px] font-semibold text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="text-foreground/80">{label}</span>
        {hint && <span className="truncate font-normal">· {hint}</span>}
      </span>
      {value && <span className="shrink-0 font-mono tabular-nums text-foreground">{value}</span>}
    </div>
  );
}
