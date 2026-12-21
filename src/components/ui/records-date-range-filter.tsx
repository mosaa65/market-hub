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
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import {
  CalendarClock,
  CalendarRange,
  History,
  Infinity as InfinityIcon,
  Pin,
  X,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import {
  type DateRangeValue,
  describeDateRange,
  describePin,
  describePinLabel,
  inclusiveDays,
  matchPeriod,
  parseDay,
  rangePresets,
  readDatePin,
  resolvePin,
  sameDateRange,
  subscribeDatePins,
  writeDatePin,
} from "@/components/ui/records-date-range";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { DashboardPeriodNavigator } from "@/components/dashboard/dashboard-period-navigator";
import {
  type DashboardPeriodMode,
  getDashboardPeriod,
  startOfDay,
} from "@/components/dashboard/dashboard-period";

export interface RecordsDateRangeFilterProps {
  value: DateRangeValue;
  onChange: (value: DateRangeValue | undefined) => void;
  lang: string;
  label?: string;
  className?: string;
  /**
   * مفتاح تثبيت الفلتر لهذه الواجهة (انظر `dateFilterPinScope`). عند تمريره يظهر
   * زر «تثبيت» فيفتح الواجهة دائمًا على الفترة المثبّتة (نسبيًا: اليوم يبقى اليوم).
   */
  pinScope?: string;
}

const NO_PIN = () => null;

function useDatePin(scope?: string) {
  const getSnapshot = useCallback(() => (scope ? localStorageRaw(scope) : null), [scope]);
  const raw = useSyncExternalStore(subscribeDatePins, getSnapshot, NO_PIN);
  return useMemo(() => (scope && raw ? readDatePin(scope) : null), [scope, raw]);
}

function localStorageRaw(scope: string): string | null {
  const pin = readDatePin(scope);
  return pin ? JSON.stringify(pin) : null;
}

export function RecordsDateRangeFilter({
  value,
  onChange,
  lang,
  className,
  pinScope,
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

  const presets = rangePresets(today, isAr);

  // ─── التثبيت ───
  const pin = useDatePin(pinScope);
  const pinnedValue = pin ? resolvePin(pin, today) : undefined;
  const pinMatches = Boolean(pin) && sameDateRange(pinnedValue, value);
  const pinLabel = pin ? describePinLabel(pin, lang) : "";
  const togglePin = () => {
    if (!pinScope) return;
    writeDatePin(pinScope, pinMatches ? null : describePin(value, today));
  };
  const pinTitle = pinMatches
    ? isAr
      ? "مثبّت لهذه الواجهة — اضغط لإلغاء التثبيت"
      : "Pinned for this screen — click to unpin"
    : pin
      ? isAr
        ? `المثبّت حاليًا: ${pinLabel} — اضغط لتثبيت الاختيار الحالي بدلًا منه`
        : `Pinned: ${pinLabel} — click to pin the current choice instead`
      : isAr
        ? "تثبيت هذا التاريخ: تفتح الواجهة عليه دائمًا"
        : "Pin this date: the screen always opens on it";
  const pinButton = pinScope ? (
    <button
      type="button"
      onClick={togglePin}
      aria-pressed={pinMatches}
      title={pinTitle}
      aria-label={pinTitle}
      className={cn(
        "relative grid size-8 shrink-0 place-items-center rounded-full border transition-all active:scale-90",
        pinMatches
          ? "border-transparent bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-sm"
          : "border-border/70 bg-white text-muted-foreground hover:border-amber-500/40 hover:text-amber-600 dark:bg-zinc-900",
      )}
    >
      {pinMatches ? <Pin className="size-3.5 fill-current" /> : <Pin className="size-3.5" />}
      {pin && !pinMatches && (
        <span className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-background" />
      )}
    </button>
  ) : null;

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
            "border-amber-500/35 bg-gradient-to-l from-amber-500/[0.10] via-amber-500/[0.05] to-transparent",
          )}
        >
          <span
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-full",
              "bg-gradient-to-tr from-amber-500 to-amber-600 text-white shadow-sm",
            )}
          >
            {hasValue ? (
              <History className="size-3.5" aria-hidden />
            ) : (
              <InfinityIcon className="size-4" aria-hidden />
            )}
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
          {pinMatches && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <Pin className="size-2.5 fill-current" aria-hidden />
              {isAr ? "مثبّت" : "Pinned"}
            </span>
          )}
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
          layout="shortcuts"
          headerAction={pinButton}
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
          {pinButton && (
            <div className="flex items-center justify-between gap-2 border-b border-border/50 pb-2.5">
              <span className="text-[11px] font-bold text-foreground">
                {isAr ? "مدى مخصّص" : "Custom range"}
              </span>
              {pinButton}
            </div>
          )}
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
