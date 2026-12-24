import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * بنود سلة الطحن — صفوف خفيفة داخل قائمة واحدة (مثل إيصال مختصر):
 *
 *   [أيقونة]  الاسم ……………………… الإجمالي
 *             النوع · معلومة   ← الكمية × السعر
 *
 * لا إطار لكل بند ولا شارات عائمة: البنود تُجمع داخل `BasketGroup` وتفصلها
 * خطوط رفيعة، فيبقى السجل قصيراً ومرتباً. كل بنود السلة (مواد التعبئة،
 * أجور الطحن، أكياس العميل، الديزل، العمالة) تُرسم بهذا المكوّن.
 */
export const BASKET_TONES = {
  primary: {
    icon: "bg-primary/10 text-primary ring-primary/15",
    kind: "text-primary",
    total: "text-foreground",
  },
  violet: {
    icon: "bg-violet-500/10 text-violet-600 ring-violet-500/15 dark:text-violet-300",
    kind: "text-violet-600 dark:text-violet-300",
    total: "text-foreground",
  },
  sky: {
    icon: "bg-sky-500/10 text-sky-600 ring-sky-500/15 dark:text-sky-300",
    kind: "text-sky-600 dark:text-sky-300",
    total: "text-sky-700 dark:text-sky-300",
  },
  amber: {
    icon: "bg-amber-500/12 text-amber-600 ring-amber-500/20 dark:text-amber-300",
    kind: "text-amber-600 dark:text-amber-300",
    total: "text-foreground",
  },
  slate: {
    icon: "bg-muted text-muted-foreground ring-border/60",
    kind: "text-muted-foreground",
    total: "text-foreground",
  },
} as const;

export type BasketTone = keyof typeof BASKET_TONES;

/** قيمة قراءة فقط بنفس مقاس حقول البند (كمية محسوبة أو سعر غير قابل للتعديل). */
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
        "inline-flex h-6 min-w-[2.75rem] items-center justify-center gap-0.5 rounded-md bg-muted/50 px-1.5 font-mono text-[11px] font-semibold tabular-nums text-foreground [unicode-bidi:isolate]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** حقل صغير داخل البند — ارتفاع 24px ليبقى الصف قصيراً. */
export const BASKET_INPUT_CLASS =
  "h-6 rounded-md border border-border/70 bg-background px-1.5 text-center font-mono text-[11px] font-semibold tabular-nums outline-none transition hover:border-primary/40 focus:border-primary focus:ring-1 focus:ring-primary/20";

/** علامة الضرب بين الكمية والسعر. */
export function BasketTimes() {
  return (
    <span aria-hidden className="text-[10px] font-bold text-muted-foreground/50">
      ×
    </span>
  );
}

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
  /** نوع البند بكلمة واحدة: «خدمة»، «تعبئة»، «ديزل»… */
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
        "group relative grid min-w-0 grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2 py-1.5 transition-colors hover:bg-muted/25",
        invalid && "bg-destructive/[0.04]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "row-span-2 grid size-7 place-items-center self-center rounded-lg ring-1 [&_svg]:size-3.5",
          t.icon,
        )}
      >
        {icon}
      </span>

      {/* السطر الأول: الاسم ← الإجمالي */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="flex min-w-0 flex-1 items-center gap-1">
          <span className="truncate text-[11.5px] font-bold leading-tight text-foreground">
            {title}
          </span>
          {titleSuffix}
        </span>
        <span
          className={cn(
            "shrink-0 font-mono text-[12.5px] font-black tabular-nums leading-none [unicode-bidi:isolate]",
            invalid ? "text-destructive" : muted ? "text-muted-foreground" : t.total,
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
            className="-me-0.5 grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground/70 transition hover:bg-destructive/10 hover:text-destructive active:scale-90 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      {/* السطر الثاني: النوع · معلومة ← الكمية × السعر */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="flex min-w-0 flex-1 items-center gap-1 truncate text-[10px] leading-tight text-muted-foreground">
          <span className={cn("shrink-0 font-bold", t.kind)}>{badge}</span>
          {meta ? (
            <>
              <span aria-hidden className="shrink-0 opacity-50">
                ·
              </span>
              {meta}
            </>
          ) : null}
        </span>
        {controls && <div className="flex shrink-0 items-center gap-1">{controls}</div>}
      </div>
    </div>
  );
}

/**
 * مجموعة بنود في السلة («بنود الفاتورة»، «تكاليف التشغيل»): بطاقة واحدة
 * بعنوان صغير والبنود تحته مفصولة بخطوط رفيعة.
 */
export function BasketGroup({
  label,
  hint,
  value,
  icon,
  children,
  className,
}: {
  label?: string;
  hint?: string;
  value?: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "overflow-hidden rounded-xl border border-border/70 bg-card shadow-2xs",
        className,
      )}
    >
      {label && (
        <header className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5 [&_svg]:size-3">
            {icon}
            <span className="shrink-0 text-foreground/85">{label}</span>
            {hint && <span className="truncate font-normal">· {hint}</span>}
          </span>
          {value && (
            <span className="shrink-0 font-mono text-[11px] font-bold tabular-nums text-foreground">
              {value}
            </span>
          )}
        </header>
      )}
      <div className="divide-y divide-border/50">{children}</div>
    </section>
  );
}

/** عنوان مجموعة مستقل (للتوافق مع الاستخدامات القديمة). */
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
