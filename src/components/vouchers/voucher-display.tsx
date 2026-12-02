"use client";

import * as React from "react";
import { Calendar, Clock, Loader2, X } from "lucide-react";
import { formatFormalDateTime } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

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
        disabled={disabled || isSubmitting}
        className="inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs sm:text-sm font-bold text-primary-foreground shadow-sm transition hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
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
