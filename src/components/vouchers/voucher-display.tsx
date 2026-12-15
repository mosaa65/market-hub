"use client";

import * as React from "react";
import { Calendar, Check, Clock, Copy, Loader2, X } from "lucide-react";
import { toast } from "@/components/ui/sonner";
import { formatFormalDateTime, formatRevisionVersion } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

export interface VoucherRevisionBadgeProps {
  /** رقم المراجعة من المستند (revision_count) — 1 هو النسخة الأصلية. */
  revision?: number | string | null;
  /** عند التمرير يتحول الشارت إلى زر يفتح سجل التعديلات. */
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  size?: "sm" | "md";
  className?: string;
  /**
   * إظهار شارة النسخة الأصلية v1 أيضاً (مثل حوار التعديل «من v1 إلى v2»).
   * افتراضياً تُخفى v1 في السجلات ولا تظهر الشارة إلا للمستندات المعدّلة (v2+).
   */
  showOriginal?: boolean;
}

/**
 * شارة نسخة المستند (سند قبض/صرف/فاتورة): v1 للنسخة الأصلية ثم v2، v3…
 * بعد كل عكس/تعديل. تُعرض دائماً حتى يرى المستخدم أن السند لم يُعدَّل بعد،
 * ويستخدم نفس تسمية النسخة في سجل التعديلات وحوار الفتح.
 */
