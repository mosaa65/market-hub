import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { useEffect, useRef, useState } from "react";
import { ar } from "date-fns/locale";
import { CalendarDays, X } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { formatFormalDate } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";
import { FiscalLockHint } from "@/components/fiscal/fiscal-lock-hint";

/**
 * PosDatePicker — حقل تاريخ موحد وذكي لكل الشاشات (نقطة البيع، المشتريات، الفواتير).
 *
 * المميزات الاحترافية:
 * 1. في شاشة الجوال (Mobile): يظهر كزر أيقونة أنيق ودائري (size-9) لتفادي تشويه الواجهة وتوفير المساحة.
 * 2. في شاشات اللابتوب والديسكتوب: إطار موحد كامل (focus-within) يشمل حقول الأرقام وزر التقويم كقطعة واحدة متكاملة دون أي قص للبوردر.
 * 3. تقسيم رقمي ذكي وتلقائي (اليوم / الشهر / السنة):
 *    - حقل اليوم: يمنع كتابة أكثر من 31 أو أرقام عشوائية مثل 54. عند كتابة رقم فردي >= 4 ينتقل فوراً للشهر بعد إضافة الصفر.
 *    - حقل الشهر: يمنع كتابة أكثر من 12. عند كتابة رقم فردي >= 2 ينتقل فوراً للسنة.
 *    - حقل السنة: 4 أرقام مع تدقيق كامل.
 *    - الفواصل (/) ثابتة وتلقائية ولا يحتاج المستخدم لكتابتها أو حذفها.
 *    - زر Backspace ينتقل عكسياً بين الخانات عند فراغ الخانة.
 *    - دعم كامل للصق التواريخ بجميع الصيغ (YYYY-MM-DD أو DD/MM/YYYY).
 */
export interface PosDatePickerProps {
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  label?: string;
  className?: string;
  controlClassName?: string;
  disabled?: boolean;
  /** Forms show the full date input on phones; toolbars default to icon-only. */
  compactMobile?: boolean;
  responsive?: boolean;
  /**
   * يدخل التاريخ ترتيب التنقل بـ Enter كحقل واحد: Enter في أي جزء
   * (يوم/شهر/سنة) ينقل إلى الحقل التالي في النموذج.
   */
  navField?: boolean;
  /** Allows empty date values ("") without defaulting to today — used in filter sheets. */
  allowEmpty?: boolean;
  /**
   * تاريخ مستند يُرحَّل محاسبيًا (فاتورة، سند، مصروف…): يُظهر تنبيه «فترة مقفلة»
   * إن وقع التاريخ في فترة/سنة مقفلة. لا تستعمله في فلاتر التقارير.
   */
  fiscalGuard?: boolean;
}

