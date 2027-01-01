/**
 * التوقيت التشغيلي الموحّد للباك إند — مطابق لـ public.business_timezone() في القاعدة (Asia/Aden, UTC+3).
 *
 * القواعد:
 * 1) لا تستخدم `new Date().toISOString().slice(0, 10)` لتحديد تاريخ اليوم؛ فهو يعيد تاريخ UTC
 *    ويزحف يوماً للخلف بين منتصف الليل والثالثة صباحاً بتوقيت اليمن/السعودية.
 * 2) لا تمرّر تاريخاً مجرداً `YYYY-MM-DD` مباشرة إلى `::timestamptz`؛ لأن PostgreSQL (بمنطقة UTC)
 *    يفسّره كمنتصف ليل UTC (`00:00Z`)، فيظهر للمستخدم عند `03:00 ص`.
 */
export const BUSINESS_TIME_ZONE = "Asia/Aden";
export const BUSINESS_UTC_OFFSET = "+03:00";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const NAIVE_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

const ymdFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** تاريخ أي لحظة بصيغة YYYY-MM-DD بتوقيت المنشأة (Asia/Aden). */
export function businessDateKey(date: Date = new Date()): string {
  const parts = ymdFormatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/** تاريخ اليوم التشغيلي بصيغة YYYY-MM-DD بتوقيت المنشأة (Asia/Aden). */
export function businessTodayKey(now: Date = new Date()): string {
  return businessDateKey(now);
}

/**
 * يحوّل تاريخ مستند قادم من الواجهة إلى طابع زمني صالح للإدراج في عمود `timestamptz`:
 * - إن كان فارغاً: اللحظة الفعلية الحالية (`now.toISOString()`).
 * - إن كان تاريخاً مجرداً `YYYY-MM-DD` ويساوي اليوم التشغيلي: اللحظة الفعلية الحالية.
 * - إن كان تاريخاً مجرداً `YYYY-MM-DD` ليوم سابق/مستقبلي: منتصف ليل ذلك اليوم بتوقيت المنشأة (`T00:00:00+03:00`).
 * - إن كان تاريخاً ووقتاً بلا منطقة زمنية: يُلحَق به إزاحة المنشأة (`+03:00`).
 * - إن كان طابعاً زمنياً كاملاً بمنطقة زمنية: يُمرّر كما هو.
 */
export function resolveBusinessTimestamp(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    return now.toISOString();
  }
  if (DATE_ONLY_RE.test(trimmed)) {
    if (trimmed === businessTodayKey(now)) {
      return now.toISOString();
    }
    return `${trimmed}T00:00:00${BUSINESS_UTC_OFFSET}`;
  }
  if (NAIVE_DATETIME_RE.test(trimmed)) {
    return `${trimmed.replace(" ", "T")}${BUSINESS_UTC_OFFSET}`;
  }
  return trimmed;
}

/**
 * يستخلص تاريخ اليوم التشغيلي (YYYY-MM-DD) لعمود `date` مثل `invoice_date`.
 */
export function resolveBusinessDate(
  value: string | null | undefined,
  now: Date = new Date(),
): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    return businessTodayKey(now);
  }
  if (DATE_ONLY_RE.test(trimmed)) {
    return trimmed;
  }
  if (NAIVE_DATETIME_RE.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return businessDateKey(parsed);
  }
  return businessTodayKey(now);
}
