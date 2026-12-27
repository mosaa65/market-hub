/**
 * بنود «الأجور وتكاليف التشغيل» في شاشة الطحن — بنفس جدول بنود الحبوب
 * والنواتج (`CustodyGrainLinesGrid`): رأس أعمدة هادئ، صف لكل بند بأفاتار
 * دائري واسم وشارات، ثم خلايا بعرض ثابت، وتذييل الإجماليات.
 *
 *   م │ البند                      │ الوحدة │ الكمية │ السعر │ الإجمالي │ ⋯
 *
 * ترميز واحد للشاشتين: على الشاشات المتوسطة فأكبر صفوف جدول بأعمدة ثابتة،
 * وعلى الجوال بطاقات مدمجة بنفس ترتيب بطاقات الحبوب (الاسم ثم شبكة الحقول
 * ثم شريط الإجمالي) — فلا تتكرر الحقول ولا معرّفاتها.
 */
import type { ReactNode } from "react";
import { toSystemDigits } from "@/lib/format-preferences";
import { unitIcon } from "@/components/units/unit-icon";
import { cn } from "@/lib/utils";

export type ChargeTone = "primary" | "amber" | "sky" | "violet";

const TONES: Record<
  ChargeTone,
  { avatar: string; strip: string; badge: string; total: string; soft: string; focus: string }
> = {
  primary: {
    avatar: "bg-gradient-to-br from-primary/25 to-primary/5 text-primary ring-primary/25",
    strip: "bg-primary",
    badge: "bg-primary/10 text-primary",
    total: "text-primary",
    soft: "bg-primary/[0.05]",
    focus: "focus-within:bg-primary/[0.05]",
  },
  amber: {
    avatar:
      "bg-gradient-to-br from-amber-400/30 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300",
    strip: "bg-amber-500",
    badge: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
    total: "text-amber-700 dark:text-amber-300",
    soft: "bg-amber-500/[0.05]",
    focus: "focus-within:bg-amber-500/[0.05]",
  },
  sky: {
    avatar:
      "bg-gradient-to-br from-sky-400/30 to-sky-500/5 text-sky-600 ring-sky-500/25 dark:text-sky-300",
    strip: "bg-sky-500",
    badge: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
    total: "text-sky-700 dark:text-sky-300",
    soft: "bg-sky-500/[0.05]",
    focus: "focus-within:bg-sky-500/[0.05]",
  },
  violet: {
    avatar:
      "bg-gradient-to-br from-violet-400/30 to-violet-500/5 text-violet-600 ring-violet-500/25 dark:text-violet-300",
    strip: "bg-violet-500",
    badge: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    total: "text-violet-700 dark:text-violet-300",
    soft: "bg-violet-500/[0.05]",
    focus: "focus-within:bg-violet-500/[0.05]",
  },
};

/** أعمدة الجدول — مشتركة بين الرأس والصفوف والبنود الفرعية والتذييل. */
const GRID =
  "md:grid md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_7.5rem_7.5rem_7.5rem_2.75rem] md:items-center md:gap-x-2";

/** حقل خلية البند — نفس حقول بنود الحبوب (h-9، أرقام وسط بخط عريض). */
export const CHARGE_INPUT_CLASS =
  "h-9 w-full rounded-lg border-border/70 bg-surface px-2 text-center text-sm font-bold tabular-nums [text-align:center] [direction:ltr] focus:border-primary/60 focus:ring-2 focus:ring-primary/15";

/* ------------------------------------------------------------------ */
/*  الحاوية                                                             */
/* ------------------------------------------------------------------ */

