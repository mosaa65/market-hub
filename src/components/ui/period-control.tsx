/**
 * PeriodControl — منتقي الفترة المشترك بين الكشوفات والتقارير.
 *
 * نُقل كما هو من `StatementDateControls` (الذي صار غلافًا يعيد تصديره)، ويجمع
 * مكوّني النظام: `PosDatePicker` لإدخال «من / إلى» يدويًا، و`DashboardPeriodNavigator`
 * للتنقل بالفترة (يوم / أسبوع / شهر / سنة) كما في لوحة التحكم.
 *
 * الإضافة الوحيدة خصائص اختيارية للمقارنة (`compare` و`onCompareChange`):
 * من لا يمرّرها — كالكشوفات — يرى المكوّن كما كان تمامًا.
 */
import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, CalendarRange, Check, Keyboard, X } from "lucide-react";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DashboardPeriodNavigator } from "@/components/dashboard/dashboard-period-navigator";
import {
  type DashboardPeriodMode,
  getDashboardPeriod,
  periodModeLabel,
  startOfDay,
} from "@/components/dashboard/dashboard-period";
import { datePresetLabel, datePresetMode, matchDatePreset } from "@/lib/records/date-presets";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  REPORT_COMPARE_MODES,
  compareModeLabel,
  resolveComparePeriod,
  type ReportCompareMode,
} from "@/lib/reports/report-period";
import { cn } from "@/lib/utils";

export interface PeriodControlProps {
  from: string;
  to: string;
  lang: string;
  /** يُستدعى بالفترة الجديدة؛ preset = وضع لوحة التحكم أو "custom" أو "all". */
  onChange: (next: { from: string; to: string; preset: string }) => void;
  showPeriod?: boolean;
  embedded?: boolean;
  className?: string;
  /** وضع المقارنة الحالي. يظهر منتقي المقارنة فقط عند تمرير `onCompareChange`. */
  compare?: ReportCompareMode;
  onCompareChange?: (mode: ReportCompareMode) => void;
  /** وضع «كما في تاريخ» لتقارير الأرصدة والتقييم وأعمار الذمم (اختياري). */
  asOf?: string;
  onAsOfChange?: (day: string) => void;
}

function parseDay(value: string): Date | null {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

const triggerBase =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50";
const triggerIdle =
  "border-border/70 bg-surface text-muted-foreground hover:border-primary/40 hover:text-foreground";
const triggerActive = "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300";

const inputClass =
  "h-10 w-full rounded-xl border border-border/70 bg-surface px-3 font-mono text-sm text-foreground transition-[border-color,box-shadow] focus:border-primary/60 focus:outline-none focus:ring-4 focus:ring-primary/12";

/** فترة المقارنة نصًّا قصيرًا: «01/11 → 30/11» بأرقام النظام. */
function compareRangeText(from: string, to: string, mode: ReportCompareMode): string | null {
  const range = resolveComparePeriod({ from, to }, mode);
  if (!range) return null;
  return [range.from, range.to].map((day) => toSystemDigits(day)).join(" → ");
}

function CompareOptions({
  value,
  onChange,
  from,
  to,
  isAr,
}: {
  value: ReportCompareMode;
  onChange: (mode: ReportCompareMode) => void;
  from: string;
  to: string;
  isAr: boolean;
}) {
  const hasRange = Boolean(from && to);
  return (
    <div className="space-y-1.5">
      <span className="flex items-center gap-1.5 px-1 text-[10.5px] font-semibold text-muted-foreground">
        <ArrowLeftRight className="size-3" aria-hidden />
        {isAr ? "المقارنة" : "Compare with"}
      </span>
      <div
        className="flex flex-wrap gap-1.5"
        role="radiogroup"
        aria-label={isAr ? "المقارنة" : "Compare with"}
      >
        {REPORT_COMPARE_MODES.filter((mode) => mode !== "custom").map((mode) => {
          const selected = mode === value;
          const disabled = mode !== "none" && !hasRange;
          const hint = mode === "none" ? null : compareRangeText(from, to, mode);
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onChange(mode)}
              title={hint ?? undefined}
              className={cn(
                "inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40",
                selected
                  ? "border-primary/45 bg-primary/12 text-primary"
                  : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground",
              )}
            >
              {selected ? <Check className="size-3" aria-hidden /> : null}
              {compareModeLabel(mode, isAr)}
            </button>
          );
        })}
      </div>
      {value !== "none" && compareRangeText(from, to, value) ? (
        <p className="px-1 text-[10.5px] text-muted-foreground" dir="ltr">
          {compareRangeText(from, to, value)}
        </p>
      ) : null}
      {!hasRange ? (
        <p className="px-1 text-[10.5px] text-muted-foreground">
          {isAr ? "حدّد فترة للتقرير لتفعيل المقارنة." : "Pick a period to enable comparison."}
        </p>
      ) : null}
    </div>
  );
}

