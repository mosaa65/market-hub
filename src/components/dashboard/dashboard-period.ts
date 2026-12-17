/**
 * حسابات الفترة الزمنية للوحة التحكم (يوم / أسبوع / شهر / سنة).
 * كل الحسابات بتوقيت المتصفح المحلي (يوم البداية 00:00 إلى بداية اليوم التالي).
 */
import { toSystemDigits } from "@/lib/format-preferences";

export type DashboardPeriodMode = "day" | "week" | "month" | "year";

export interface DashboardPeriodRange {
  mode: DashboardPeriodMode;
  /** تاريخ مرجعي داخل الفترة. */
  anchor: Date;
  /** بداية الفترة (شاملة). */
  start: Date;
  /** نهاية الفترة (غير شاملة). */
  end: Date;
  /** بداية الفترة السابقة المقارنة (شاملة). */
  prevStart: Date;
  /** نهاية الفترة السابقة (غير شاملة) = بداية الحالية. */
  prevEnd: Date;
  startIso: string;
  endIso: string;
  prevStartIso: string;
  prevEndIso: string;
  /** صيغة YYYY-MM-DD للفلاتر على أعمدة التاريخ. */
  startDay: string;
  endDay: string;
  prevStartDay: string;
  prevEndDay: string;
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

/** الأسبوع يبدأ السبت (نفس ترتيب تقويم اللوحة). */
export function startOfWeek(d: Date): Date {
  const base = startOfDay(d);
  const offset = (base.getDay() + 1) % 7; // Saturday -> 0
  return addDays(base, -offset);
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export function startOfYear(d: Date): Date {
  return new Date(d.getFullYear(), 0, 1);
}

export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getDashboardPeriod(mode: DashboardPeriodMode, anchor: Date): DashboardPeriodRange {
  let start: Date;
  let end: Date;
  switch (mode) {
    case "week":
      start = startOfWeek(anchor);
      end = addDays(start, 7);
      break;
    case "month":
      start = startOfMonth(anchor);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
      break;
    case "year":
      start = startOfYear(anchor);
      end = new Date(start.getFullYear() + 1, 0, 1);
      break;
    case "day":
    default:
      start = startOfDay(anchor);
      end = addDays(start, 1);
      break;
  }
  const span = end.getTime() - start.getTime();
  const prevStart = new Date(start.getTime() - span);
  const prevEnd = new Date(start.getTime());
  return {
    mode,
    anchor: startOfDay(anchor),
    start,
    end,
    prevStart,
    prevEnd,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    prevStartIso: prevStart.toISOString(),
    prevEndIso: prevEnd.toISOString(),
    startDay: dateKey(start),
    endDay: dateKey(addDays(end, -1)),
    prevStartDay: dateKey(prevStart),
    prevEndDay: dateKey(addDays(prevEnd, -1)),
  };
}

export function shiftAnchor(mode: DashboardPeriodMode, anchor: Date, delta: number): Date {
  const base = startOfDay(anchor);
  switch (mode) {
    case "week":
      return addDays(base, delta * 7);
    case "month":
      return new Date(base.getFullYear(), base.getMonth() + delta, 1);
    case "year":
      return new Date(base.getFullYear() + delta, 0, 1);
    case "day":
    default:
      return addDays(base, delta);
  }
}

const MONTHS_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];
const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const WEEKDAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function shortDay(d: Date, isAr: boolean): string {
  return isAr
    ? `${d.getDate()} ${MONTHS_AR[d.getMonth()]}`
    : `${d.getDate()} ${MONTHS_EN[d.getMonth()].slice(0, 3)}`;
}

/** عنوان الفترة المعروض في رأس التنقل. */
export function formatPeriodLabel(range: DashboardPeriodRange, isAr: boolean, now: Date): string {
  const { mode, start, anchor } = range;
  const today = startOfDay(now);
  const yesterday = addDays(today, -1);
  if (mode === "day") {
    const sameToday = dateKey(anchor) === dateKey(today);
    const sameYesterday = dateKey(anchor) === dateKey(yesterday);
    const weekday = isAr ? WEEKDAYS_AR[anchor.getDay()] : WEEKDAYS_EN[anchor.getDay()];
    const full = isAr
      ? `${weekday}، ${anchor.getDate()} ${MONTHS_AR[anchor.getMonth()]} ${anchor.getFullYear()}`
      : `${weekday}, ${anchor.getDate()} ${MONTHS_EN[anchor.getMonth()]} ${anchor.getFullYear()}`;
    if (sameToday) return `${isAr ? "اليوم" : "Today"} · ${full}`;
    if (sameYesterday) return `${isAr ? "أمس" : "Yesterday"} · ${full}`;
    return full;
  }
  if (mode === "week") {
    const last = addDays(start, 6);
    const span =
      start.getMonth() === last.getMonth()
        ? isAr
          ? `${start.getDate()} – ${last.getDate()} ${MONTHS_AR[start.getMonth()]} ${start.getFullYear()}`
          : `${start.getDate()} – ${last.getDate()} ${MONTHS_EN[start.getMonth()]} ${start.getFullYear()}`
        : `${shortDay(start, isAr)} – ${shortDay(last, isAr)} ${start.getFullYear()}`;
    return isAr ? `الأسبوع · ${span}` : `Week · ${span}`;
  }
  if (mode === "month") {
    return isAr
      ? `${MONTHS_AR[anchor.getMonth()]} ${anchor.getFullYear()}`
      : `${MONTHS_EN[anchor.getMonth()]} ${anchor.getFullYear()}`;
  }
  return String(anchor.getFullYear());
}

export function periodModeLabel(mode: DashboardPeriodMode, isAr: boolean): string {
  if (isAr) {
    return mode === "day" ? "يوم" : mode === "week" ? "أسبوع" : mode === "month" ? "شهر" : "سنة";
  }
  return mode === "day" ? "Day" : mode === "week" ? "Week" : mode === "month" ? "Month" : "Year";
}

/** التاريخ الميلادي بالعربية/الإنجليزية مع تطبيق نمط الأرقام العام. */
export function formatGregorianFull(d: Date, isAr: boolean): string {
  try {
    const s = new Intl.DateTimeFormat(isAr ? "ar" : "en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(d);
    return toSystemDigits(s);
  } catch {
    return formatPeriodLabel(getDashboardPeriod("day", d), isAr, new Date());
  }
}

/** التاريخ الهجري (أم القرى) — مع بديل آمن إن لم يدعمه المتصفح. */
export function formatHijri(d: Date, isAr: boolean): string {
  try {
    const s = new Intl.DateTimeFormat(
      isAr ? "ar-SA-u-ca-islamic-umalqura" : "en-SA-u-ca-islamic-umalqura",
      {
        day: "numeric",
        month: "long",
        year: "numeric",
      },
    ).format(d);
    return toSystemDigits(`${s} ${isAr ? "هـ" : "AH"}`);
  } catch {
    return "";
  }
}

/**
 * نسبة التغير مقابل الفترة السابقة.
 * - إن كانت القيمة السابقة صفرًا: لا توجد نسبة (null) ويُعرض "جديد" إن كانت الحالية > 0.
 */
export function computeTrend(
  current: number,
  previous: number,
): {
  pct: number | null;
  direction: "up" | "down" | "neutral";
  isPositive: boolean;
} {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) {
    return { pct: null, direction: "neutral", isPositive: true };
  }
  if (previous === 0) {
    return current > 0
      ? { pct: null, direction: "up", isPositive: true }
      : { pct: 0, direction: "neutral", isPositive: true };
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const rounded = Math.round(pct * 10) / 10;
  return {
    pct: rounded,
    direction: rounded > 0 ? "up" : rounded < 0 ? "down" : "neutral",
    isPositive: rounded >= 0,
  };
}
