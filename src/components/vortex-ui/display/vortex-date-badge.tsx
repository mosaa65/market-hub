"use client";

import * as React from "react";
import { Calendar, Clock } from "lucide-react";
import { formatFormalDateTime } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

export interface VortexDateBadgeProps {
  date: string | Date;
  size?: "sm" | "md" | "lg";
  showWeekday?: boolean;
  showTime?: boolean;
  variant?: "default" | "subtle" | "outline" | "formal" | "minimal" | string;
  className?: string;
}

export function VortexDateBadge({
  date,
  size = "md",
  showWeekday: _showWeekday = false,
  showTime = true,
  variant = "formal",
  className,
}: VortexDateBadgeProps) {
  const { date: dateStr, time: timeStr } = formatFormalDateTime(date, { showTime });
  const hasTime = Boolean(showTime && timeStr && timeStr !== "—");

  // Formal/subtle fast official view (date + time)
  if (variant === "formal" || variant === "subtle" || variant === "minimal") {
    return (
      <div
        className={cn(
          "inline-flex items-center gap-1.5 font-mono text-muted-foreground whitespace-nowrap select-none",
          size === "sm" ? "text-[11px]" : size === "lg" ? "text-sm" : "text-xs",
          className,
        )}
      >
        <span className="inline-flex items-center gap-1 text-foreground/80 font-medium">
          <Calendar className="size-3 text-muted-foreground shrink-0 opacity-70" />
          <span>{dateStr}</span>
        </span>
        {hasTime && (
          <>
            <span className="text-border shrink-0 select-none">•</span>
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <Clock className="size-2.5 text-muted-foreground shrink-0 opacity-70" />
              <span>{timeStr}</span>
            </span>
          </>
        )}
      </div>
    );
  }

  // Boxed official badge (also strictly numeric YYYY/MM/DD without abbreviated text)
  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-surface-2/40 px-2.5 py-1 font-mono text-xs whitespace-nowrap shadow-xs select-none",
        size === "sm" && "px-2 py-0.5 text-[11px]",
        size === "lg" && "px-3.5 py-1.5 text-sm",
        className,
      )}
    >
      <Calendar className="size-3 text-primary shrink-0" />
      <span className="text-foreground font-bold">{dateStr}</span>
      {hasTime && (
        <span className="text-muted-foreground text-[10px] border-s border-border ps-1.5 ms-0.5">
          {timeStr}
        </span>
      )}
    </div>
  );
}
