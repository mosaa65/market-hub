/**
 * RecordsDateRangeFilter — مكوّن التاريخ الموحّد لفلترة السجلات.
 *
 * هو المكوّن المعتمد لكل فلتر من نوع `date-range` داخل شيت الفلترة
 * (RecordsFilterPanel): المبيعات، المشتريات، المرتجعات، سندات القبض والصرف،
 * الطحن والتشغيل، التحويلات، الكشوفات… فأي تحسين هنا يصل للنظام كله.
 *
 * طريقتان للاختيار، والقيمة دائمًا `{ from, to }` بصيغة YYYY-MM-DD شاملة الطرفين:
 *   1. «فترة»   → حاوية لوحة التحكم نفسها (DashboardPeriodNavigator):
 *                  يوم / أسبوع / شهر / سنة، تنقّل للسابق والتالي، عودة للحالية،
 *                  واختصارات اليوم · أمس · الأسبوع · الشهر · السنة · الكل.
 *   2. «من — إلى» → حقلا تاريخ (PosDatePicker) مع مدد جاهزة
 *                  (آخر 7 / 30 / 90 يومًا، من بداية السنة، السنة الماضية).
 *
 * يفتح على الطريقة التي تطابق القيمة الحالية: قيمة تساوي يومًا/أسبوعًا/شهرًا/سنة
 * كاملة تفتح «فترة» على ذلك الوضع، وأي مدى آخر يفتح «من — إلى».
 */
import { useMemo, useState } from "react";
import { CalendarClock, CalendarRange, History, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  type DateRangeValue,
  describeDateRange,
  inclusiveDays,
  matchPeriod,
  parseDay,
} from "@/components/ui/records-date-range";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { DashboardPeriodNavigator } from "@/components/dashboard/dashboard-period-navigator";
import {
  type DashboardPeriodMode,
  addDays,
  dateKey,
  getDashboardPeriod,
  startOfDay,
  startOfYear,
} from "@/components/dashboard/dashboard-period";

export interface RecordsDateRangeFilterProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue | undefined) => void;
  lang: string;
  label?: string;
  className?: string;
}

