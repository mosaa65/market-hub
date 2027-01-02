/**
 * فترة التقرير وفترة المقارنة — منطق صِرف بلا واجهة.
 *
 * كل التواريخ بصيغة YYYY-MM-DD (يوم المنشأة)، والفترة شاملة لطرفيها. حدود
 * الساعات بتوقيت المنشأة تُحسب في الخادم (`resolveDateRangeBoundaries`)، فهنا
 * نتعامل مع أيام فقط ولا نمرّ عبر UTC إطلاقًا.
 *
 * قواعد «الفترة السابقة» كما في أنظمة ERP:
 *  - شهر كامل أو جزء منه يبدأ من أول الشهر ← نفس الأيام من الشهر السابق
 *    (1–20 ديسمبر ← 1–20 نوفمبر، وكامل فبراير ← كامل يناير).
 *  - سنة أو جزء منها يبدأ من 1 يناير ← نفس الأيام من السنة السابقة.
 *  - أي فترة أخرى ← فترة بنفس عدد الأيام تنتهي في اليوم السابق لبدايتها.
 * و«نفس الفترة من العام الماضي» تزيح الطرفين سنة واحدة، مع قصّ 29 فبراير.
 */

export type ReportCompareMode = "none" | "previous" | "last_year" | "custom";

export const REPORT_COMPARE_MODES: ReportCompareMode[] = ["none", "previous", "last_year", "custom"];

export interface DayRange {
  from: string;
  to: string;
}

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

interface Ymd {
  y: number;
  m: number; // 1..12
  d: number;
}

function parse(day: string): Ymd | null {
  const match = DAY_RE.exec(day ?? "");
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null;
  return { y, m, d };
}

function format({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** رقم اليوم منذ 1970 — حساب أيام صحيح بلا أي منطقة زمنية. */
function toSerial({ y, m, d }: Ymd): number {
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

function fromSerial(serial: number): Ymd {
  const date = new Date(serial * 86_400_000);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

function clampDay(y: number, m: number, d: number): Ymd {
  return { y, m, d: Math.min(d, daysInMonth(y, m)) };
}

export function isValidDay(day: string | undefined | null): day is string {
  return Boolean(day && parse(day));
}

/** عدد أيام الفترة شاملة طرفيها، أو null إن كانت غير صالحة. */
export function rangeLengthInDays(range: DayRange): number | null {
  const from = parse(range.from);
  const to = parse(range.to);
  if (!from || !to) return null;
  const length = toSerial(to) - toSerial(from) + 1;
  return length > 0 ? length : null;
}

function shiftMonths(day: Ymd, delta: number): Ymd {
  const index = day.y * 12 + (day.m - 1) + delta;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return clampDay(y, m, day.d);
}

/** فترة المقارنة لفترة التقرير، أو null حين لا مقارنة أو لا فترة محددة. */
export function resolveComparePeriod(
  range: Partial<DayRange> | null | undefined,
  mode: ReportCompareMode,
  customRange?: Partial<DayRange> | null,
): DayRange | null {
  if (mode === "custom") {
    if (!customRange?.from || !customRange?.to) return null;
    const cFrom = parse(customRange.from);
    const cTo = parse(customRange.to);
    if (!cFrom || !cTo || toSerial(cTo) < toSerial(cFrom)) return null;
    return { from: format(cFrom), to: format(cTo) };
  }
  if (mode === "none" || !range?.from || !range?.to) return null;
  const from = parse(range.from);
  const to = parse(range.to);
  if (!from || !to || toSerial(to) < toSerial(from)) return null;

  if (mode === "last_year") {
    return {
      from: format(clampDay(from.y - 1, from.m, from.d)),
      to: format(clampDay(to.y - 1, to.m, to.d)),
    };
  }

  // شهر (أو جزء منه، أكثر من يوم) يبدأ من أول الشهر وينتهي في نفس الشهر.
  if (from.d === 1 && to.y === from.y && to.m === from.m && to.d > 1) {
    const prevFrom = shiftMonths(from, -1);
    const isFullMonth = to.d === daysInMonth(to.y, to.m);
    const prevTo = isFullMonth
      ? { y: prevFrom.y, m: prevFrom.m, d: daysInMonth(prevFrom.y, prevFrom.m) }
      : clampDay(prevFrom.y, prevFrom.m, to.d);
    return { from: format(prevFrom), to: format(prevTo) };
  }

  // سنة (أو جزء منها) تبدأ من 1 يناير وتمتد لأكثر من شهر في نفس السنة.
  if (from.m === 1 && from.d === 1 && to.y === from.y && to.m > 1) {
    return {
      from: format({ y: from.y - 1, m: 1, d: 1 }),
      to: format(clampDay(to.y - 1, to.m, to.d)),
    };
  }

  // أي مدى آخر: نفس عدد الأيام، منتهيًا في اليوم السابق للبداية.
  const length = toSerial(to) - toSerial(from) + 1;
  const prevToSerial = toSerial(from) - 1;
  return {
    from: format(fromSerial(prevToSerial - length + 1)),
    to: format(fromSerial(prevToSerial)),
  };
}

export function compareModeLabel(mode: ReportCompareMode, isAr = true): string {
  switch (mode) {
    case "previous":
      return isAr ? "الفترة السابقة" : "Previous period";
    case "last_year":
      return isAr ? "نفس الفترة من العام الماضي" : "Same period last year";
    case "custom":
      return isAr ? "فترة مخصصة" : "Custom period";
    default:
      return isAr ? "بدون مقارنة" : "No comparison";
  }
}

export function isCompareMode(value: unknown): value is ReportCompareMode {
  return value === "none" || value === "previous" || value === "last_year" || value === "custom";
}
