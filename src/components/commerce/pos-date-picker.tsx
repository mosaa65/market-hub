import { useEffect, useRef, useState } from "react";
import { ar } from "date-fns/locale";
import { CalendarDays, X } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * PosDatePicker — حقل تاريخ واحد لكل الشاشات.
 *
 * الحقل نفسه **قابل للكتابة**: يكتب المشغّل 2026-11-16 أو 16/11/2026 فتُطبَّع
 * القيمة مباشرة إلى YYYY-MM-DD، وزر التقويم المجاور يفتح التقويم للاختيار.
 *
 * سبب التوحيد: الكتابة اليدوية لازمة عند تسجيل مستند بتاريخ سابق (أرصدة افتتاحية،
 * تسويات)، والتقويم لازما في نقاط البيع السريعة. مكوّن واحد يخدم الحالتين، فلا
 * يختلف سلوك التاريخ من شاشة إلى أخرى.
 */
interface PosDatePickerProps {
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  label?: string;
  className?: string;
  /** تعطيل الحقل (مستند مرحَّل مثلاً). */
  disabled?: boolean;
}

function parseDate(value: string): Date | undefined {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return undefined;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function formatDate(value: string, lang: string): string {
  const date = parseDate(value);
  return date
    ? new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date)
    : value;
}

function formatLongDate(value: string, lang: string): string {
  const date = parseDate(value);
  return date
    ? new Intl.DateTimeFormat(lang === "ar" ? "ar" : "en", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date)
    : value;
}

function localDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/* eslint-disable react-refresh/only-export-components -- normalizeTypedDate دالة تحويل نقية تُختبَر مستقلة عن المكوّن. */

/** يحوّل أي ترتيب يوم/شهر/سنة مكتوب إلى YYYY-MM-DD، أو null إن كان غير مكتمل. */
export function normalizeTypedDate(raw: string): string | null {
  const latin = raw
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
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
  disabled = false,
}: PosDatePickerProps) {
  const [open, setOpen] = useState(false);
  // علامات اختيارية: كان استدعاء المكوّن بلا `lang`/`label` يُسقط الصفحة
  // بالكامل (Cannot read properties of undefined reading 'toLowerCase').
  const resolvedLang = (lang ?? "ar").toLowerCase();
  const resolvedLabel = label ?? (resolvedLang.startsWith("ar") ? "التاريخ" : "Date");
  const isArabic = resolvedLang.startsWith("ar");
  const inputRef = useRef<HTMLInputElement | null>(null);

  // نص الحقل محلي حتى يبقى ما يكتبه المستخدم ظاهراً (حتى غير المكتمل).
  const [text, setText] = useState(value);
  useEffect(() => {
    setText(value);
  }, [value]);

  /** قبول ما يُكتب، ومزامنة التقويم مع القيمة المطبَّعة. */
  const commitText = (raw: string): string | null => {
    const next = normalizeTypedDate(raw);
    if (next && next !== value) onChange(next);
    return next;
  };

  return (
    <div
      dir={isArabic ? "rtl" : "ltr"}
      className={cn("flex h-9 w-full min-w-0 items-stretch", className)}
    >
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        value={text}
        disabled={disabled}
        aria-label={resolvedLabel}
        title={`${resolvedLabel} — ${formatDate(value, resolvedLang)}`}
        placeholder="YYYY-MM-DD"
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          commitText(next);
        }}
        onBlur={() => {
          const next = commitText(text);
          setText(next ?? value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitText(text);
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
        className={cn(
          "h-full min-w-0 flex-1 rounded-s-full border border-e-0 border-border/80 bg-surface px-3 font-mono text-xs font-semibold tabular-nums text-foreground",
          "outline-none transition placeholder:font-sans placeholder:text-muted-foreground/60",
          "hover:border-primary/40 focus:border-primary/60 focus:ring-2 focus:ring-primary/15",
          "disabled:cursor-not-allowed disabled:opacity-60",
        )}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={resolvedLabel}
            aria-expanded={open}
            title={resolvedLabel}
            className={cn(
              "grid h-full w-9 shrink-0 place-items-center rounded-e-full border border-border/80 bg-surface text-primary",
              "transition hover:border-primary/40 hover:bg-primary/5 active:scale-[0.98]",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              "disabled:cursor-not-allowed disabled:opacity-60",
            )}
          >
            <CalendarDays className="size-4 shrink-0" />
          </button>
        </PopoverTrigger>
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
                {formatLongDate(value, resolvedLang)}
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
              setText(next);
              onChange(next);
              setOpen(false);
            }}
            dir={isArabic ? "rtl" : "ltr"}
            weekStartsOn={6}
            formatters={{
              formatWeekdayName: (date) =>
                new Intl.DateTimeFormat(isArabic ? "ar-SA" : "en", { weekday: "long" }).format(
                  date,
                ),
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
                  setText(next);
                  onChange(next);
                  setOpen(false);
                }}
              >
                {isArabic ? shortcut.ar : shortcut.en}
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
