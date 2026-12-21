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
import { type ReactNode, useEffect, useRef, useState } from "react";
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
  /** Footer link to the daily journal (dashboard only). Default: shown. */
  showJournalLink?: boolean;
  /**
   * Adds a «الكل» shortcut (record filters). While `active`, the navigator shows
   * no period as selected: the filter currently spans every date.
   */
  allShortcut?: { active: boolean; onSelect: () => void };
  /** Allows navigating and picking future periods (record filters may need them). */
  allowFuture?: boolean;
  /**
   * `modes` (dashboard): يوم/أسبوع/شهر/سنة في الرأس والاختصارات تحته.
   * `shortcuts` (فلاتر السجلات): الاختصارات نفسها في الرأس داخل شريط يتمرّر،
   * وكل اختصار يحدد وضع التنقّل — فلا تكرار.
   */
  layout?: "modes" | "shortcuts";
  /** زر إضافي في صف التنقّل بجانب زر العودة (مثل التثبيت). */
  headerAction?: ReactNode;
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
  showJournalLink = true,
  allShortcut,
  allowFuture = false,
  layout = "modes",
  headerAction,
}: DashboardPeriodNavigatorProps) {
  const today = startOfDay(now);
  const idle = Boolean(allShortcut?.active);
  const range: DashboardPeriodRange = getDashboardPeriod(mode, anchor);
  const currentRange = getDashboardPeriod(mode, today);
  const isCurrent = dateKey(range.start) === dateKey(currentRange.start);
  const canGoNext = allowFuture || range.end.getTime() <= currentRange.start.getTime();

  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const active = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (!strip || !active) return;
    const s = strip.getBoundingClientRect();
    const a = active.getBoundingClientRect();
    if (a.left < s.left || a.right > s.right) {
      strip.scrollBy({ left: a.left - s.left - (s.width - a.width) / 2, behavior: "smooth" });
    }
  }, [mode, anchor, idle]);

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
    mode?: DashboardPeriodMode;
  }> = [
    {
      key: "today",
      mode: "day",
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
      mode: "week",
      label: isAr ? "هذا الأسبوع" : "This week",
      active: mode === "week" && dateKey(startOfWeek(anchor)) === dateKey(startOfWeek(today)),
      apply: () => onChange("week", startOfWeek(today)),
    },
    {
      key: "month",
      mode: "month",
      label: isAr ? "هذا الشهر" : "This month",
      active: mode === "month" && dateKey(startOfMonth(anchor)) === dateKey(startOfMonth(today)),
      apply: () => onChange("month", startOfMonth(today)),
    },
    {
      key: "year",
      mode: "year",
      label: isAr ? "هذه السنة" : "This year",
      active: mode === "year" && anchor.getFullYear() === today.getFullYear(),
      apply: () => onChange("year", startOfYear(today)),
    },
  ];
  if (idle) for (const shortcut of shortcuts) shortcut.active = false;
  if (allShortcut) {
    shortcuts.push({
      key: "all",
      label: isAr ? "الكل" : "All",
      active: allShortcut.active,
      apply: allShortcut.onSelect,
    });
  }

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
          const weekSelected =
            !idle && mode === "week" && dateKey(rowStart) === dateKey(range.start);
          const rowFuture = !allowFuture && rowStart.getTime() > today.getTime();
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
                const isFuture = !allowFuture && cell.getTime() > today.getTime();
                const daySelected = !idle && mode === "day" && k === dateKey(anchor);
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
        const selected = !idle && mode === "month" && dateKey(first) === dateKey(range.start);
        const isNow = dateKey(first) === dateKey(startOfMonth(today));
        const future = !allowFuture && first.getTime() > today.getTime();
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
        const selected = !idle && mode === "year" && y === range.start.getFullYear();
        const isNow = y === today.getFullYear();
        const future = !allowFuture && y > today.getFullYear();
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
      <div className={cn("border-b border-border/50 pb-2.5", layout === "modes" && "space-y-2")}>
        {/* صف التنقّل: السابق · قائمة الأوضاع المصغّرة · العودة · التالي */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => step(-1)}
            className={navBtn}
            aria-label={isAr ? "الفترة السابقة" : "Previous period"}
          >
            <ChevronRight className="size-4 rotate-180 rtl:rotate-0" />
          </button>

          {layout === "shortcuts" ? (
            <div
              ref={stripRef}
              role="tablist"
              aria-label={isAr ? "اختصارات الفترة" : "Period shortcuts"}
              className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto rounded-full border border-border/70 bg-zinc-100/80 p-0.5 [scrollbar-width:none] dark:bg-zinc-900/70 [&::-webkit-scrollbar]:hidden"
            >
              {shortcuts.map((s) => {
                // الاختصار الذي يطابق وضع التنقّل الحالي (مثلًا شهر سابق ← «هذا الشهر»).
                const modeHint = !s.active && !idle && s.mode === mode && s.key !== "yesterday";
                return (
                  <button
                    key={s.key}
                    type="button"
                    role="tab"
                    aria-selected={s.active}
                    data-active={s.active || modeHint ? "true" : undefined}
                    onClick={s.apply}
                    className={cn(
                      "h-7 shrink-0 flex-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-bold transition-all active:scale-95",
                      s.active
                        ? "bg-gradient-to-r from-amber-500 to-amber-600 text-white shadow-sm"
                        : modeHint
                          ? "bg-background text-amber-700 shadow-2xs ring-1 ring-amber-500/40 dark:text-amber-300"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="relative grid min-w-0 flex-1 grid-cols-4 rounded-full border border-border/70 bg-zinc-100/80 p-0.5 dark:bg-zinc-900/70">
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
          )}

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
          {headerAction}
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

        {/* اختصارات سريعة — ممتدة على عرض الحاوية كاملًا */}
        {layout === "modes" && (
          <div
            className={cn(
              "grid gap-1",
              shortcuts.length > 5 ? "grid-cols-3 min-[420px]:grid-cols-6" : "grid-cols-5",
            )}
          >
            {shortcuts.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={s.apply}
                className={cn(
                  "h-7 min-w-0 truncate rounded-full border px-1 text-[10.5px] font-bold transition-all active:scale-95",
                  s.active
                    ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-border/60 bg-zinc-50 text-muted-foreground hover:text-foreground dark:bg-zinc-900/60",
                )}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── جسم متكيّف حسب الوضع ── */}
      <div className="mt-2.5 flex-1 rounded-xl border border-border/50 bg-zinc-50/60 p-2 dark:bg-zinc-900/40">
        {mode === "day" || mode === "week"
          ? renderDays()
          : mode === "month"
            ? renderMonths()
            : renderYears()}
      </div>

      {/* ── تذييل ── */}
      <div className="mt-2 flex items-center justify-between text-[10.5px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
          {isCurrent && !idle ? (
            <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
          ) : (
            <CalendarCheck className="size-3 shrink-0 text-amber-500" />
          )}
          <span className="truncate font-bold text-foreground">
            {idle ? (isAr ? "كل التواريخ" : "All dates") : formatPeriodLabel(range, isAr, now)}
          </span>
          {!idle && periodDays > 1 && (
            <span className="shrink-0 text-muted-foreground">
              · {d(periodDays)} {isAr ? "يومًا" : "days"}
            </span>
          )}
        </span>
        {showJournalLink && (
          <Link
            to="/daily-journal"
            className="flex shrink-0 items-center gap-0.5 font-bold text-amber-600 hover:underline dark:text-amber-400"
          >
            {isAr ? "دفتر اليومية" : "Journal"}
            <ChevronLeft className="size-3 rotate-180 rtl:rotate-0" />
          </Link>
        )}
      </div>
    </div>
  );
}