export function MillingChargesTable({
  children,
  footer,
  ariaLabel = "بنود الأجور وتكاليف التشغيل",
}: {
  children: ReactNode;
  footer?: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <div className="md:overflow-hidden md:rounded-2xl md:border md:border-border/80 md:bg-surface md:shadow-xs">
      <div
        aria-hidden
        className={cn(
          "hidden border-b border-border/70 bg-muted px-0 py-2.5 text-[11.5px] font-semibold text-muted-foreground",
          GRID,
        )}
      >
        <span className="text-center">م</span>
        <span className="px-1">البند</span>
        <span className="text-center">الوحدة</span>
        <span className="text-center">الكمية</span>
        <span className="text-center">السعر</span>
        <span className="text-center">الإجمالي</span>
        <span />
      </div>
      <ul aria-label={ariaLabel} className="space-y-2 md:space-y-0 md:divide-y md:divide-border/60">
        {children}
      </ul>
      {footer}
    </div>
  );
}

/** تذييل الجدول: عدد البنود ثم الإجماليات — بنفس تذييل بنود الحبوب. */
export function MillingChargesFooter({
  count,
  items,
}: {
  count: number;
  items: { label: string; value: string; tone?: ChargeTone; strong?: boolean }[];
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-primary/20 bg-primary/[0.05] px-3 py-2 text-xs md:mt-0 md:rounded-none md:border-0 md:border-t md:border-border/70 md:bg-muted md:px-4">
      <span className="font-semibold text-muted-foreground">
        إجمالي {toSystemDigits(count)} {count === 1 ? "بند" : count === 2 ? "بندين" : "بنود"}
      </span>
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {items.map((item) => (
          <span key={item.label} className="inline-flex items-baseline gap-1.5">
            <span className="text-[10.5px] font-medium text-muted-foreground">{item.label}</span>
            <span
              className={cn(
                "font-mono tabular-nums [unicode-bidi:isolate]",
                item.strong ? "text-sm font-black" : "text-[12.5px] font-bold",
                item.tone ? TONES[item.tone].total : "text-foreground",
              )}
            >
              {item.value}
            </span>
          </span>
        ))}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  البند                                                               */
/* ------------------------------------------------------------------ */

function Cell({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 space-y-0.5 md:space-y-0", className)}>
      <span className="block text-[10px] font-semibold text-muted-foreground md:hidden">
        {label}
      </span>
      {children}
    </div>
  );
}

export function MillingChargeLine({
  index,
  tone,
  icon,
  title,
  titleSuffix,
  badges,
  meta,
  unit,
  quantity,
  price,
  total,
  totalCaption,
  action,
  invalid,
  children,
}: {
  index: number;
  tone: ChargeTone;
  icon: ReactNode;
  title: ReactNode;
  titleSuffix?: ReactNode;
  /** شارات نوع البند تحت الاسم («خدمة»، «على العميل»، «داخلي»…). */
  badges?: ReactNode;
  /** معلومة الاحتساب بجانب الشارات. */
  meta?: ReactNode;
  unit: ReactNode;
  quantity: ReactNode;
  price: ReactNode;
  total: string;
  totalCaption?: string;
  /** زر بعرض عمود الإجراءات (إعادة الاحتساب). */
  action?: ReactNode;
  invalid?: boolean;
  /** محتوى يمتد بعرض البند تحته (منتقي الصنف، تفاصيل التوزيع). */
  children?: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <li
      className={cn(
        "group relative rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs transition-colors animate-in fade-in-0 duration-200",
        "md:rounded-none md:border-0 md:bg-transparent md:p-0 md:shadow-none md:hover:bg-muted/30",
        t.focus,
        invalid && "bg-rose-500/[0.04] md:bg-rose-500/[0.04]",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 start-0 w-[3px] rounded-s-xl opacity-70 md:inset-y-1.5 md:rounded-full md:opacity-0 md:transition md:group-hover:opacity-50 md:group-focus-within:opacity-100",
          t.strip,
        )}
      />
      <div className={cn("grid grid-cols-3 gap-x-1.5 gap-y-2 md:py-2.5", GRID)}>
        {/* م */}
        <span className="hidden text-center font-mono text-[11px] text-muted-foreground md:block">
          {toSystemDigits(index)}
        </span>

        {/* البند */}
        <div className="col-span-3 flex min-w-0 items-center gap-2.5 pe-8 md:col-span-1 md:px-1 md:pe-1">
          <span
            aria-hidden
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full ring-1 transition group-hover:scale-105 [&_svg]:size-3.5",
              t.avatar,
            )}
          >
            {icon}
          </span>
          <div className="min-w-0">
            <span className="flex min-w-0 items-center gap-1">
              <span className="me-1 font-mono text-[11px] text-muted-foreground md:hidden">
                {toSystemDigits(index)}.
              </span>
              <span className="truncate text-[13.5px] font-bold text-foreground">{title}</span>
              {titleSuffix}
            </span>
            {(badges || meta) && (
              <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                {badges}
                {meta}
              </span>
            )}
          </div>
        </div>

        <Cell label="الوحدة">{unit}</Cell>
        <Cell label="الكمية">{quantity}</Cell>
        <Cell label="السعر">{price}</Cell>

        {/* الإجمالي */}
        <div
          className={cn(
            "col-span-3 flex items-center justify-between gap-2 rounded-lg px-2 py-1 md:col-span-1 md:block md:rounded-none md:bg-transparent md:p-0 md:text-center",
            t.soft,
          )}
        >
          <span className="text-[10.5px] font-semibold text-muted-foreground md:hidden">
            الإجمالي
          </span>
          <span className="flex flex-col items-end md:items-center">
            <span
              className={cn(
                "font-mono text-[13.5px] font-black tabular-nums [unicode-bidi:isolate]",
                invalid ? "text-rose-600 dark:text-rose-400" : t.total,
              )}
            >
              {total}
            </span>
            {totalCaption && (
              <span className="text-[9.5px] font-medium text-muted-foreground">{totalCaption}</span>
            )}
          </span>
        </div>

        {/* إجراء */}
        <span className="absolute end-2 top-2 grid size-7 place-items-center md:static md:mx-auto">
          {action}
        </span>
      </div>
      {children}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/*  الخلايا                                                             */
/* ------------------------------------------------------------------ */

/** قيمة قراءة فقط بنفس مقاس حقل الخلية (كمية محسوبة أو سعر ثابت). */
export function ChargeValue({
  children,
  unit,
  title,
  muted,
}: {
  children: ReactNode;
  unit?: string;
  title?: string;
  muted?: boolean;
}) {
  return (
    <span
      title={title}
      className={cn(
        "flex h-9 w-full items-center justify-center gap-1 rounded-lg bg-muted/45 px-2 font-mono text-sm font-bold tabular-nums ring-1 ring-border/60 [unicode-bidi:isolate]",
        muted ? "text-muted-foreground" : "text-foreground",
      )}
    >
      {children}
      {unit && (
        <span className="font-sans text-[10px] font-semibold text-muted-foreground">{unit}</span>
      )}
    </span>
  );
}

/** وحدة ثابتة بشكل زر قائمة الوحدات (بلا سهم) — لتر، كيس… */
export function ChargeUnitChip({ label, hint }: { label: string; hint?: string }) {
  const Icon = unitIcon(label);
  return (
    <span
      title={hint}
      className="flex h-9 w-full min-w-0 items-center justify-center gap-1 rounded-lg border border-dashed border-border/80 bg-surface px-1.5 text-[11.5px] font-semibold text-foreground"
    >
      <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

export function ChargeBadge({ tone, children }: { tone: ChargeTone; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[9.5px] font-bold leading-4 [&_svg]:size-2.5",
        TONES[tone].badge,
      )}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  البنود الفرعية (توزيع الديزل)                                       */
/* ------------------------------------------------------------------ */

/** حاوية البنود الفرعية تحت بند — بأعمدة الجدول نفسها. */
export function ChargeSubLines({ children, tone }: { children: ReactNode; tone: ChargeTone }) {
  return (
    <div
      className={cn(
        "mt-2 overflow-hidden rounded-xl border border-dashed animate-in fade-in slide-in-from-top-1 duration-200 md:mx-2 md:mb-2.5 md:mt-0",
        tone === "amber" ? "border-amber-500/30 bg-amber-500/[0.03]" : "border-border/70",
      )}
    >
      <div className="divide-y divide-border/50">{children}</div>
    </div>
  );
}

export function ChargeSubLine({
  number,
  avatar,
  title,
  detail,
  unit,
  quantity,
  price,
  total,
  share,
  shareLabel = "نسبة التحمّل",
  strong,
}: {
  number: string;
  avatar: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  unit: ReactNode;
  quantity: ReactNode;
  price: ReactNode;
  total: string;
  /** نسبة تحمّل البند (0–100). */
  share: number;
  shareLabel?: string;
  strong?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, share));
  return (
    <div
      className={cn(
        "grid grid-cols-3 gap-x-1.5 gap-y-1.5 p-2 md:py-2",
        GRID,
        strong && "bg-amber-500/[0.07]",
      )}
    >
      <span className="hidden text-center font-mono text-[10.5px] text-muted-foreground md:block">
        {number}
      </span>
      <div className="col-span-3 flex min-w-0 items-center gap-2 md:col-span-1">
        {avatar}
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-[12.5px] text-foreground",
              strong ? "font-extrabold" : "font-bold",
            )}
          >
            {title}
          </span>
          {detail && (
            <span className="block truncate text-[10px] text-muted-foreground">{detail}</span>
          )}
          {/* مؤشر نسبة التحمّل */}
          <span
            className="mt-1 flex items-center gap-1.5"
            role="meter"
            aria-label={shareLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct * 10) / 10}
          >
            <span className="shrink-0 text-[9.5px] font-semibold text-muted-foreground">
              {shareLabel}
            </span>
            <span className="relative h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-amber-500/12">
              <span
                className="absolute inset-y-0 start-0 rounded-full bg-gradient-to-l from-amber-400 to-amber-600 transition-[width] duration-500"
                style={{ width: `${Math.max(pct > 0 ? 3 : 0, pct)}%` }}
              />
            </span>
            <span className="w-11 shrink-0 text-end font-mono text-[10.5px] font-black tabular-nums text-amber-700 [unicode-bidi:isolate] dark:text-amber-300">
              {toSystemDigits((Math.round(pct * 10) / 10).toString())}%
            </span>
          </span>
        </div>
      </div>
      <Cell label="الأساس">{unit}</Cell>
      <Cell label="الكمية">{quantity}</Cell>
      <Cell label="السعر">{price}</Cell>
      <div className="col-span-3 flex items-center justify-between gap-2 md:col-span-1 md:block md:text-center">
        <span className="text-[10px] font-semibold text-muted-foreground md:hidden">التكلفة</span>
        <span
          className={cn(
            "font-mono text-[12.5px] tabular-nums [unicode-bidi:isolate]",
            strong ? "font-black text-amber-700 dark:text-amber-300" : "font-bold text-foreground",
          )}
        >
          {total}
        </span>
      </div>
      <span className="hidden md:block" />
    </div>
  );
}

/** قيمة صغيرة داخل البنود الفرعية (أخف من حقول البند الرئيسي). */
export function ChargeSubValue({ children, unit }: { children: ReactNode; unit?: string }) {
  return (
    <span className="flex h-7 w-full items-center justify-center gap-1 rounded-md bg-background/80 px-1.5 font-mono text-[12px] font-bold tabular-nums text-foreground ring-1 ring-border/50 [unicode-bidi:isolate]">
      {children}
      {unit && (
        <span className="font-sans text-[9.5px] font-semibold text-muted-foreground">{unit}</span>
      )}
    </span>
  );
}
