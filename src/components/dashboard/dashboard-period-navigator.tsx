/**
 * DashboardPeriodNavigator — حاوية التنقّل الزمني للوحة التحكم.
 *
 * - شريط أوضاع منزلق (يوم / أسبوع / شهر / سنة) يملأ رأس الحاوية بالكامل.
 * - سطر تنقّل: السابق ← عنوان الفترة → التالي (لا يتجاوز الفترة الحالية).
 * - اختصارات ذكية: اليوم · أمس · هذا الأسبوع · هذا الشهر · هذه السنة.
 * - جسم متكيّف حسب الوضع:
 *     يوم   → شبكة أيام الشهر (اختيار يوم).
 *     أسبوع → شبكة أيام الشهر مع تظليل صف الأسبوع بالكامل (اختيار أسبوع).
 *     شهر   → شبكة 12 شهرًا (اختيار شهر).
 *     سنة   → شبكة سنوات (اختيار سنة).
 * - الاختيار يبقى كما هو حتى يغيّره المستخدم (الافتراضي: اليوم).
 */
import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarCheck, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  type DashboardPeriodMode,
  type DashboardPeriodRange,
  addDays,
  dateKey,
  formatPeriodLabel,
  getDashboardPeriod,
  periodModeLabel,
  shiftAnchor,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "@/components/dashboard/dashboard-period";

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
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEK_HEAD_AR = ["سبت", "أحد", "إثن", "ثلا", "أرب", "خمي", "جمع"];
const WEEK_HEAD_EN = ["Sa", "Su", "Mo", "Tu", "We", "Th", "Fr"];
const MODES: DashboardPeriodMode[] = ["day", "week", "month", "year"];

export interface DashboardPeriodNavigatorProps {
  mode: DashboardPeriodMode;
  anchor: Date;
  now: Date;
  isAr: boolean;
  onChange: (mode: DashboardPeriodMode, anchor: Date) => void;
  className?: string;
}

function d(n: number | string) {
  return toSystemDigits(String(n));
}

