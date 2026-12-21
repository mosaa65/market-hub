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

/**
 * أقصى منازل عشرية للمبالغ وأسعار/تكاليف الوحدة — مطابقة لدقة التخزين في قاعدة
 * البيانات (numeric(24,9) لتكاليف الوحدة و numeric(28,9) لقيم المخزون).
 * التحويل بين الوحدات والمتوسط المرجح ينتجان كسورًا دقيقة؛ قصّها لمنزلتين عند
 * العرض أو الإدخال يُظهر أرباحًا أو خسائر وهمية.
 */
export const MONEY_MAX_DECIMALS = 9;

/**
 * يزيل ضجيج الفاصلة العائمة (0.1 + 0.2 = 0.30000000000000004) ويقرّب لدقة التخزين،
 * دون أن يقص الكسور الحقيقية. للعرض فقط — لا يُستخدم لإعادة الحفظ.
 */
export function cleanAmount(value: number, maxDecimals = MONEY_MAX_DECIMALS): number {
  if (!Number.isFinite(value)) return 0;
  const precise = Number(value.toPrecision(15));
  return Number(precise.toFixed(maxDecimals));
}

/** عدد المنازل العشرية الحقيقية في المبلغ (بعد إزالة الأصفار الزائدة)، بحد أقصى 9. */
export function amountFractionDigits(value: number, maxDecimals = MONEY_MAX_DECIMALS): number {
  const clean = cleanAmount(value, maxDecimals);
  if (Number.isInteger(clean)) return 0;
  const fixed = Math.abs(clean).toFixed(maxDecimals).replace(/0+$/, "");
  const point = fixed.indexOf(".");
  return point < 0 ? 0 : fixed.length - point - 1;
}

/** هل للمبلغ كسر عشري حقيقي؟ (5000 → لا، 12.5 → نعم، 2000.34568 → نعم) */
export function hasRealFraction(value: number): boolean {
  return amountFractionDigits(value) > 0;
}

/**
 * التنسيق الموحد لأرقام المبالغ (بدون رمز عملة ولا تحويل نمط الأرقام):
 * - الرقم الصحيح بلا منازل: 2000 → "2,000"
 * - الكسر يظهر بقيمته الحقيقية حتى 9 منازل: 2000.34568 → "2,000.34568"
 * - الكسر القصير يُكمل لمنزلتين كعرض نقدي: 12.5 → "12.50"
 */
export function formatAmountNumber(
  value: number | string | null | undefined,
  options?: { locale?: string; grouping?: boolean; maxDecimals?: number; minDecimals?: number },
): string {
  const raw = typeof value === "string" ? Number(value) : Number(value ?? 0);
  const maxDecimals = options?.maxDecimals ?? MONEY_MAX_DECIMALS;
  const clean = cleanAmount(Number.isFinite(raw) ? raw : 0, maxDecimals);
  const digits = amountFractionDigits(clean, maxDecimals);
  const minDecimals = Math.min(digits > 0 ? (options?.minDecimals ?? 2) : 0, maxDecimals);
  return new Intl.NumberFormat(options?.locale ?? "en-US", {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: Math.max(minDecimals, digits),
    useGrouping: options?.grouping ?? true,
  }).format(clean === 0 ? 0 : clean);
}

export function formatSystemNumber(
  value: number | string,
  options?: { decimals?: number; currency?: string },
): string {
  const num = typeof value === "string" ? parseFloat(value) || 0 : value;
  // لا تُعرض أصفار عشرية وهمية (5,000.00): الكسور تظهر فقط إذا كانت حقيقية،
  // وبقيمتها الكاملة حتى 9 منازل (2,000.34568).
  const formatted =
    options?.decimals != null
      ? num.toLocaleString("en-US", {
          minimumFractionDigits: options.decimals,
          maximumFractionDigits: options.decimals,
        })
      : formatAmountNumber(num);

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

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/**
 * يختصر الكسر العشري داخل نص رقمي منسّق إلى منزلة واحدة (افتراضيًا) للعرض في
 * المساحات الضيقة مثل بطاقات الملخصات. يقبل الأرقام اللاتينية والعربية والفواصل
 * (`,` `٬` للآلاف و`.` `٫` للعشري) ويحافظ على نمط الأرقام وأي نص حول الرقم
 * (رمز العملة، النسبة…).
 *
 * لا يغيّر النص إن لم يكن فيه كسر أطول من المنازل المطلوبة.
 * أمثلة: "2,000.34568" → "2,000.3" · "104,525.0416" → "104,525.0" · "١٢٬٥٠٠٫٧٥" → "١٢٬٥٠٠٫٨" · "1,250" → "1,250"
 *
 * للعرض فقط — القيمة الكاملة تبقى في التلميح وفي البيانات.
 */
export function compactAmountText(text: string, decimals = 1): string {
  if (!text) return text;
  const usesArabicDigits = /[٠-٩]/.test(text);
  const latin = text
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/٫/g, ".")
    .replace(/٬/g, ",");
  const match = latin.match(/(-?)(\d{1,3}(?:,\d{3})+|\d+)\.(\d+)/);
  if (!match || match[3].length <= decimals) return text;

  const [whole, sign, intPart, fraction] = match;
  const numeric = Number(`${intPart.replace(/,/g, "")}.${fraction}`);
  if (!Number.isFinite(numeric)) return text;
  const grouped = intPart.includes(",");
  let rounded = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: grouped,
  }).format(numeric);
  if (sign && Number(rounded.replace(/,/g, "")) !== 0) rounded = `-${rounded}`;

  const start = match.index ?? 0;
  let result = latin.slice(0, start) + rounded + latin.slice(start + whole.length);
  if (usesArabicDigits) {
    result = result
      .replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)])
      .replace(/(?<=[٠-٩])\.(?=[٠-٩])/g, "٫")
      .replace(/(?<=[٠-٩]),(?=[٠-٩])/g, "٬");
  }
  return result;
}