export function RecordsDateRangeFilter({
  value,
  onChange,
  lang,
  className,
}: RecordsDateRangeFilterProps) {
  const isAr = lang.startsWith("ar");
  const now = useMemo(() => new Date(), []);
  const today = startOfDay(now);
  const hasValue = Boolean(value.from || value.to);
  const matched = matchPeriod(value);

  const [tab, setTab] = useState<"period" | "range">(() =>
    hasValue && !matched ? "range" : "period",
  );
  const [mode, setMode] = useState<DashboardPeriodMode>(matched?.mode ?? "month");
  const [anchor, setAnchor] = useState<Date>(() => matched?.anchor ?? today);

  const from = value.from ?? "";
  const to = value.to ?? "";
  const fromDate = parseDay(from);
  const toDate = parseDay(to);
  const dayCount = fromDate && toDate ? inclusiveDays(fromDate, toDate) : null;

  /** Keeps from ≤ to whichever field the user edited last. */
  const commitRange = (nextFrom: string, nextTo: string) => {
    if (!nextFrom && !nextTo) return onChange(undefined);
    const a = parseDay(nextFrom);
    const b = parseDay(nextTo);
    if (a && b && a.getTime() > b.getTime()) [nextFrom, nextTo] = [nextTo, nextFrom];
    onChange({ from: nextFrom || undefined, to: nextTo || undefined });
  };

  const presets: Array<{ key: string; label: string; from: string; to: string }> = [
    {
      key: "7",
      label: isAr ? "آخر 7 أيام" : "Last 7 days",
      from: dateKey(addDays(today, -6)),
      to: dateKey(today),
    },
    {
      key: "30",
      label: isAr ? "آخر 30 يومًا" : "Last 30 days",
      from: dateKey(addDays(today, -29)),
      to: dateKey(today),
    },
    {
      key: "90",
      label: isAr ? "آخر 90 يومًا" : "Last 90 days",
      from: dateKey(addDays(today, -89)),
      to: dateKey(today),
    },
    {
      key: "ytd",
      label: isAr ? "من بداية السنة" : "Year to date",
      from: dateKey(startOfYear(today)),
      to: dateKey(today),
    },
    {
      key: "last-year",
      label: isAr ? "السنة الماضية" : "Last year",
      from: `${today.getFullYear() - 1}-01-01`,
      to: `${today.getFullYear() - 1}-12-31`,
    },
  ];

  const tabs = [
    { key: "period" as const, label: isAr ? "فترة" : "Period", icon: CalendarRange },
    { key: "range" as const, label: isAr ? "من — إلى" : "From — to", icon: CalendarClock },
  ];

  return (
    <div className={cn("space-y-2.5", className)} dir={isAr ? "rtl" : "ltr"}>
      {/* الملخّص + طريقة الاختيار في صف واحد */}
      <div className="flex items-center gap-2">
        <div
          className={cn(
            "flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-full border px-1.5 pe-3 transition-colors",
            hasValue ? "border-amber-500/35 bg-amber-500/[0.07]" : "border-border/70 bg-surface/60",
          )}
        >
          <span
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full",
              hasValue
                ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                : "bg-muted text-muted-foreground",
            )}
          >
            <History className="size-3.5" aria-hidden />
          </span>
          <span
            className="min-w-0 flex-1 truncate text-xs font-bold text-foreground"
            aria-live="polite"
          >
            {describeDateRange(value, lang)}
          </span>
          {dayCount && dayCount > 1 ? (
            <span className="shrink-0 rounded-full bg-background/80 px-2 py-0.5 font-mono text-[10px] font-bold text-muted-foreground tabular-nums">
              {toSystemDigits(String(dayCount))} {isAr ? "يومًا" : "days"}
            </span>
          ) : null}
          {hasValue && (
            <button
              type="button"
              onClick={() => onChange(undefined)}
              className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition hover:bg-background hover:text-foreground"
              aria-label={isAr ? "مسح التاريخ" : "Clear date"}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label={isAr ? "طريقة اختيار التاريخ" : "Date selection mode"}
          className="flex shrink-0 rounded-full border border-border/70 bg-zinc-100/80 p-0.5 dark:bg-zinc-900/70"
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const selected = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(item.key)}
                className={cn(
                  "inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition-colors",
                  selected
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                <span className="hidden min-[380px]:inline">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === "period" ? (
        <DashboardPeriodNavigator
          mode={mode}
          anchor={anchor}
          now={now}
          isAr={isAr}
          showJournalLink={false}
          allShortcut={{ active: !hasValue, onSelect: () => onChange(undefined) }}
          className="shadow-none sm:rounded-2xl"
          onChange={(nextMode, nextAnchor) => {
            setMode(nextMode);
            setAnchor(nextAnchor);
            const range = getDashboardPeriod(nextMode, nextAnchor);
            onChange({ from: range.startDay, to: range.endDay });
          }}
        />
      ) : (
        <div className="space-y-2.5 rounded-2xl border border-border/70 bg-white p-3 dark:bg-card">
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0 space-y-1">
              <span className="block text-[10.5px] font-bold text-muted-foreground">
                {isAr ? "من تاريخ" : "From"}
              </span>
              <PosDatePicker
                value={from}
                onChange={(next) => commitRange(next, to)}
                lang={lang}
                label={isAr ? "من تاريخ" : "From"}
                allowEmpty
                compactMobile={false}
                className="w-full"
                controlClassName="!min-w-0 w-full"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <span className="block text-[10.5px] font-bold text-muted-foreground">
                {isAr ? "إلى تاريخ" : "To"}
              </span>
              <PosDatePicker
                value={to}
                onChange={(next) => commitRange(from, next)}
                lang={lang}
                label={isAr ? "إلى تاريخ" : "To"}
                allowEmpty
                compactMobile={false}
                className="w-full"
                controlClassName="!min-w-0 w-full"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1 min-[420px]:grid-cols-3 sm:grid-cols-5">
            {presets.map((preset) => {
              const active = preset.from === from && preset.to === to;
              return (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => onChange({ from: preset.from, to: preset.to })}
                  className={cn(
                    "h-8 min-w-0 truncate rounded-full border px-2 text-[10.5px] font-bold transition-all active:scale-95",
                    active
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      : "border-border/60 bg-zinc-50 text-muted-foreground hover:text-foreground dark:bg-zinc-900/60",
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <p className="text-[10.5px] leading-relaxed text-muted-foreground">
            {isAr
              ? "اترك أحد الحقلين فارغًا لفلترة «منذ» أو «حتى» تاريخ. ولتاريخ محدد اختر «فترة» ثم «يوم»."
              : "Leave one field empty to filter since or until a date."}
          </p>
        </div>
      )}
    </div>
  );
}
