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
    icon: "bg-gradient-to-br from-primary/20 to-primary/5 text-primary ring-primary/25",
    kind: "bg-primary/10 text-primary",
    total: "text-primary",
    strip: "bg-primary/[0.045] ring-primary/10",
  },
  violet: {
    icon: "bg-gradient-to-br from-violet-400/25 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
    kind: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    total: "text-violet-700 dark:text-violet-300",
    strip: "bg-violet-500/[0.05] ring-violet-500/10",
  },
  sky: {
    icon: "bg-gradient-to-br from-sky-400/25 to-sky-500/5 text-sky-600 ring-sky-500/25 dark:text-sky-300",
    kind: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    total: "text-sky-700 dark:text-sky-300",
    strip: "bg-sky-500/[0.05] ring-sky-500/10",
  },
  amber: {
    icon: "bg-gradient-to-br from-amber-400/30 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
    kind: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    total: "text-amber-700 dark:text-amber-300",
    strip: "bg-amber-500/[0.05] ring-amber-500/10",
  },
  slate: {
    icon: "bg-muted text-muted-foreground ring-border/60",
    kind: "bg-muted text-muted-foreground",
    total: "text-foreground",
    strip: "bg-muted/40 ring-border/50",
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
        "inline-flex h-8 min-w-[3.5rem] items-center justify-center gap-1 rounded-lg bg-background/80 px-2 font-mono text-[12.5px] font-bold tabular-nums text-foreground ring-1 ring-border/60 [unicode-bidi:isolate]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** حقل البند — 32px بخط واضح حتى تُقرأ الكمية والسعر بلا تقريب. */
export const BASKET_INPUT_CLASS =
  "h-8 rounded-lg border border-border/80 bg-background px-2 text-center font-mono text-[12.5px] font-bold tabular-nums outline-none transition hover:border-primary/40 focus:border-primary focus:ring-2 focus:ring-primary/20";

/** علامة الضرب بين الكمية والسعر. */
export function BasketTimes() {
  return (
    <span aria-hidden className="text-[11px] font-black text-muted-foreground/60">
      ×
    </span>
  );
}

/**
 * بند سلة الطحن:
 *
 *   (●)  الاسم  [النوع]                         الإجمالي
 *        ┌ معلومة الاحتساب ……… [الكمية] × [السعر] ┐
 *
 * الأيقونة دائرية بلون نوع البند، والإجمالي واضح بلونه في رأس البند، وشريط
 * الاحتساب تحته يحمل الحقول بمقاس مريح. كل بنود السلة تُرسم بهذا المكوّن.
 */
export function MillingBasketLine({
  tone,
  icon,
  badge,
  title,
  titleSuffix,
  total,
  totalCaption,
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
  /** وصف صغير تحت الإجمالي («على العميل»، «تكلفة داخلية»…). */
  totalCaption?: string;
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
        "group relative min-w-0 space-y-1.5 px-2.5 py-2 transition-colors hover:bg-muted/20",
        invalid && "bg-destructive/[0.04]",
      )}
    >
      {/* الرأس: أيقونة دائرية · الاسم والنوع ← الإجمالي */}
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-full ring-1 transition group-hover:scale-105 [&_svg]:size-4",
            t.icon,
          )}
        >
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1">
            <span className="truncate text-[12.5px] font-bold leading-tight text-foreground">
              {title}
            </span>
            {titleSuffix}
          </span>
          <span
            className={cn("w-fit rounded-full px-1.5 text-[9.5px] font-bold leading-4", t.kind)}
          >
            {badge}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end leading-none">
          <span
            className={cn(
              "font-mono text-[14px] font-black tabular-nums [unicode-bidi:isolate]",
              invalid ? "text-destructive" : muted ? "text-foreground/80" : t.total,
            )}
          >
            {total}
          </span>
          {totalCaption && (
            <span className="mt-0.5 text-[9.5px] font-medium text-muted-foreground">
              {totalCaption}
            </span>
          )}
        </span>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={removeLabel}
            title={removeLabel}
            className="-me-0.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground/70 transition hover:bg-destructive/10 hover:text-destructive active:scale-90 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {/* شريط الاحتساب: المعلومة ← الكمية × السعر */}
      {(meta || controls) && (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg px-2 py-1 ring-1",
            t.strip,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[10.5px] leading-tight text-muted-foreground">
            {meta}
          </span>
          {controls && <div className="flex shrink-0 items-center gap-1.5">{controls}</div>}
        </div>
      )}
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
