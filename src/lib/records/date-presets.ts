/**
 * اختصارات الفترة الزمنية في مكوّن الفلترة الموحّد.
 *
 * نفس منطق اختصارات لوحة التحكم (DashboardPeriodNavigator):
 * اليوم · أمس · هذا الأسبوع · هذا الشهر · هذه السنة — وتُحسب الفترة
 * دائمًا لحظة الاستخدام، فاختيار «اليوم» المحفوظ يعني يوم فتح التطبيق
 * لا يوم الحفظ.
 */
import {
  addDays,
  getDashboardPeriod,
  startOfDay,
  type DashboardPeriodMode,
} from "@/components/dashboard/dashboard-period";

export type DatePreset = "today" | "yesterday" | "week" | "month" | "year";

export const DATE_PRESETS: DatePreset[] = ["today", "yesterday", "week", "month", "year"];

export function isDatePreset(value: unknown): value is DatePreset {
  return typeof value === "string" && (DATE_PRESETS as string[]).includes(value);
}

export function datePresetLabel(preset: DatePreset, isAr: boolean): string {
  switch (preset) {
    case "today":
      return isAr ? "اليوم" : "Today";
    case "yesterday":
      return isAr ? "أمس" : "Yesterday";
    case "week":
      return isAr ? "هذا الأسبوع" : "This week";
    case "month":
      return isAr ? "هذا الشهر" : "This month";
    case "year":
      return isAr ? "هذه السنة" : "This year";
  }
}

/** وضع لوحة التحكم المقابل للاختصار (لمزامنة منتقي الفترة في الكشوفات). */
export function datePresetMode(preset: DatePreset): DashboardPeriodMode {
  if (preset === "today" || preset === "yesterday") return "day";
  return preset;
}

/** يحوّل الاختصار إلى فترة شاملة بصيغة YYYY-MM-DD. */
export function resolveDatePreset(
  preset: DatePreset,
  now: Date = new Date(),
): { from: string; to: string; preset: DatePreset } {
  const today = startOfDay(now);
  const anchor = preset === "yesterday" ? addDays(today, -1) : today;
  const range = getDashboardPeriod(datePresetMode(preset), anchor);
  return { from: range.startDay, to: range.endDay, preset };
}

/** هل الفترة {from,to} مطابقة لاختصار ما اليوم؟ يُرجع الاختصار أو null. */
export function matchDatePreset(
  from: string | undefined,
  to: string | undefined,
  now: Date = new Date(),
): DatePreset | null {
  if (!from || !to) return null;
  for (const preset of DATE_PRESETS) {
    const range = resolveDatePreset(preset, now);
    if (range.from === from && range.to === to) return preset;
  }
  return null;
}
