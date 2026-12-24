/**
 * هوية شاشة تشغيلة الإنتاج: حاوية قسم موحّدة (مواد خام، تعبئة، نواتج، تكاليف،
 * فاقد) بنفس لمسات المطحنة — أيقونة متدرجة في الترويسة، أيقونة شفافة كبيرة في
 * الخلفية، وشريحة ملخص. القسم القابل للطي يظهر مغلقاً كبطاقة أنيقة بسطر واحد،
 * ويفتح على نفس الباحث الموحّد وشبكة البنود.
 */
import type { ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const PRODUCTION_TONES = {
  amber: {
    border: "border-amber-500/20",
    header: "from-amber-500/[0.08] via-amber-400/[0.03]",
    tile: "from-amber-400/30 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
    solid: "from-amber-400 to-amber-600 shadow-amber-500/25 ring-amber-500/40",
    chip: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    watermark: "text-amber-500/[0.08]",
    bar: "bg-amber-500/80",
    text: "text-amber-700 dark:text-amber-300",
  },
  violet: {
    border: "border-violet-500/20",
    header: "from-violet-500/[0.08] via-violet-400/[0.03]",
    tile: "from-violet-400/30 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
    solid: "from-violet-400 to-violet-600 shadow-violet-500/25 ring-violet-500/40",
    chip: "border-violet-500/25 bg-violet-500/10 text-violet-700 dark:text-violet-300",
    watermark: "text-violet-500/[0.08]",
    bar: "bg-violet-500/80",
    text: "text-violet-700 dark:text-violet-300",
  },
  emerald: {
    border: "border-emerald-500/20",
    header: "from-emerald-500/[0.08] via-emerald-400/[0.03]",
    tile: "from-emerald-400/30 to-emerald-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300",
    solid: "from-emerald-400 to-teal-600 shadow-emerald-500/25 ring-emerald-500/40",
    chip: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    watermark: "text-emerald-500/[0.08]",
    bar: "bg-emerald-500/80",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  sky: {
    border: "border-sky-500/20",
    header: "from-sky-500/[0.08] via-sky-400/[0.03]",
    tile: "from-sky-400/30 to-sky-500/5 text-sky-600 ring-sky-500/25 dark:text-sky-300",
    solid: "from-sky-400 to-sky-600 shadow-sky-500/25 ring-sky-500/40",
    chip: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    watermark: "text-sky-500/[0.08]",
    bar: "bg-sky-500/80",
    text: "text-sky-700 dark:text-sky-300",
  },
  rose: {
    border: "border-rose-500/20",
    header: "from-rose-500/[0.07] via-rose-400/[0.03]",
    tile: "from-rose-400/30 to-rose-500/5 text-rose-600 ring-rose-500/25 dark:text-rose-300",
    solid: "from-rose-400 to-rose-600 shadow-rose-500/25 ring-rose-500/40",
    chip: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    watermark: "text-rose-500/[0.08]",
    bar: "bg-rose-500/80",
    text: "text-rose-700 dark:text-rose-300",
  },
  primary: {
    border: "border-primary/20",
    header: "from-primary/[0.08] via-primary/[0.03]",
    tile: "from-primary/30 to-primary/5 text-primary ring-primary/25",
    solid: "from-primary to-primary shadow-primary/25 ring-primary/40",
    chip: "border-primary/25 bg-primary/10 text-primary",
    watermark: "text-primary/[0.08]",
    bar: "bg-primary/80",
    text: "text-primary",
  },
} as const;

export type ProductionTone = keyof typeof PRODUCTION_TONES;

/** أفاتار دائري متدرج لصفوف الباحث والبنود (تكلفة، فاقد…). */
export function ProductionToneAvatar({
  tone,
  icon: Icon,
  active = false,
  size = "sm",
}: {
  tone: ProductionTone;
  icon: LucideIcon;
  active?: boolean;
  size?: "xs" | "sm";
}) {
  const t = PRODUCTION_TONES[tone];
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full bg-gradient-to-br ring-1 transition-all duration-200",
        size === "xs" ? "size-7" : "size-9",
        active ? cn("scale-105 text-white shadow-md", t.solid) : t.tile,
      )}
    >
      <Icon className={size === "xs" ? "size-3.5" : "size-[18px]"} strokeWidth={2.1} />
    </span>
  );
}

