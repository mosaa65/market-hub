"use client";

export type DigitStyle = "latin" | "arabic";

const DIGIT_PREFERENCE_KEY = "vortex_digit_preference";

export function getDigitPreference(): DigitStyle {
  if (typeof window === "undefined") return "latin";
  return (localStorage.getItem(DIGIT_PREFERENCE_KEY) as DigitStyle) || "latin";
}

export function setDigitPreference(style: DigitStyle): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(DIGIT_PREFERENCE_KEY, style);
  window.dispatchEvent(new Event("vortex_digit_preference_changed"));
}

export function toSystemDigits(input: number | string, forceStyle?: DigitStyle): string {
  const style = forceStyle || getDigitPreference();
  const str = String(input);
  if (style !== "arabic") return str;

  const arabicDigits = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  return str.replace(/[0-9]/g, (w) => arabicDigits[+w]);
}

/**
 * رقم نسخة المستند (سند/فاتورة) بصيغة v1، v2، v3…
 * النسخة الأصلية دائماً 1، وكل تعديل (مالي أو وصفي) يرفعها بمرة واحدة،
 * ولا تنقص أبداً. أي قيمة ناقصة أو غير رقمية تُقرأ كالنسخة الأصلية.
 */
export function formatRevisionVersion(revision: number | string | null | undefined): string {
  const parsed = Math.floor(Number(revision));
  const safe = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
  return `v${toSystemDigits(safe)}`;
}

/** هل للمبلغ كسر عشري حقيقي بعد التقريب لخانتين؟ (5000 → لا، 12.5 → نعم) */
export function hasRealFraction(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return Math.round(Math.abs(value) * 100) % 100 !== 0;
}

export function formatSystemNumber(
  value: number | string,
  options?: { decimals?: number; currency?: string },
): string {
  const num = typeof value === "string" ? parseFloat(value) || 0 : value;
  // لا تُعرض أصفار عشرية وهمية (5,000.00): الكسور تظهر فقط إذا كانت حقيقية.
  const decimals = options?.decimals ?? (hasRealFraction(num) ? 2 : 0);
  const formatted = num.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  const converted = toSystemDigits(formatted);
  if (options?.currency) {
    return `${converted} ${options.currency}`;
  }
  return converted;
}

const ARABIC_MONTHS = [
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

const ARABIC_DAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

export function formatLuxuryDate(
  dateInput: string | Date,
  options?: { showDayName?: boolean; showYear?: boolean },
): { day: string; month: string; year: string; weekday: string; full: string } {
  const rawText = typeof dateInput === "string" ? dateInput.trim() : "";
  const dateOnlyMatch = rawText ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawText) : null;
  const d = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : typeof dateInput === "string"
      ? new Date(dateInput)
      : dateInput;
  if (isNaN(d.getTime())) {
    return { day: "--", month: "--", year: "----", weekday: "--", full: "--" };
  }

  const dayStr = toSystemDigits(d.getDate());
  const monthStr = ARABIC_MONTHS[d.getMonth()];
  const yearStr = toSystemDigits(d.getFullYear());
  const weekdayStr = ARABIC_DAYS[d.getDay()];

  let full = `${dayStr} ${monthStr}`;
  if (options?.showYear !== false) full += ` ${yearStr}`;
  if (options?.showDayName) full = `${weekdayStr}، ${full}`;

  return {
    day: dayStr,
    month: monthStr,
    year: yearStr,
    weekday: weekdayStr,
    full,
  };
}

export function formatFormalDateTime(
  dateInput: string | Date | null | undefined,
  options?: { showTime?: boolean; forceStyle?: DigitStyle; isRtl?: boolean },
): { date: string; time: string; full: string } {
  if (!dateInput) return { date: "—", time: "", full: "—" };

  const rawText = typeof dateInput === "string" ? dateInput.trim() : "";
  const dateOnlyMatch = rawText ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawText) : null;
  const d = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : typeof dateInput === "string"
      ? new Date(dateInput)
      : dateInput;

  if (isNaN(d.getTime())) return { date: "—", time: "", full: "—" };

  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const yyyy = d.getFullYear();
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());

  const hasTime = !dateOnlyMatch;
  const includeTime = options?.showTime !== false && hasTime;

  let hours = d.getHours();
  const minutes = pad(d.getMinutes());
  const isPm = hours >= 12;
  const isArabic = options?.isRtl !== false;
  const period = isArabic ? (isPm ? "م" : "ص") : isPm ? "PM" : "AM";
  hours = hours % 12 || 12;
  const hh = pad(hours);

  const style = options?.forceStyle;
  const dateStr = `${yyyy}/${mm}/${dd}`;
  const timeStr = includeTime ? `${hh}:${minutes} ${period}` : "";
  const full = includeTime ? `${dateStr}  ${timeStr}` : dateStr;

  return {
    date: toSystemDigits(dateStr, style),
    time: timeStr ? toSystemDigits(timeStr, style) : "",
    full: toSystemDigits(full, style),
  };
}

export function formatFormalDate(
  dateInput: string | Date | null | undefined,
  options?: { forceStyle?: DigitStyle; isRtl?: boolean },
): string {
  return formatFormalDateTime(dateInput, { ...options, showTime: false }).date;
}
