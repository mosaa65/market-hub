/** منطق مدى التاريخ المشترك لفلاتر السجلات (قيم YYYY-MM-DD شاملة الطرفين). */
import { toSystemDigits } from "@/lib/format-preferences";
import {
  type DashboardPeriodMode,
  formatPeriodLabel,
  getDashboardPeriod,
  startOfDay,
} from "@/components/dashboard/dashboard-period";

export interface DateRangeValue {
  from?: string;
  to?: string;
}

const MODES: DashboardPeriodMode[] = ["day", "week", "month", "year"];

export function parseDay(value?: string): Date | null {
  if (!value) return null;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Which whole period (if any) the range covers exactly. */
export function matchPeriod(
  value: DateRangeValue,
): { mode: DashboardPeriodMode; anchor: Date } | null {
  const from = parseDay(value.from);
  if (!from || !value.to) return null;
  for (const mode of MODES) {
    const range = getDashboardPeriod(mode, from);
    if (range.startDay === value.from && range.endDay === value.to) return { mode, anchor: from };
  }
  return null;
}

export function inclusiveDays(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000) + 1;
}

function shortDate(value: string, isAr: boolean): string {
  const date = parseDay(value);
  if (!date) return value;
  try {
    return toSystemDigits(
      new Intl.DateTimeFormat(isAr ? "ar" : "en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date),
    );
  } catch {
    return value;
  }
}

/** Human summary of a range value, shared by the sheet and active-filter chips. */
export function describeDateRange(value: DateRangeValue | undefined, lang: string): string {
  const isAr = lang.startsWith("ar");
  if (!value || (!value.from && !value.to)) return isAr ? "كل التواريخ" : "All dates";
  const period = matchPeriod(value);
  if (period)
    return formatPeriodLabel(getDashboardPeriod(period.mode, period.anchor), isAr, new Date());
  if (value.from && value.to) {
    return value.from === value.to
      ? shortDate(value.from, isAr)
      : `${shortDate(value.from, isAr)} ← ${shortDate(value.to, isAr)}`;
  }
  if (value.from) return `${isAr ? "منذ" : "Since"} ${shortDate(value.from, isAr)}`;
  return `${isAr ? "حتى" : "Until"} ${shortDate(value.to!, isAr)}`;
}