export function ProductionSection({
  tone,
  icon: Icon,
  title,
  subtitle,
  chip,
  actions,
  collapsible = false,
  open = true,
  onToggle,
  collapsedHint,
  children,
  className,
}: {
  tone: ProductionTone;
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  /** شريحة الملخص (العدد · الوزن/المبلغ). */
  chip?: ReactNode;
  /** أزرار أيقونية صغيرة في الترويسة. */
  actions?: ReactNode;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
  /** نص الدعوة في الحالة المغلقة. */
  collapsedHint?: string;
  children?: ReactNode;
  className?: string;
}) {
  const t = PRODUCTION_TONES[tone];
  const expanded = !collapsible || open;
  const headerInner = (
    <>
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br ring-1",
          t.tile,
        )}
      >
        <Icon className="size-[18px]" strokeWidth={2.1} />
      </span>
      <div className="min-w-0 flex-1 text-start">
        <h4 className="truncate text-[13px] font-bold text-foreground">{title}</h4>
        {(expanded ? subtitle : (collapsedHint ?? subtitle)) && (
          <p className="truncate text-[11px] text-muted-foreground">
            {expanded ? subtitle : (collapsedHint ?? subtitle)}
          </p>
        )}
      </div>
    </>
  );

  return (
    <section
      className={cn(
        // بلا overflow-hidden: قائمة نتائج الباحث تطفو فوق الأقسام التالية كاملة بدل أن
        // تُقصّ داخل القسم. القسم النشط يعلو ما بعده حتى لا تختفي القائمة تحته.
        "relative rounded-2xl border bg-card shadow-2xs transition-shadow focus-within:z-20",
        t.border,
        !expanded && "hover:shadow-sm",
        className,
      )}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
      >
        <Icon className={cn("absolute -top-3 end-24 size-20 rotate-12 sm:end-40", t.watermark)} />
      </span>
      <div
        className={cn(
          "relative flex items-center gap-2 rounded-t-2xl bg-gradient-to-l to-transparent px-3 py-2.5",
          !(expanded && children) && "rounded-b-2xl",
          t.header,
          expanded && children ? "border-b border-border/50" : "",
        )}
      >
        {collapsible ? (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {headerInner}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">{headerInner}</div>
        )}
        {chip ? (
          <span
            className={cn(
              "hidden shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums sm:inline-flex",
              t.chip,
            )}
          >
            {chip}
          </span>
        ) : null}
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
        {collapsible && (
          <button
            type="button"
            onClick={onToggle}
            tabIndex={-1}
            aria-label={expanded ? `إغلاق ${title}` : `فتح ${title}`}
            title={expanded ? "إغلاق" : "فتح"}
            className={cn(
              "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border transition hover:brightness-110",
              t.chip,
            )}
          >
            <ChevronDown
              className={cn("size-4 transition-transform duration-200", expanded && "rotate-180")}
            />
          </button>
        )}
      </div>
      {chip ? (
        <div className={cn("px-3 pt-2 sm:hidden", !expanded && "pb-2.5")}>
          <span
            className={cn(
              "inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold tabular-nums",
              t.chip,
            )}
          >
            {chip}
          </span>
        </div>
      ) : null}
      {expanded && children ? (
        <div className="relative space-y-2.5 p-3 animate-in fade-in-0 slide-in-from-top-1 duration-200">
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** زر أيقوني صغير بلون القسم (لترويسات الأقسام والبطاقة الرئيسية). */
export function ProductionIconButton({
  tone = "primary",
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  tone?: ProductionTone | "neutral";
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={cn(
        "grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40",
        tone === "neutral"
          ? "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
          : cn(PRODUCTION_TONES[tone].chip, "hover:brightness-110"),
      )}
    >
      <Icon className="size-3.5" />
    </button>
  );
}
