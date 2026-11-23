import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { quietChipClass } from "@/components/ui/action-button";
import { formatFormalDate } from "@/lib/format-preferences";
import { todayKey } from "@/lib/time/business-date";
import { shiftDateKey } from "@/lib/accounting/daily-journal";

/**
 * DayNavigator — previous day / unified date field / next day / today.
 *
 * Wraps the system date field (`PosDatePicker`, the one used by POS and
 * invoices) so day-based registers get the same typing, calendar and quick
 * shortcuts, plus one-click stepping between days.
 */
export interface DayNavigatorProps {
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  label?: string;
  className?: string;
}

function weekday(value: string, isRtl: boolean): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return new Intl.DateTimeFormat(isRtl ? "ar" : "en", { weekday: "long" }).format(date);
}

export function DayNavigator({
  value,
  onChange,
  lang = "ar",
  label,
  className,
}: DayNavigatorProps) {
  const isRtl = lang.startsWith("ar");
  const today = todayKey();
  const isToday = value === today;
  // In RTL the "previous" arrow points right, matching reading direction.
  const PrevIcon = isRtl ? ChevronRight : ChevronLeft;
  const NextIcon = isRtl ? ChevronLeft : ChevronRight;
  const stepClass =
    "grid size-9 shrink-0 place-items-center rounded-full border border-border/80 bg-surface text-muted-foreground transition hover:border-primary/40 hover:text-primary active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40";

  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <button
        type="button"
        className={stepClass}
        onClick={() => onChange(shiftDateKey(value, -1))}
        aria-label={isRtl ? "اليوم السابق" : "Previous day"}
        title={isRtl ? "اليوم السابق" : "Previous day"}
      >
        <PrevIcon className="size-4" />
      </button>
      <PosDatePicker value={value} onChange={onChange} lang={lang} label={label} />
      <span className="flex flex-col leading-tight sm:hidden">
        <span className="font-mono text-xs font-bold text-foreground">
          {formatFormalDate(value, { isRtl })}
        </span>
        <span className="text-[10px] text-muted-foreground">{weekday(value, isRtl)}</span>
      </span>
      <button
        type="button"
        className={stepClass}
        onClick={() => onChange(shiftDateKey(value, 1))}
        aria-label={isRtl ? "اليوم التالي" : "Next day"}
        title={isRtl ? "اليوم التالي" : "Next day"}
      >
        <NextIcon className="size-4" />
      </button>
      <button
        type="button"
        onClick={() => onChange(today)}
        aria-pressed={isToday}
        className={quietChipClass(isToday, "h-9 px-3.5")}
      >
        {isRtl ? "اليوم" : "Today"}
      </button>
    </div>
  );
}
