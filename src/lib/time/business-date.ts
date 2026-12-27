/**
 * التواريخ التشغيلية — مصدر واحد للتاريخ المحلي للمنشأة.
 *
 * ⚠️ القاعدة: لا تستخدم `new Date().toISOString().slice(0, 10)` كتاريخ مستند.
 *
 * `toISOString()` يحوّل إلى UTC. منشأتنا تعمل بتوقيت Asia/Aden (UTC+3)، فبين
 * منتصف الليل والثالثة صباحًا يعيد UTC **تاريخ الأمس** — فيُسجَّل تحصيل اليوم
 * بتاريخ الغد/الأمس، ويختلف ترتيب الحركات في كشف الحساب عن وقوعها الفعلي،
 * وقد تقع في فترة مالية مختلفة.
 *
 * استخدم:
 *   todayKey()        تاريخ معاملة يُرسل للخادم (YYYY-MM-DD)
 *   toDateKey(date)   نفس الصيغة لأي تاريخ
 *   nowIso()          لحظة كاملة (ISO) عند الحاجة للوقت الفعلي
 *   dateOnlyIso(ymd)  تحويل تاريخ بلا وقت إلى ISO ثابت عند العرض
 */

/** المنطقة الزمنية المحاسبية للنظام — مطابقة لـ business_timezone() في قاعدة البيانات. */
const BUSINESS_TIME_ZONE = "Asia/Aden";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * مفتاح اليوم (YYYY-MM-DD) بالتوقيت المحلي للجهاز — وهو توقيت المنشأة عمليًا.
 * لا يمرّ عبر UTC، فلا يزحف يومًا عند الطرفين.
 */
export function toDateKey(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** تاريخ اليوم للاستخدام في نماذج المستندات. */
export function todayKey(): string {
  return toDateKey(new Date());
}

/** لحظة كاملة بالـ ISO — للطوابع الزمنية، لا لتواريخ المستندات. */
function nowIso(): string {
  return new Date().toISOString();
}

/**
 * تاريخ بلا وقت (YYYY-MM-DD) → ISO عند منتصف الليل UTC.
 * يُستخدم للعرض فقط: يمنع انزياح اليوم الذي يحدث عند تمرير تاريخ مجرّد
 * إلى منسّق يتعامل معه كطابع زمني ويحوّله إلى التوقيت المحلي.
 */
export function dateOnlyIso(value: string | null | undefined): string {
  if (!value) return "";
  const key = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? "";
  return key ? `${key}T00:00:00Z` : value;
}

/** هل التاريخ المجرّد قبل اليوم التشغيلي؟ */
export function isPastDay(value: string | null | undefined): boolean {
  if (!value) return false;
  const key = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? "";
  return key !== "" && key < todayKey();
}

/**
 * تنسيق الطابع الزمني للمنشأة (Asia/Aden = UTC+3) بدون تحويلات زمنية مزدوجة.
 * الصيغة الموحدة للتقارير والطباعة والتصدير: DD/MM/YYYY - HH:MM:SS ص/م
 * مع الحفاظ على التوقيت الأصلي المخزن (ISO) للفرز والتصفية.
 */
export function formatBusinessDateTime(
  value: string | Date | null | undefined,
  options?: { includeSeconds?: boolean; isRtl?: boolean },
): { date: string; time: string; full: string } {
  if (!value) return { date: "—", time: "", full: "—" };
  const raw = typeof value === "string" ? value.trim() : "";
  const dateOnlyMatch = raw ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  if (dateOnlyMatch) {
    const date = `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`;
    return { date, time: "", full: date };
  }
  const d = typeof value === "string" ? new Date(raw) : value;
  if (Number.isNaN(d.getTime())) return { date: "—", time: "", full: "—" };

  const includeSeconds = options?.includeSeconds !== false;
  const isArabic = options?.isRtl !== false;

  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);

  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;

  const day = map.day ?? "01";
  const month = map.month ?? "01";
  const year = map.year ?? "1970";
  const hour24 = Number(map.hour ?? "0") % 24;
  const minute = map.minute ?? "00";
  const second = map.second ?? "00";
  const isPm = hour24 >= 12;
  const hour12 = String(hour24 % 12 || 12).padStart(2, "0");
  const period = isArabic ? (isPm ? "م" : "ص") : isPm ? "PM" : "AM";

  const date = `${day}/${month}/${year}`;
  const time = includeSeconds
    ? `${hour12}:${minute}:${second} ${period}`
    : `${hour12}:${minute} ${period}`;
  return { date, time, full: `${date} - ${time}` };
}

export { BUSINESS_TIME_ZONE };
