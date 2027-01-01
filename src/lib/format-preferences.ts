"use client";

import { getDisplayDecimals } from "./number-format-settings";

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
 * التنسيق الموحد لأرقام المبالغ (بدون رمز عملة ولا تحويل نمط الأرقام).
 *
 * المنازل المعروضة = «الحد الأقصى» من إعداد الدقة المركزي (الفواتير والعملات)،
 * بلا أصفار وهمية أبدًا. مثال بإعداد منزلتين:
 *   1500 → "1,500" · 1500.50 → "1,500.5" · 1500.75 → "1,500.75" · 1500.5678 → "1,500.57"
 *
 * للعرض فقط: القيمة المخزنة لا تتغير، ولا يُعاد إدخال الناتج في أي حساب.
 * `maxDecimals` يتجاوز الإعداد لحالات خاصة (كميات 3 منازل، أسعار صرف…).
 * `currency` يحدد العملة عند تفعيل «منازل حسب العملة».
 */
export function formatAmountNumber(
  value: number | string | null | undefined,
  options?: {
    locale?: string;
    grouping?: boolean;
    maxDecimals?: number;
    minDecimals?: number;
    currency?: string | null;
  },
): string {
  const raw = typeof value === "string" ? Number(value) : Number(value ?? 0);
  const maxDecimals = Math.max(
    0,
    Math.min(MONEY_MAX_DECIMALS, options?.maxDecimals ?? getDisplayDecimals(options?.currency)),
  );
  // أولًا نزيل ضجيج الفاصلة العائمة بدقة التخزين، ثم نقرّب للعرض مرة واحدة فقط.
  const clean = cleanAmount(Number.isFinite(raw) ? raw : 0);
  const shown = roundHalfAwayFromZero(clean, maxDecimals);
  const minDecimals = Math.min(Math.max(0, options?.minDecimals ?? 0), maxDecimals);
  return new Intl.NumberFormat(options?.locale ?? "en-US", {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
    useGrouping: options?.grouping ?? true,
  }).format(shown === 0 ? 0 : shown);
}

/** تقريب عرض «نصف بعيدًا عن الصفر» عبر التمثيل العشري (لا 1.005 → 1.00). */
function roundHalfAwayFromZero(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const [mant, exp = "0"] = Math.abs(value).toExponential(14).split("e");
  const shifted = Number(`${mant}e${Number(exp) + decimals}`);
  const rounded = Math.round(shifted);
  return sign * Number(`${rounded}e${-decimals}`);
}

/**
 * رقم بنمط أرقام النظام. `decimals` = الحد الأقصى للمنازل (لا أصفار وهمية)؛
 * بدونه يُطبّق إعداد الدقة المركزي.
 */
export function formatSystemNumber(
  value: number | string,
  options?: { decimals?: number; currency?: string },
): string {
  const num = typeof value === "string" ? parseFloat(value) || 0 : value;
  const formatted = formatAmountNumber(num, { maxDecimals: options?.decimals });
  const converted = toSystemDigits(formatted);
  if (options?.currency) {
    return withCurrencySymbol(converted, options.currency);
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

/* ───────────────────── موضع رمز العملة (حسب اللغة) ───────────────────── */

/** عزل اتجاه من اليسار لليمين (LRI) وإغلاقه (PDI) — Unicode Bidi Isolates. */
const LRI = "\u2066";
const PDI = "\u2069";
/** علامة اتجاه يسار-إلى-يمين (LRM): تمنع UAX #9 من قلب الرمز العربي (`ر.ي`) يمين الرقم داخل عزل LTR. */
const LRM = "\u200E";
/** فاصل غير قابل للكسر: لا ينفصل الرمز عن الرقم في سطر آخر. */
const NBSP = "\u00A0";

const LANG_STORAGE_KEY = "lang_v2";

/**
 * اتجاه عرض المبالغ حسب اللغة النشطة:
 * - العربية (`rtl`): الرقم يمينًا والرمز يسارًا (`ر.ي 1,000`).
 * - الإنجليزية (`ltr`): الرقم يسارًا والرمز يمينًا (`1,000 YER`).
 */
export function getCurrencyDirection(explicit?: "rtl" | "ltr"): "rtl" | "ltr" {
  if (explicit === "rtl" || explicit === "ltr") return explicit;
  if (typeof document !== "undefined") {
    const docDir = document.documentElement?.dir;
    if (docDir === "ltr") return "ltr";
    if (docDir === "rtl") return "rtl";
    const docLang = document.documentElement?.lang?.toLowerCase();
    if (docLang?.startsWith("en")) return "ltr";
    if (docLang?.startsWith("ar")) return "rtl";
  }
  if (typeof localStorage !== "undefined") {
    const stored = localStorage.getItem(LANG_STORAGE_KEY);
    if (stored === "en") return "ltr";
    if (stored === "ar") return "rtl";
  }
  return "rtl";
}

/**
 * القاعدة الموحدة لكل النظام — **موضع رمز العملة حسب اللغة**:
 * - في العربية (RTL): الرمز يسار المبلغ دائمًا (`ر.ي 12,500`) مع الحفاظ على قراءة الرمز العربي من اليمين لليسار.
 * - في الإنجليزية (LTR): الرقم يسارًا والرمز يمين المبلغ دائمًا (`12,500 YER`).
 *
 * لماذا `LRM`؟ النص `${LRI}ر.ي\u00a01,000${PDI}` وحده ينقلب بصريًا وفق خوارزمية
 * Unicode Bidi (UAX #9) لأن `ر.ي` قوي `R` والرقم `EN`، فتظهر `ر.ي` يمين الرقم!
 * إحاطة الرمز بعلامتَي `LRM` داخل عزل `LRI…PDI` تثبّت الترتيب البصري بدقة للرموز
 * العربية واللاتينية معًا وفي كل السياقات (جداول، بطاقات، طباعة، نص خام).
 *
 * `sign` اختياري ("-" أو "+") ويوضع ملاصقًا لليسار الرقم داخل العزل.
 */
export function withCurrencySymbol(
  amountText: string,
  symbol?: string | null,
  sign?: "-" | "+" | "−" | "",
  options?: { dir?: "rtl" | "ltr" },
): string {
  const cur = String(symbol ?? "").trim();
  const signed = sign ? `${sign === "-" ? "−" : sign}${amountText}` : amountText;
  if (!cur) return `${LRI}${LRM}${signed}${PDI}`;
  const dir = getCurrencyDirection(options?.dir);
  if (dir === "ltr") {
    return `${LRI}${LRM}${signed}${NBSP}${LRM}${cur}${LRM}${PDI}`;
  }
  return `${LRI}${LRM}${cur}${LRM}${NBSP}${signed}${PDI}`;
}

/** يزيل علامات العزل والاتجاه من نص مبلغ منسّق (للتحليل أو المقارنة فقط). */
export function stripBidiMarks(text: string): string {
  return String(text ?? "").replace(/[\u2066-\u2069\u200e\u200f\u061c]/g, "");
}