export function DashboardPeriodNavigator({
  mode,
  anchor,
  now,
  isAr,
  onChange,
  className,
}: DashboardPeriodNavigatorProps) {
  const today = startOfDay(now);
  const range: DashboardPeriodRange = getDashboardPeriod(mode, anchor);
  const currentRange = getDashboardPeriod(mode, today);
  const isCurrent = dateKey(range.start) === dateKey(currentRange.start);
  const canGoNext = range.end.getTime() <= currentRange.start.getTime();

  // الشهر المعروض في الشبكة (يمكن تصفّحه دون تغيير الاختيار).
  const [viewMonth, setViewMonth] = useState<Date>(() => startOfMonth(anchor));
  // بداية عقد السنوات المعروض في وضع السنة.
  const [yearPage, setYearPage] = useState<number>(() => anchor.getFullYear() - 5);
  // السنة المعروضة في وضع الشهر.
  const [viewYear, setViewYear] = useState<number>(() => anchor.getFullYear());

  useEffect(() => {
    setViewMonth(startOfMonth(anchor));
    setViewYear(anchor.getFullYear());
    setYearPage((p) => {
      const y = anchor.getFullYear();
      return y >= p && y < p + 12 ? p : y - 5;
    });
  }, [anchor]);

  const step = (delta: number) => {
    if (delta > 0 && !canGoNext) return;
    onChange(mode, shiftAnchor(mode, anchor, delta));
  };

  const shortcuts: Array<{
    key: string;
    label: string;
    active: boolean;
    apply: () => void;
  }> = [
    {
      key: "today",
      label: isAr ? "اليوم" : "Today",
      active: mode === "day" && dateKey(anchor) === dateKey(today),
      apply: () => onChange("day", today),
    },
    {
      key: "yesterday",
      label: isAr ? "أمس" : "Yesterday",
      active: mode === "day" && dateKey(anchor) === dateKey(addDays(today, -1)),
      apply: () => onChange("day", addDays(today, -1)),
    },
    {
      key: "week",
      label: isAr ? "هذا الأسبوع" : "This week",
      active: mode === "week" && dateKey(startOfWeek(anchor)) === dateKey(startOfWeek(today)),
      apply: () => onChange("week", startOfWeek(today)),
    },
    {
      key: "month",
      label: isAr ? "هذا الشهر" : "This month",
      active: mode === "month" && dateKey(startOfMonth(anchor)) === dateKey(startOfMonth(today)),
      apply: () => onChange("month", startOfMonth(today)),
    },
    {
      key: "year",
      label: isAr ? "هذه السنة" : "This year",
      active: mode === "year" && anchor.getFullYear() === today.getFullYear(),
      apply: () => onChange("year", startOfYear(today)),
    },
  ];

  const periodDays = Math.round((range.end.getTime() - range.start.getTime()) / 86_400_000);
  const modeIndex = MODES.indexOf(mode);

  // ─── شبكة الأيام (يوم / أسبوع) ───
  const renderDays = () => {
    const y = viewMonth.getFullYear();
    const m = viewMonth.getMonth();
    const gridStart = startOfWeek(new Date(y, m, 1));
    const lastDay = new Date(y, m + 1, 0);
    const weeks = Math.ceil(((lastDay.getTime() - gridStart.getTime()) / 86_400_000 + 1) / 7);
    const rows: Date[][] = [];
    for (let w = 0; w < weeks; w++) {
      rows.push(Array.from({ length: 7 }, (_, i) => addDays(gridStart, w * 7 + i)));
    }
    const head = isAr ? WEEK_HEAD_AR : WEEK_HEAD_EN;
    return (
      <div className="space-y-0.5">
        <div className="grid grid-cols-7 text-center">
          {head.map((h) => (
            <span key={h} className="py-0.5 text-[9.5px] font-bold text-muted-foreground/70">
              {h}
            </span>
          ))}
        </div>
        {rows.map((row) => {
          const rowStart = row[0];
          const weekSelected = mode === "week" && dateKey(rowStart) === dateKey(range.start);
          const rowFuture = rowStart.getTime() > today.getTime();
          return (
            <div
              key={dateKey(rowStart)}
              className={cn(
                "group/row grid grid-cols-7 rounded-full transition-colors",
                mode === "week" && !rowFuture && "cursor-pointer hover:bg-primary/5",
                weekSelected &&
                  "bg-gradient-to-l from-amber-500/15 via-amber-500/10 to-amber-500/15 ring-1 ring-amber-500/40",
              )}
              onClick={mode === "week" && !rowFuture ? () => onChange("week", rowStart) : undefined}
            >
              {row.map((cell) => {
                const k = dateKey(cell);
                const inMonth = cell.getMonth() === m;
                const isToday = k === dateKey(today);
                const isFuture = cell.getTime() > today.getTime();
                const daySelected = mode === "day" && k === dateKey(anchor);
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={isFuture}
                    onClick={(e) => {
                      if (mode === "week") return; // يتولّاه صف الأسبوع
                      e.stopPropagation();
                      onChange("day", cell);
                    }}
                    className={cn(
                      "mx-auto grid size-6 place-items-center rounded-full font-mono text-[10.5px] font-semibold transition-all sm:size-[26px]",
                      daySelected &&
                        "scale-105 bg-gradient-to-tr from-amber-500 to-amber-600 font-black text-white shadow-sm ring-2 ring-amber-500/30",
                      !daySelected &&
                        isToday &&
                        "border border-amber-500/60 font-bold text-amber-600 dark:text-amber-400",
                      !daySelected &&
                        !isToday &&
                        inMonth &&
                        !isFuture &&
                        "text-foreground hover:bg-zinc-100 dark:hover:bg-zinc-800",
                      !inMonth && !daySelected && "text-muted-foreground/35",
                      isFuture && "cursor-not-allowed text-muted-foreground/25",
                      weekSelected && !daySelected && "text-amber-700 dark:text-amber-300",
                    )}
                    title={k}
                  >
                    {d(cell.getDate())}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    );
  };

  // ─── شبكة الأشهر ───
  const renderMonths = () => (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {Array.from({ length: 12 }, (_, i) => {
        const first = new Date(viewYear, i, 1);
        const selected = mode === "month" && dateKey(first) === dateKey(range.start);
        const isNow = dateKey(first) === dateKey(startOfMonth(today));
        const future = first.getTime() > today.getTime();
        return (
          <button
            key={i}
            type="button"
            disabled={future}
            onClick={() => onChange("month", first)}
            className={cn(
              "h-9 rounded-xl border text-[11px] font-bold transition-all active:scale-95",
              selected
                ? "border-transparent bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-sm"
                : isNow
                  ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-border/60 bg-white text-foreground hover:border-primary/40 hover:bg-primary/5 dark:bg-card",
              future && "cursor-not-allowed opacity-35",
            )}
          >
            {isAr ? MONTHS_AR[i] : MONTHS_EN[i]}
          </button>
        );
      })}
    </div>
  );

  // ─── شبكة السنوات ───
  const renderYears = () => (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {Array.from({ length: 12 }, (_, i) => {
        const y = yearPage + i;
        const selected = mode === "year" && y === range.start.getFullYear();
        const isNow = y === today.getFullYear();
        const future = y > today.getFullYear();
        return (
          <button
            key={y}
            type="button"
            disabled={future}
            onClick={() => onChange("year", new Date(y, 0, 1))}
            className={cn(
              "h-9 rounded-xl border font-mono text-[11.5px] font-black transition-all active:scale-95",
              selected
                ? "border-transparent bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-sm"
                : isNow
                  ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "border-border/60 bg-white text-foreground hover:border-primary/40 hover:bg-primary/5 dark:bg-card",
              future && "cursor-not-allowed opacity-35",
            )}
          >
            {d(y)}
          </button>
        );
      })}
    </div>
  );

  // عنوان شبكة الجسم + أسهم تصفّح مستقلة
  const gridTitle =
    mode === "day" || mode === "week"
      ? `${isAr ? MONTHS_AR[viewMonth.getMonth()] : MONTHS_EN[viewMonth.getMonth()]} ${d(viewMonth.getFullYear())}`
      : mode === "month"
        ? d(viewYear)
        : `${d(yearPage)} – ${d(yearPage + 11)}`;

  const browse = (delta: number) => {
    if (mode === "day" || mode === "week") {
      setViewMonth((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));
    } else if (mode === "month") {
      setViewYear((y) => y + delta);
    } else {
      setYearPage((p) => p + delta * 12);
    }
  };
  const browseNextDisabled =
    mode === "day" || mode === "week"
      ? startOfMonth(
          addDays(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1), 0),
        ).getTime() > today.getTime()
      : mode === "month"
        ? viewYear + 1 > today.getFullYear()
        : yearPage + 12 > today.getFullYear();

  const navBtn =
    "grid size-8 shrink-0 place-items-center rounded-full border border-border/70 bg-white text-foreground shadow-2xs transition-all hover:border-primary/40 hover:bg-primary/5 active:scale-90 disabled:pointer-events-none disabled:opacity-30 dark:bg-zinc-900";

  return (
    <div
      className={cn(
        "relative flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-white p-3 shadow-xs sm:rounded-3xl sm:p-3.5 dark:bg-card",
        className,
      )}
    >
      {/* ── رأس التنقّل: يملأ عرض الحاوية بالكامل ── */}
      <div className="space-y-2 border-b border-border/50 pb-2.5">
        {/* شريط الأوضاع المنزلق */}
        <div className="relative grid grid-cols-4 rounded-full border border-border/70 bg-zinc-100/80 p-0.5 dark:bg-zinc-900/70">
          <span
            aria-hidden
            className="absolute inset-y-0.5 w-[calc(25%-1px)] rounded-full bg-gradient-to-r from-amber-500 to-amber-600 shadow-sm transition-[inset-inline-start] duration-300 ease-out"
            style={{ insetInlineStart: `calc(${modeIndex * 25}% + 2px)` }}
          />
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => onChange(m, mode === m ? anchor : m === "day" ? today : anchor)}
              className={cn(
                "relative z-10 h-7 rounded-full text-[11px] font-bold transition-colors",
                mode === m ? "text-white" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {periodModeLabel(m, isAr)}
            </button>
          ))}
        </div>

        {/* السابق / عنوان الفترة / التالي */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => step(-1)}
            className={navBtn}
            aria-label={isAr ? "الفترة السابقة" : "Previous period"}
          >
            <ChevronRight className="size-4 rotate-180 rtl:rotate-0" />
          </button>
          <div className="min-w-0 flex-1 text-center">
            <div className="truncate text-[13px] font-black tracking-tight text-foreground">
              {formatPeriodLabel(range, isAr, now)}
            </div>
            <div className="mt-0.5 flex items-center justify-center gap-1.5 text-[10px] font-semibold text-muted-foreground">
              {isCurrent ? (
                <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                  <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                  {isAr ? "الفترة الحالية · مباشر" : "Current · Live"}
                </span>
              ) : (
                <span>
                  {periodDays > 1
                    ? `${d(periodDays)} ${isAr ? "يومًا" : "days"}`
                    : isAr
                      ? "يوم سابق"
                      : "Past day"}
                </span>
              )}
            </div>
          </div>
          {!isCurrent && (
            <button
              type="button"
              onClick={() => onChange(mode, mode === "day" ? today : currentRange.start)}
              className="grid size-8 shrink-0 place-items-center rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-600 transition-all hover:bg-amber-500/20 active:scale-90 dark:text-amber-400"
              title={isAr ? "العودة للفترة الحالية" : "Back to current"}
            >
              <RotateCcw className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => step(1)}
            disabled={!canGoNext}
            className={navBtn}
            aria-label={isAr ? "الفترة التالية" : "Next period"}
          >
            <ChevronLeft className="size-4 rotate-180 rtl:rotate-0" />
          </button>
        </div>

        {/* اختصارات سريعة في صف واحد قابل للتمرير */}
        <div className="-mx-0.5 flex gap-1 overflow-x-auto px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {shortcuts.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={s.apply}
              className={cn(
                "h-6 shrink-0 rounded-full border px-2.5 text-[10.5px] font-bold transition-all active:scale-95",
                s.active
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "border-border/60 bg-zinc-50 text-muted-foreground hover:text-foreground dark:bg-zinc-900/60",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── جسم متكيّف حسب الوضع ── */}
      <div className="mt-2.5 flex-1 rounded-xl border border-border/50 bg-zinc-50/60 p-2 dark:bg-zinc-900/40">
        <div className="mb-1.5 flex items-center justify-between px-0.5">
          <button
            type="button"
            onClick={() => browse(-1)}
            className="grid size-6 place-items-center rounded-full text-muted-foreground transition hover:bg-zinc-200/70 hover:text-foreground dark:hover:bg-zinc-800"
            aria-label={isAr ? "تصفّح للخلف" : "Browse back"}
          >
            <ChevronRight className="size-3.5 rotate-180 rtl:rotate-0" />
          </button>
          <span className="text-[11px] font-bold text-foreground">{gridTitle}</span>
          <button
            type="button"
            onClick={() => browse(1)}
            disabled={browseNextDisabled}
            className="grid size-6 place-items-center rounded-full text-muted-foreground transition hover:bg-zinc-200/70 hover:text-foreground disabled:opacity-30 dark:hover:bg-zinc-800"
            aria-label={isAr ? "تصفّح للأمام" : "Browse forward"}
          >
            <ChevronLeft className="size-3.5 rotate-180 rtl:rotate-0" />
          </button>
        </div>
        {mode === "day" || mode === "week"
          ? renderDays()
          : mode === "month"
            ? renderMonths()
            : renderYears()}
      </div>

      {/* ── تذييل ── */}
      <div className="mt-2 flex items-center justify-between text-[10.5px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1 font-semibold">
          <CalendarCheck className="size-3 shrink-0 text-amber-500" />
          <span className="truncate">
            {mode === "week"
              ? isAr
                ? "اضغط على صف لاختيار أسبوع"
                : "Tap a row to pick a week"
              : mode === "day"
                ? isAr
                  ? "اضغط على يوم لعرض بياناته"
                  : "Tap a day to view it"
                : isAr
                  ? `اختر ${mode === "month" ? "شهرًا" : "سنة"} لعرض إجمالياتها`
                  : `Pick a ${mode} to view totals`}
          </span>
        </span>
        <Link
          to="/daily-journal"
          className="flex shrink-0 items-center gap-0.5 font-bold text-amber-600 hover:underline dark:text-amber-400"
        >
          {isAr ? "دفتر اليومية" : "Journal"}
          <ChevronLeft className="size-3 rotate-180 rtl:rotate-0" />
        </Link>
      </div>
    </div>
  );
}