export function PeriodControl({
  from,
  to,
  lang,
  onChange,
  showPeriod = true,
  embedded = false,
  className,
  compare = "none",
  onCompareChange,
  asOf,
  onAsOfChange,
}: PeriodControlProps) {
  const isAr = lang.startsWith("ar");
  if (onAsOfChange) {
    return (
      <div className={cn("inline-flex flex-wrap items-center gap-1.5", embedded ? "" : "rounded-full border border-border/70 bg-surface px-2 py-1", className)}>
        <span className="px-1.5 text-[11px] font-semibold text-muted-foreground">
          {isAr ? "كما في" : "As of"}
        </span>
        <PosDatePicker
          value={asOf ?? ""}
          onChange={onAsOfChange}
          allowEmpty
          className="h-8 rounded-full border-border/70 bg-background px-3 font-mono text-xs"
          controlClassName="min-w-[9.5rem]"
        />
      </div>
    );
  }
  const [manualOpen, setManualOpen] = useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [mode, setMode] = useState<DashboardPeriodMode>(() => {
    const preset = matchDatePreset(from, to);
    return preset ? datePresetMode(preset) : "month";
  });
  const [anchor, setAnchor] = useState<Date>(() => parseDay(from) ?? startOfDay(new Date()));
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const now = new Date();

  // كل فتح للإدخال اليدوي يبدأ من الفترة المطبّقة حاليًا.
  useEffect(() => {
    if (manualOpen) {
      setDraftFrom(from);
      setDraftTo(to);
    }
  }, [manualOpen, from, to]);

  // الفترة الحالية مطابقة لفترة لوحة التحكم المختارة؟ لعرض اسمها على الزر.
  const activeRange = useMemo(() => {
    if (!from || !to) return null;
    const range = getDashboardPeriod(mode, anchor);
    return range.startDay === from && range.endDay === to ? range : null;
  }, [from, to, mode, anchor]);
  const matchedPreset = useMemo(() => matchDatePreset(from, to), [from, to]);

  const hasDates = Boolean(from || to);
  const isManual = hasDates && !activeRange && !matchedPreset;
  const periodLabel = matchedPreset
    ? datePresetLabel(matchedPreset, isAr)
    : activeRange
      ? periodModeLabel(activeRange.mode, isAr)
      : isAr
        ? "الفترة"
        : "Period";
  const manualLabel = isManual
    ? [from, to]
        .filter(Boolean)
        .map((day) => toSystemDigits(day))
        .join(" → ")
    : isAr
      ? "إدخال يدوي"
      : "Manual dates";
  const draftInvalid = Boolean(draftFrom && draftTo && draftFrom > draftTo);

  if (embedded) {
    const rangeValue = (nextFrom: string, nextTo: string) => ({
      from: nextFrom,
      to: nextTo,
      preset: matchDatePreset(nextFrom, nextTo) ?? (nextFrom || nextTo ? "custom" : "all"),
    });

    return (
      <div className={cn("space-y-3", className)}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
              {isAr ? "من تاريخ" : "From"}
            </span>
            <PosDatePicker
              value={from}
              onChange={(value) => onChange(rangeValue(value, to))}
              lang={lang}
              label={isAr ? "من تاريخ" : "From"}
              compactMobile={false}
              allowEmpty
              className="w-full"
              controlClassName="min-w-0"
            />
          </label>
          <label className="space-y-1">
            <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
              {isAr ? "إلى تاريخ" : "To"}
            </span>
            <PosDatePicker
              value={to}
              onChange={(value) => onChange(rangeValue(from, value))}
              lang={lang}
              label={isAr ? "إلى تاريخ" : "To"}
              compactMobile={false}
              allowEmpty
              className="w-full"
              controlClassName="min-w-0"
            />
          </label>
        </div>
        <DashboardPeriodNavigator
          mode={mode}
          anchor={anchor}
          now={now}
          isAr={isAr}
          onChange={(nextMode, nextAnchor) => {
            setMode(nextMode);
            setAnchor(nextAnchor);
            const range = getDashboardPeriod(nextMode, nextAnchor);
            onChange({ from: range.startDay, to: range.endDay, preset: nextMode });
          }}
          className="shadow-none"
        />
        {onCompareChange ? (
          <CompareOptions
            value={compare}
            onChange={onCompareChange}
            from={from}
            to={to}
            isAr={isAr}
          />
        ) : null}
      </div>
    );
  }

  if (!showPeriod) return null;

  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2.5", className)}>
      {/* 1) إدخال التاريخ يدويًا */}
      <Popover open={manualOpen} onOpenChange={setManualOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(triggerBase, isManual ? triggerActive : triggerIdle, "max-w-[15rem]")}
            aria-label={isAr ? "إدخال التاريخ يدويًا" : "Enter dates manually"}
          >
            <Keyboard className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate" dir={isManual ? "ltr" : undefined}>
              {manualLabel}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          className="w-[min(92vw,20rem)] rounded-2xl border border-border/70 bg-popover p-3.5 shadow-xl"
        >
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (draftInvalid) return;
              onChange({
                from: draftFrom,
                to: draftTo,
                preset: draftFrom || draftTo ? "custom" : "all",
              });
              setManualOpen(false);
            }}
          >
            <p className="text-xs font-bold text-foreground">
              {isAr ? "إدخال الفترة يدويًا" : "Enter the period"}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
                  {isAr ? "من تاريخ" : "From"}
                </span>
                <PosDatePicker
                  value={draftFrom}
                  onChange={(value) => {
                    setDraftFrom(value);
                    if (value && draftTo && value > draftTo) setDraftTo(value);
                  }}
                  lang={lang}
                  label={isAr ? "من تاريخ" : "From"}
                  compactMobile={false}
                  allowEmpty
                  className={inputClass}
                  controlClassName="min-w-0"
                />
              </label>
              <label className="space-y-1">
                <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
                  {isAr ? "إلى تاريخ" : "To"}
                </span>
                <PosDatePicker
                  value={draftTo}
                  onChange={(value) => {
                    setDraftTo(value);
                    if (value && draftFrom && value < draftFrom) setDraftFrom(value);
                  }}
                  lang={lang}
                  label={isAr ? "إلى تاريخ" : "To"}
                  compactMobile={false}
                  allowEmpty
                  className={inputClass}
                  controlClassName="min-w-0"
                />
              </label>
            </div>
            {draftInvalid && (
              <p className="text-[11px] text-amber-700">
                {isAr ? "تاريخ البداية بعد تاريخ النهاية." : "Start date is after end date."}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={draftInvalid}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-foreground text-xs font-bold text-background transition hover:opacity-95 active:scale-[0.98] disabled:opacity-40"
              >
                <Check className="size-3.5 text-primary" aria-hidden />
                {isAr ? "تطبيق" : "Apply"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftFrom("");
                  setDraftTo("");
                }}
                className="h-9 rounded-xl border border-border/80 bg-background px-3 text-xs font-bold text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                {isAr ? "مسح" : "Clear"}
              </button>
            </div>
          </form>
        </PopoverContent>
      </Popover>

      {/* 2) مكوّن الفترة الخاص بلوحة التحكم */}
      <Popover open={periodOpen} onOpenChange={setPeriodOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(triggerBase, activeRange || matchedPreset ? triggerActive : triggerIdle)}
            aria-label={isAr ? "فلترة بالفترة (يوم / أسبوع / شهر)" : "Filter by period"}
          >
            <CalendarRange className="size-3.5" aria-hidden />
            <span>{periodLabel}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={8}
          className="w-[min(92vw,22rem)] border-0 bg-transparent p-0 shadow-none"
        >
          <DashboardPeriodNavigator
            mode={mode}
            anchor={anchor}
            now={now}
            isAr={isAr}
            onChange={(nextMode, nextAnchor) => {
              setMode(nextMode);
              setAnchor(nextAnchor);
              const range = getDashboardPeriod(nextMode, nextAnchor);
              onChange({ from: range.startDay, to: range.endDay, preset: nextMode });
            }}
            className="shadow-xl"
          />
        </PopoverContent>
      </Popover>

      {/* 3) المقارنة (التقارير فقط) */}
      {onCompareChange ? (
        <Popover open={compareOpen} onOpenChange={setCompareOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className={cn(triggerBase, compare !== "none" ? triggerActive : triggerIdle)}
              aria-label={isAr ? "المقارنة بفترة أخرى" : "Compare with another period"}
            >
              <ArrowLeftRight className="size-3.5" aria-hidden />
              <span className="max-w-[11rem] truncate">
                {compare === "none"
                  ? isAr
                    ? "مقارنة"
                    : "Compare"
                  : compareModeLabel(compare, isAr)}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            sideOffset={8}
            className="w-[min(92vw,22rem)] rounded-2xl border border-border/70 bg-popover p-3.5 shadow-xl"
          >
            <CompareOptions
              value={compare}
              onChange={(mode) => {
                onCompareChange(mode);
                setCompareOpen(false);
              }}
              from={from}
              to={to}
              isAr={isAr}
            />
          </PopoverContent>
        </Popover>
      ) : null}

      {hasDates && (
        <button
          type="button"
          onClick={() => onChange({ from: "", to: "", preset: "all" })}
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600"
          title={isAr ? "مسح التاريخ" : "Clear dates"}
          aria-label={isAr ? "مسح التاريخ" : "Clear dates"}
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