function parseDate(value: string): Date | undefined {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return undefined;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function formatDate(value: string, lang: string): string {
  if (!value) return lang.startsWith("ar") ? "غير محدد" : "Not set";
  const formatted = formatFormalDate(value, { isRtl: lang.startsWith("ar") });
  return formatted === "—" ? value : formatted;
}

function localDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toLatinDigits(str: string): string {
  return str
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

function getDaysInMonth(year: number, month: number): number {
  const y = Number.isFinite(year) && year > 0 ? year : 2026;
  const m = Number.isFinite(month) && month >= 1 && month <= 12 ? month : 1;
  return new Date(y, m, 0).getDate();
}

/** يحوّل أي ترتيب يوم/شهر/سنة مكتوب أو ملصوق إلى YYYY-MM-DD، أو null إن كان غير صالح. */
function normalizeTypedDate(raw: string): string | null {
  const latin = toLatinDigits(raw);
  const parts = latin
    .split(/[^\d]+/)
    .filter(Boolean)
    .map(Number);
  if (parts.length < 3) return null;
  let a: number;
  let b: number;
  let c: number;
  // 2026-11-16 أو 16-11-2026
  if (String(parts[0]).length === 4) [a, b, c] = [parts[0], parts[1], parts[2]];
  else if (String(parts[2]).length === 4) [a, b, c] = [parts[2], parts[1], parts[0]];
  else return null;
  const date = new Date(a, b - 1, c);
  if (Number.isNaN(date.getTime()) || date.getMonth() !== b - 1 || date.getDate() !== c) {
    return null;
  }
  return localDateValue(date);
}

export function PosDatePicker({
  value,
  onChange,
  lang,
  label,
  className,
  controlClassName,
  disabled = false,
  compactMobile = true,
  responsive = false,
  navField = false,
  allowEmpty = false,
  fiscalGuard = false,
}: PosDatePickerProps) {
  const [open, setOpen] = useState(false);
  const resolvedLang = (lang ?? "ar").toLowerCase();
  const resolvedLabel = label ?? (resolvedLang.startsWith("ar") ? "التاريخ" : "Date");
  const isArabic = resolvedLang.startsWith("ar");

  const dayRef = useRef<HTMLInputElement | null>(null);
  const monthRef = useRef<HTMLInputElement | null>(null);
  const yearRef = useRef<HTMLInputElement | null>(null);

  /** Enter داخل الشهر/السنة: ينتقل كأن التاريخ حقل واحد يمثله اليوم. */
  const handleNavEnter = (e: React.KeyboardEvent<HTMLInputElement>): boolean => {
    if (!navField || e.key !== "Enter" || e.nativeEvent.isComposing) return false;
    e.preventDefault();
    if (dayRef.current) moveFieldFocus(dayRef.current, e.shiftKey ? "previous" : "next");
    return true;
  };

  // استخراج الأجزاء من القيمة الممررة (YYYY-MM-DD)
  const extractParts = (isoDate: string) => {
    if (isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
      const [y, m, d] = isoDate.split("-");
      return { d, m, y };
    }
    if (allowEmpty) {
      return { d: "", m: "", y: "" };
    }
    const today = new Date();
    return {
      d: String(today.getDate()).padStart(2, "0"),
      m: String(today.getMonth() + 1).padStart(2, "0"),
      y: String(today.getFullYear()),
    };
  };

  const initial = extractParts(value);
  const [day, setDay] = useState(initial.d);
  const [month, setMonth] = useState(initial.m);
  const [year, setYear] = useState(initial.y);

  // مزامنة الخانات عند تغيير القيمة من الخارج (كالتقويم أو إعادة الضبط)
  useEffect(() => {
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [y, m, d] = value.split("-");
      setYear(y);
      setMonth(m);
      setDay(d);
    } else if (allowEmpty && !value) {
      setYear("");
      setMonth("");
      setDay("");
    }
  }, [value, allowEmpty]);

  // اعتماد التاريخ وإرساله للأب بصيغة YYYY-MM-DD
  const commit = (dStr: string, mStr: string, yStr: string) => {
    const yNum = Number(yStr);
    const mNum = Number(mStr);
    const dNum = Number(dStr);
    if (
      Number.isFinite(yNum) &&
      yNum >= 1900 &&
      yNum <= 2100 &&
      Number.isFinite(mNum) &&
      mNum >= 1 &&
      mNum <= 12 &&
      Number.isFinite(dNum) &&
      dNum >= 1
    ) {
      const maxDays = getDaysInMonth(yNum, mNum);
      const safeDay = Math.min(dNum, maxDays);
      const formatted = `${String(yNum).padStart(4, "0")}-${String(mNum).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
      if (formatted !== value) {
        onChange(formatted);
      }
    }
  };

  // ─── معالجة خانة اليوم (Day) ───
  const handleDayChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = toLatinDigits(e.target.value).replace(/\D/g, "");
    if (raw === "") {
      setDay("");
      return;
    }
    const num = parseInt(raw, 10);
    if (Number.isNaN(num)) return;

    const yNum = Number(year) || 2026;
    const mNum = Number(month) || 1;
    const maxDays = getDaysInMonth(yNum, mNum);

    if (raw.length === 1) {
      // إذا أدخل رقماً بين 4 و 9 لا يمكن أن يكون بداية ليوم مكون من رقمين (مثل 40 أو 54)،
      // فيُضبط تلقائياً كـ 04..09 وينتقل فوراً إلى خانة الشهر!
      if (num >= 4) {
        const padded = `0${num}`;
        setDay(padded);
        monthRef.current?.focus();
        monthRef.current?.select();
        commit(padded, month, year);
      } else {
        setDay(raw);
      }
    } else {
      // رقمين: نمنع تجاوز الحد الأقصى لأيام الشهر الحالي
      const clamped = Math.min(Math.max(1, num), maxDays);
      const formatted = String(clamped).padStart(2, "0");
      setDay(formatted);
      monthRef.current?.focus();
      monthRef.current?.select();
      commit(formatted, month, year);
    }
  };

  const handleDayKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // الانتقال للشهر عند الضغط على الفاصلة / أو - أو السهم المناسب
    if (e.key === "/" || e.key === "-") {
      e.preventDefault();
      monthRef.current?.focus();
      monthRef.current?.select();
    } else if (isArabic ? e.key === "ArrowLeft" : e.key === "ArrowRight") {
      if (e.currentTarget.selectionStart === e.currentTarget.value.length) {
        e.preventDefault();
        monthRef.current?.focus();
        monthRef.current?.select();
      }
    }
  };

  const handleDayBlur = () => {
    if (day && day.length === 1) {
      const padded = `0${day}`;
      setDay(padded);
      commit(padded, month, year);
    } else if (!day && value) {
      const parts = extractParts(value);
      setDay(parts.d);
    }
  };

  // ─── معالجة خانة الشهر (Month) ───
  const handleMonthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = toLatinDigits(e.target.value).replace(/\D/g, "");
    if (raw === "") {
      setMonth("");
      return;
    }
    const num = parseInt(raw, 10);
    if (Number.isNaN(num)) return;

    if (raw.length === 1) {
      // إذا أدخل رقماً بين 2 و 9 لا يمكن أن يكون شهراً من رقمين (أقصى شهر 12)،
      // فيُضبط تلقائياً كـ 02..09 وينتقل فوراً إلى خانة السنة!
      if (num >= 2) {
        const padded = `0${num}`;
        setMonth(padded);
        yearRef.current?.focus();
        yearRef.current?.select();
        commit(day, padded, year);
      } else {
        setMonth(raw);
      }
    } else {
      // رقمين: لا يتجاوز شهر 12 ولا يقل عن 1
      const clamped = Math.min(Math.max(1, num), 12);
      const formatted = String(clamped).padStart(2, "0");
      setMonth(formatted);
      yearRef.current?.focus();
      yearRef.current?.select();
      commit(day, formatted, year);
    }
  };

  const handleMonthKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // عند الضغط على Backspace في خانة شهر فارغة ينتقل لخانة اليوم
    if (e.key === "Backspace" && (month === "" || e.currentTarget.selectionStart === 0)) {
      e.preventDefault();
      dayRef.current?.focus();
      dayRef.current?.select();
    } else if (e.key === "/" || e.key === "-") {
      e.preventDefault();
      yearRef.current?.focus();
      yearRef.current?.select();
    } else if (isArabic ? e.key === "ArrowLeft" : e.key === "ArrowRight") {
      if (e.currentTarget.selectionStart === e.currentTarget.value.length) {
        e.preventDefault();
        yearRef.current?.focus();
        yearRef.current?.select();
      }
    } else if (isArabic ? e.key === "ArrowRight" : e.key === "ArrowLeft") {
      if (e.currentTarget.selectionStart === 0) {
        e.preventDefault();
        dayRef.current?.focus();
        dayRef.current?.select();
      }
    }
  };

  const handleMonthBlur = () => {
    if (month && month.length === 1) {
      const padded = `0${month}`;
      setMonth(padded);
      commit(day, padded, year);
    } else if (!month && value) {
      const parts = extractParts(value);
      setMonth(parts.m);
    }
  };

  // ─── معالجة خانة السنة (Year) ───
  const handleYearChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = toLatinDigits(e.target.value).replace(/\D/g, "");
    if (raw.length <= 4) {
      setYear(raw);
      if (raw.length === 4) {
        commit(day, month, raw);
      }
    }
  };

  const handleYearKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // عند الضغط على Backspace في خانة سنة فارغة ينتقل لخانة الشهر
    if (e.key === "Backspace" && (year === "" || e.currentTarget.selectionStart === 0)) {
      e.preventDefault();
      monthRef.current?.focus();
      monthRef.current?.select();
    } else if (isArabic ? e.key === "ArrowRight" : e.key === "ArrowLeft") {
      if (e.currentTarget.selectionStart === 0) {
        e.preventDefault();
        monthRef.current?.focus();
        monthRef.current?.select();
      }
    }
  };

  const handleYearBlur = () => {
    if (year && year.length === 2) {
      // تحويل رقمين (مثل 26) إلى سنة كاملة (2026)
      const full = `20${year}`;
      setYear(full);
      commit(day, month, full);
    } else if ((!year || year.length < 4) && value) {
      const parts = extractParts(value);
      setYear(parts.y);
    }
  };

  // ─── معالجة اللصق (Paste) الذكي ───
  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    const normalized = normalizeTypedDate(text);
    if (normalized) {
      e.preventDefault();
      const [y, m, d] = normalized.split("-");
      setYear(y);
      setMonth(m);
      setDay(d);
      onChange(normalized);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div
          className={cn("inline-flex items-center", responsive && "pos-date-responsive", className)}
        >
          {/* ─── 1. شاشة الجوال (Mobile: sm:hidden) ───
              يظهر كزر أيقونة تقويم أنيق ومدمج لا يشوه الواجهة إطلاقاً */}
          {compactMobile && (
            <button
              type="button"
              onClick={() => setOpen((prev) => !prev)}
              disabled={disabled}
              aria-label={resolvedLabel}
              aria-expanded={open}
              title={`${resolvedLabel}: ${formatDate(value, resolvedLang)}`}
              className={cn(
                "pos-date-icon",
                "grid size-9 shrink-0 place-items-center rounded-full border border-border/80 bg-surface text-primary shadow-2xs lg:hidden",
                "transition hover:border-primary/40 hover:bg-primary/5 active:scale-95",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20",
                "disabled:cursor-not-allowed disabled:opacity-60",
              )}
            >
              <CalendarDays className="size-4 shrink-0" />
            </button>
          )}

          {/* ─── 2. شاشات اللابتوب والديسكتوب (Desktop: hidden sm:flex) ───
              حقل كبسولة موحد بالكامل: البوردر يلتف على كامل الحقل والزر قطعة واحدة */}
          <div
            dir={isArabic ? "rtl" : "ltr"}
            className={cn(
              "pos-date-field",
              compactMobile
                ? "group relative hidden lg:flex h-9 min-w-[170px] w-full items-center justify-between rounded-full border border-border/80 bg-surface px-2.5 transition-all duration-150"
                : "group relative flex h-10 min-w-[170px] w-full items-center justify-between rounded-xl border border-border/80 bg-surface px-3 transition-all duration-150",
              "hover:border-primary/40 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20",
              disabled && "cursor-not-allowed opacity-60",
              controlClassName,
            )}
          >
            {/* أجزاء التاريخ المنفصلة الذكية (اليوم / الشهر / السنة) — «/» هنا فاصل تاريخ لا اختصار بحث */}
            <div
              data-slash-keep
              className="flex flex-1 items-center justify-center gap-0.5 text-center font-mono text-xs font-bold text-foreground"
            >
              {/* خانة اليوم */}
              <input
                ref={dayRef}
                type="text"
                inputMode="numeric"
                disabled={disabled}
                aria-label={isArabic ? "اليوم" : "Day"}
                placeholder="DD"
                value={day}
                maxLength={2}
                onChange={handleDayChange}
                data-form-nav={navField || undefined}
                onKeyDown={handleDayKeyDown}
                onBlur={handleDayBlur}
                onPaste={handlePaste}
                onFocus={(e) => e.currentTarget.select()}
                className="w-5 text-center font-mono text-xs font-bold text-foreground placeholder:text-muted-foreground/40 outline-none bg-transparent p-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />

              {/* الفاصل الذكي الثابت */}
              <span className="select-none font-mono text-[11px] font-bold text-muted-foreground/40">
                /
              </span>

              {/* خانة الشهر */}
              <input
                ref={monthRef}
                type="text"
                inputMode="numeric"
                disabled={disabled}
                aria-label={isArabic ? "الشهر" : "Month"}
                placeholder="MM"
                value={month}
                maxLength={2}
                onChange={handleMonthChange}
                onKeyDown={(e) => {
                  if (!handleNavEnter(e)) handleMonthKeyDown(e);
                }}
                onBlur={handleMonthBlur}
                onPaste={handlePaste}
                onFocus={(e) => e.currentTarget.select()}
                className="w-5 text-center font-mono text-xs font-bold text-foreground placeholder:text-muted-foreground/40 outline-none bg-transparent p-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />

              {/* الفاصل الذكي الثابت */}
              <span className="select-none font-mono text-[11px] font-bold text-muted-foreground/40">
                /
              </span>

              {/* خانة السنة */}
              <input
                ref={yearRef}
                type="text"
                inputMode="numeric"
                disabled={disabled}
                aria-label={isArabic ? "السنة" : "Year"}
                placeholder="YYYY"
                value={year}
                maxLength={4}
                onChange={handleYearChange}
                onKeyDown={(e) => {
                  if (!handleNavEnter(e)) handleYearKeyDown(e);
                }}
                onBlur={handleYearBlur}
                onPaste={handlePaste}
                onFocus={(e) => e.currentTarget.select()}
                className="w-9 text-center font-mono text-xs font-bold text-foreground placeholder:text-muted-foreground/40 outline-none bg-transparent p-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
              />
            </div>

            {/* زر مسح سريع عند تفعيل allowEmpty */}
            {allowEmpty && value && !disabled ? (
              <button
                type="button"
                onClick={() => {
                  setDay("");
                  setMonth("");
                  setYear("");
                  onChange("");
                }}
                aria-label={isArabic ? "مسح التاريخ" : "Clear date"}
                title={isArabic ? "مسح" : "Clear"}
                className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground/70 transition hover:bg-muted hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            ) : null}

            {/* أيقونة التقويم المدمجة داخل الحقل (تفتح النافذة المنبثقة) */}
            <button
              type="button"
              onClick={() => setOpen((prev) => !prev)}
              disabled={disabled}
              aria-label={resolvedLabel}
              aria-expanded={open}
              title={resolvedLabel}
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-primary/80 transition",
                "hover:bg-primary/10 hover:text-primary active:scale-90",
                "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary",
                "disabled:cursor-not-allowed disabled:opacity-60",
              )}
            >
              <CalendarDays className="size-4 shrink-0" />
            </button>
          </div>
          {fiscalGuard && value ? <FiscalLockHint date={value} isArabic={isArabic} /> : null}
        </div>
      </PopoverAnchor>

      {/* النافذة المنبثقة للتقويم والخيارات السريعة */}
      <PopoverContent
        align={isArabic ? "end" : "start"}
        sideOffset={6}
        className="w-[min(21rem,calc(100vw-1rem))] overflow-hidden rounded-2xl border border-border/80 bg-card p-0 text-card-foreground shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-border/70 bg-card px-4 py-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full border border-primary/15 bg-primary/10 text-primary">
            <CalendarDays className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-muted-foreground">
              {resolvedLabel}
            </span>
            <span className="block truncate text-sm font-bold text-foreground">
              {formatDate(value, resolvedLang)}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label={isArabic ? "إغلاق التقويم" : "Close calendar"}
            title={isArabic ? "إغلاق" : "Close"}
            className="grid size-8 shrink-0 place-items-center rounded-full border border-border/70 bg-card text-muted-foreground transition hover:border-primary/30 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <X className="size-4" />
          </button>
        </div>

        <Calendar
          mode="single"
          locale={isArabic ? ar : undefined}
          showOutsideDays={false}
          selected={parseDate(value)}
          onSelect={(date) => {
            if (!date) return;
            const next = localDateValue(date);
            const [y, m, d] = next.split("-");
            setYear(y);
            setMonth(m);
            setDay(d);
            onChange(next);
            setOpen(false);
          }}
          dir={isArabic ? "rtl" : "ltr"}
          weekStartsOn={6}
          formatters={{
            formatWeekdayName: (date) =>
              new Intl.DateTimeFormat(isArabic ? "ar-SA" : "en", { weekday: "long" }).format(date),
          }}
          classNames={{
            root: "mx-auto w-full",
            month: "flex w-full flex-col gap-0",
            month_caption:
              "flex h-8 w-full items-center justify-center px-10 text-sm font-bold text-foreground",
            nav: "absolute inset-x-0 top-0 flex w-full items-center justify-between px-1",
            button_previous:
              "grid size-8 place-items-center rounded-full border border-border/70 bg-card text-foreground transition hover:border-primary/40 hover:bg-muted active:scale-95",
            button_next:
              "grid size-8 place-items-center rounded-full border border-border/70 bg-card text-foreground transition hover:border-primary/40 hover:bg-muted active:scale-95",
            weekdays: "grid grid-cols-7 border-b border-border/70 pb-1",
            weekday:
              "min-w-0 select-none px-0 text-center text-[9px] font-semibold text-muted-foreground sm:text-[10px]",
            week: "mt-0 grid grid-cols-7",
            day: "mx-auto grid size-8 place-items-center p-0",
            day_button:
              "grid size-8 place-items-center rounded-full text-xs font-medium transition-colors hover:bg-primary/10 data-[today=true]:border data-[today=true]:border-primary/40 data-[selected-single=true]:bg-primary data-[selected-single=true]:font-bold data-[selected-single=true]:text-primary-foreground",
          }}
          initialFocus
          className="mx-auto w-full bg-card px-3 py-1.5"
        />

        {/* أزرار الانتقال السريع */}
        <div className="flex items-center gap-1.5 border-t border-border/70 bg-card px-2.5 py-1.5">
          {[
            { offset: 0, ar: "اليوم", en: "Today" },
            { offset: -1, ar: "أمس", en: "Yesterday" },
            { offset: -2, ar: "أول أمس", en: "2 days ago" },
          ].map((shortcut) => (
            <button
              key={shortcut.offset}
              type="button"
              className="h-8 flex-1 rounded-full border border-border/70 bg-card px-2 text-[11px] font-semibold text-primary transition hover:border-primary/35 hover:bg-muted active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              onClick={() => {
                const date = new Date();
                date.setDate(date.getDate() + shortcut.offset);
                const next = localDateValue(date);
                const [y, m, d] = next.split("-");
                setYear(y);
                setMonth(m);
                setDay(d);
                onChange(next);
                setOpen(false);
              }}
            >
              {isArabic ? shortcut.ar : shortcut.en}
            </button>
          ))}
          {allowEmpty && value ? (
            <button
              type="button"
              className="h-8 rounded-full border border-border/70 bg-card px-2.5 text-[11px] font-semibold text-muted-foreground transition hover:border-destructive/35 hover:text-destructive active:scale-[0.98]"
              onClick={() => {
                setYear("");
                setMonth("");
                setDay("");
                onChange("");
                setOpen(false);
              }}
            >
              {isArabic ? "مسح" : "Clear"}
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