export function VoucherRevisionBadge({
  revision,
  onClick,
  size = "sm",
  className,
  showOriginal = false,
}: VoucherRevisionBadgeProps) {
  const label = formatRevisionVersion(revision);
  const numeric = Number(revision);
  const edited = Number.isFinite(numeric) && numeric > 1;
  if (!edited && !showOriginal) return null;
  const classes = cn(
    "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono font-bold tabular-nums [unicode-bidi:isolate]",
    size === "sm" ? "text-[10px]" : "text-[11px]",
    edited
      ? "border-amber-500/30 bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400"
      : "border-border/70 bg-surface-2 text-muted-foreground/80",
    onClick && "cursor-pointer transition",
    className,
  );
  const title = edited ? `نسخة مُعدّلة — ${label}` : `النسخة الأصلية — ${label}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={classes} title={title} aria-label={title}>
        <span>{label}</span>
      </button>
    );
  }
  return (
    <span className={classes} title={title} aria-label={title}>
      {label}
    </span>
  );
}

export interface CopyNumberButtonProps {
  /** القيمة التي تُنسخ إلى الحافظة (رقم الفاتورة/السند/المرتجع). */
  value?: string | null;
  size?: "sm" | "md";
  className?: string;
}

/**
 * زر النسخ الموحّد بجانب أرقام المستندات في كل السجلات (جدول، قائمة، شبكة).
 * لا يفعّل النقر على الصف، ويعرض علامة ✓ لثانيتين بعد النسخ.
 */
export function CopyNumberButton({ value, size = "sm", className }: CopyNumberButtonProps) {
  const [copied, setCopied] = React.useState(false);
  const isAr = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  if (!value) return null;
  const label = isAr ? "نسخ الرقم" : "Copy number";
  const icon = size === "sm" ? "h-3 w-3" : "h-3.5 w-3.5";
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        void navigator.clipboard?.writeText(value);
        setCopied(true);
        toast.success(isAr ? `تم نسخ الرقم: ${value}` : `Copied: ${value}`);
        window.setTimeout(() => setCopied(false), 2000);
      }}
      className={cn(
        "grid shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition hover:bg-surface-2 hover:text-foreground",
        size === "sm" ? "size-6" : "size-7 rounded-lg",
        className,
      )}
      aria-label={label}
      title={label}
    >
      {copied ? <Check className={cn(icon, "text-emerald-500")} /> : <Copy className={icon} />}
    </button>
  );
}

export interface VoucherDateStampProps {
  businessDate?: string | null;
  createdAt?: string | null;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Displays the voucher's business date alongside the actual issue time
 * from `createdAt` so both date and time are always visible together.
 */
export function VoucherDateStamp({
  businessDate,
  createdAt,
  size = "sm",
  className,
}: VoucherDateStampProps) {
  const dateSource = businessDate || createdAt || "";
  const timeSource =
    createdAt && /T|\s\d{2}:\d{2}/.test(createdAt)
      ? createdAt
      : businessDate && /T|\s\d{2}:\d{2}/.test(businessDate)
        ? businessDate
        : "";

  const { date: dateStr } = formatFormalDateTime(dateSource, { showTime: false });
  const { time: timeStr } = timeSource
    ? formatFormalDateTime(timeSource, { showTime: true })
    : { time: "" };
  const hasTime = Boolean(timeStr && timeStr !== "—");

  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 font-mono text-muted-foreground whitespace-nowrap select-none",
        size === "sm" ? "text-[11px]" : "text-xs",
        className,
      )}
    >
      <span className="inline-flex items-center gap-1 text-foreground/80 font-medium">
        <Calendar className="size-3 text-muted-foreground shrink-0 opacity-70" aria-hidden />
        <span>{dateStr}</span>
      </span>
      {hasTime && (
        <>
          <span className="text-border shrink-0 select-none">•</span>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <Clock className="size-2.5 text-muted-foreground shrink-0 opacity-70" aria-hidden />
            <span>{timeStr}</span>
          </span>
        </>
      )}
    </div>
  );
}

export interface VoucherFormActionsProps {
  /** in = قبض (اللون الأساسي)، out = صرف (أحمر). */
  tone?: "in" | "out";
  onCancel: () => void;
  submitLabel: string;
  submittingLabel?: string;
  cancelLabel?: string;
  isSubmitting?: boolean;
  disabled?: boolean;
  submitIcon?: React.ReactNode;
  className?: string;
}

/**
 * Unified voucher form footer: compact Cancel button on the far left,
 * large primary Confirm/Issue button taking the remaining width on the right.
 */
export function VoucherFormActions({
  onCancel,
  submitLabel,
  submittingLabel,
  cancelLabel = "إلغاء",
  isSubmitting = false,
  disabled = false,
  submitIcon,
  className,
  tone = "in",
}: VoucherFormActionsProps) {
  return (
    <div
      className={cn(
        "flex w-full flex-row items-center justify-between gap-2.5 border-t border-border/60 pt-3",
        className,
      )}
      dir="ltr"
    >
      <button
        type="button"
        onClick={onCancel}
        disabled={isSubmitting}
        className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3.5 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted active:scale-[0.98] disabled:opacity-50 cursor-pointer"
        dir="rtl"
      >
        <X className="size-3.5" aria-hidden />
        <span>{cancelLabel}</span>
      </button>

      <button
        type="submit"
        data-form-nav
        disabled={disabled || isSubmitting}
        className={cn(
          "inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-bold shadow-sm transition active:scale-[0.98] disabled:opacity-50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
          tone === "out"
            ? "bg-rose-600 text-white hover:bg-rose-700 focus-visible:ring-rose-500/40"
            : "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-primary/40",
        )}
        dir="rtl"
      >
        {isSubmitting ? (
          <Loader2 className="size-4 animate-spin shrink-0" aria-hidden />
        ) : (
          submitIcon
        )}
        <span className="truncate">
          {isSubmitting ? submittingLabel || submitLabel : submitLabel}
        </span>
      </button>
    </div>
  );
}

export interface VoucherListRowProps {
  /** Display number, already formatted (without the leading `#`). */
  number: string;
  /** Business date of the voucher. */
  businessDate?: string | null;
  /** Issue timestamp, used for the time part. */
  createdAt?: string | null;
  /** Party (customer / supplier / beneficiary) name. */
  partyName: string;
  /** Second line under the party (phone, description…). */
  partyHint?: React.ReactNode;
  /** Payment method chip, destination, status… shown under the number. */
  meta?: React.ReactNode;
  /** Formatted amount, sign included. */
  amount: string;
  amountLabel: string;
  /** Colour of the accent bar and the amount. */
  tone?: "in" | "out" | "neutral";
  /** Row actions (view, print, WhatsApp). Clicks never activate the row. */
  actions?: React.ReactNode;
  /** Optional slot beside the number (copy button, status badge). */
  numberAddon?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  "data-qa"?: string;
}

const LIST_TONE = {
  in: {
    bar: "bg-emerald-500",
    icon: "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    amount: "text-emerald-600 dark:text-emerald-400",
  },
  out: {
    bar: "bg-rose-500",
    icon: "border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400",
    amount: "text-foreground",
  },
  neutral: {
    bar: "bg-primary",
    icon: "border-primary/20 bg-primary/10 text-primary",
    amount: "text-foreground",
  },
} as const;

/**
 * Unified list-mode row for receipt and payment vouchers.
 *
 * The voucher registers used to offer a "list" toggle without a list renderer,
 * so switching to it showed an empty page. This row keeps the same reading
 * order as the table: number + date/time, party, method, amount, actions.
 */
