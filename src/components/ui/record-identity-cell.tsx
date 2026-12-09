import * as React from "react";
import { Check, Clock, Copy } from "lucide-react";
import { toast } from "@/components/ui/sonner";

import { cn } from "@/lib/utils";
import { formatFormalDate, formatFormalDateTime } from "@/lib/format-preferences";

/**
 * RecordIdentityCell — the compact "who is this record" column.
 *
 * One cell carries the document number (copyable) on the first line and the
 * document date • posting time on the second, so a record table does not spend
 * three columns on what the eye reads as one identity.
 *
 * `date` is the document/accounting date (YYYY-MM-DD) and `timestamp` the
 * moment it was recorded. When they fall on different days (a back-dated
 * entry) the recorded day is shown too, so a late posting is never hidden.
 */
export interface RecordIdentityCellProps {
  number: string;
  /** Document date, YYYY-MM-DD. Falls back to the timestamp's day. */
  date?: string | null;
  /** Recorded-at timestamp (ISO). Supplies the time. */
  timestamp?: string | null;
  isRtl?: boolean;
  /** Extra badge after the number (e.g. a draft marker). */
  badge?: React.ReactNode;
  /** Disable the copy affordance (print previews, read-only contexts). */
  copyable?: boolean;
  className?: string;
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function RecordIdentityCell({
  number,
  date,
  timestamp,
  isRtl = true,
  badge,
  copyable = true,
  className,
}: RecordIdentityCellProps) {
  const [copied, setCopied] = React.useState(false);
  const stamp = timestamp ? formatFormalDateTime(timestamp, { showTime: true, isRtl }) : null;
  const dayLabel = date ? formatFormalDate(date, { isRtl }) : (stamp?.date ?? "—");
  const recordedOtherDay = Boolean(date && timestamp && localDayKey(timestamp) !== date);

  const copy = async (event: React.MouseEvent) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(number);
      setCopied(true);
      toast.success(isRtl ? `تم نسخ ${number}` : `Copied ${number}`);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(isRtl ? "تعذر النسخ" : "Could not copy");
    }
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5 py-0.5", className)}>
      <div className="flex min-w-0 items-center gap-1.5">
        {copyable ? (
          <button
            type="button"
            onClick={copy}
            className="group/copy inline-flex min-w-0 items-center gap-1 rounded-md font-mono text-xs font-bold text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            title={isRtl ? "نسخ الرقم" : "Copy number"}
            aria-label={isRtl ? `نسخ الرقم ${number}` : `Copy number ${number}`}
          >
            <span className="truncate" dir="ltr">
              {number}
            </span>
            {copied ? (
              <Check className="size-3 shrink-0 text-success" aria-hidden />
            ) : (
              <Copy
                className="size-3 shrink-0 opacity-0 transition-opacity group-hover/copy:opacity-60 group-focus-visible/copy:opacity-60"
                aria-hidden
              />
            )}
          </button>
        ) : (
          <span className="truncate font-mono text-xs font-bold text-primary" dir="ltr">
            {number}
          </span>
        )}
        {badge}
      </div>
      <div className="flex items-center gap-1 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
        <span className="text-foreground/75">{dayLabel}</span>
        {stamp?.time ? (
          <>
            <span className="text-border" aria-hidden>
              •
            </span>
            <Clock className="size-2.5 opacity-70" aria-hidden />
            <span>{stamp.time}</span>
          </>
        ) : null}
        {recordedOtherDay ? (
          <span
            className="ms-1 rounded-full bg-tone-warning px-1.5 text-[10px] text-tone-warning-fg"
            title={isRtl ? `سُجّل بتاريخ ${stamp?.date}` : `Recorded on ${stamp?.date}`}
          >
            {isRtl ? "مؤرَّخ" : "Dated"}
          </span>
        ) : null}
      </div>
    </div>
  );
}