export function VoucherListRow({
  number,
  businessDate,
  createdAt,
  partyName,
  partyHint,
  meta,
  amount,
  amountLabel,
  tone = "neutral",
  actions,
  numberAddon,
  icon,
  className,
  "data-qa": dataQa,
}: VoucherListRowProps) {
  const palette = LIST_TONE[tone];
  return (
    <div
      data-qa={dataQa}
      className={cn(
        "card-mullak group relative flex flex-col gap-2.5 rounded-2xl border p-3 transition-all duration-200 hover:border-primary/40 hover:shadow-md sm:px-4 md:flex-row md:items-center md:gap-4",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span aria-hidden className={cn("h-10 w-1 shrink-0 rounded-full", palette.bar)} />
        <span
          aria-hidden
          className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 text-xs font-bold text-muted-foreground"
        >
          {icon ?? partyName.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-[13px] font-semibold text-foreground">{partyName}</span>
            {partyHint ? (
              <span className="truncate text-[11px] text-muted-foreground">{partyHint}</span>
            ) : null}
          </div>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex items-center gap-0.5">
              <span className="font-mono text-xs font-bold text-primary">{number}</span>
              {numberAddon}
            </span>
            <VoucherDateStamp businessDate={businessDate} createdAt={createdAt} size="sm" />
          </div>
          {meta ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              {meta}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border/50 pt-2 md:border-t-0 md:pt-0">
        <div className="text-start md:text-end">
          <p className={cn("font-mono text-sm font-black tabular-nums", palette.amount)}>
            <span dir="ltr" className="[unicode-bidi:isolate]">
              {amount}
            </span>
          </p>
          <p className="text-[10px] text-muted-foreground">{amountLabel}</p>
        </div>
        {actions ? (
          <div className="flex items-center gap-0.5" onClick={(event) => event.stopPropagation()}>
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * ألوان المبالغ الموحّدة
 * - داخل (قبض/تحصيل): أخضر مع «+»
 * - خارج (صرف/مرتجع): أحمر مع «−»
 * - الأرصدة: عليه كاملاً → أحمر · عليه جزئياً (بعد سداد جزئي) → برتقالي
 *            له (رصيد دائن) → أخضر · مسدد بالكامل → أخضر هادئ
 * ──────────────────────────────────────────────────────────────────────────── */

export type AmountDirection = "in" | "out" | "neutral";

export const AMOUNT_TONE_CLASS: Record<AmountDirection, string> = {
  in: "text-emerald-600 dark:text-emerald-400",
  out: "text-rose-600 dark:text-rose-400",
  neutral: "text-foreground",
};

export function amountSign(direction: AmountDirection): string {
  return direction === "in" ? "+" : direction === "out" ? "−" : "";
}

export interface SignedAmountProps {
  /** النص المنسّق مسبقاً (مثل money(…)) بدون إشارة. */
  children: React.ReactNode;
  direction: AmountDirection;
  className?: string;
  /** بعض السجلات تعرض اتجاه اللون فقط دون علامة موجبة بجانب المبلغ. */
  showSign?: boolean;
}

/**
 * مبلغ ملوّن بإشارة + / − معزول اتجاهياً حتى تبقى الإشارة ملاصقة للرقم في
 * الواجهة العربية ولا تقفز إلى الطرف الآخر من الخلية.
 */
export function SignedAmount({
  children,
  direction,
  className,
  showSign = true,
}: SignedAmountProps) {
  return (
    <span
      dir="ltr"
      className={cn(
        "inline-block font-mono font-bold tabular-nums [unicode-bidi:isolate]",
        AMOUNT_TONE_CLASS[direction],
        className,
      )}
    >
      {showSign ? amountSign(direction) : null}
      {children}
    </span>
  );
}

export interface BalanceTone {
  className: string;
  label: string;
}

/**
 * لون ووصف الرصيد: موجب = عليه، سالب = له، صفر = مسدد.
 * `partial` يعني أن جزءاً سُدد وبقي جزء (يُعرض بالبرتقالي بدل الأحمر).
 */
export function balanceTone(
  value: number,
  options?: { partial?: boolean; isAr?: boolean },
): BalanceTone {
  const isAr = options?.isAr ?? true;
  if (!Number.isFinite(value) || Math.abs(value) < 0.005) {
    return {
      className: "text-emerald-600 dark:text-emerald-400",
      label: isAr ? "مسدد بالكامل" : "Settled",
    };
  }
  if (value < 0) {
    return {
      className: "text-emerald-600 dark:text-emerald-400",
      label: isAr ? "له (رصيد دائن)" : "Credit",
    };
  }
  if (options?.partial) {
    return {
      className: "text-amber-600 dark:text-amber-400",
      label: isAr ? "متبقي عليه" : "Outstanding",
    };
  }
  return {
    className: "text-rose-600 dark:text-rose-400",
    label: isAr ? "عليه" : "Due",
  };
}
