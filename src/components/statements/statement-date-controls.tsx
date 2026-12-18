/**
 * StatementDateControls — مكوّن التاريخ في شاشات الكشوفات.
 *
 * يوضع بجانب منتقي العميل/المورد مباشرة:
 *   1. حقلا «من / إلى» بنفس مكوّن التاريخ العادي المستخدم في نقطة البيع (PosDatePicker).
 *   2. زر صغير بأيقونة ونص («الفترة») يفتح مكوّن الفلترة الزمنية الخاص بلوحة التحكم
 *      (يوم / أسبوع / شهر / سنة) داخل نافذة منبثقة — فلا يظهر كاملًا في الشاشة.
 *
 * اختيار فترة من لوحة التحكم يملأ «من / إلى» تلقائيًا ببداية ونهاية الفترة.
 */
import { useMemo, useState } from "react";
import { CalendarRange, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PosDatePicker } from "@/components/commerce/pos-date-picker";
import { DashboardPeriodNavigator } from "@/components/dashboard/dashboard-period-navigator";
import {
  type DashboardPeriodMode,
  getDashboardPeriod,
  periodModeLabel,
  startOfDay,
} from "@/components/dashboard/dashboard-period";
import { cn } from "@/lib/utils";

export interface StatementDateControlsProps {
  from: string;
  to: string;
  lang: string;
  /** يُستدعى بالفترة الجديدة؛ preset = وضع لوحة التحكم أو "custom" أو "all". */
  onChange: (next: { from: string; to: string; preset: string }) => void;
  className?: string;
}

function parseDay(value: string): Date | null {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function StatementDateControls({
  from,
  to,
  lang,
  onChange,
  className,
}: StatementDateControlsProps) {
  const isAr = lang.startsWith("ar");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<DashboardPeriodMode>("month");
  const [anchor, setAnchor] = useState<Date>(() => parseDay(from) ?? startOfDay(new Date()));
  const now = new Date();

  // هل الفترة الحالية مطابقة لفترة لوحة التحكم المختارة؟ لعرض اسمها على الزر.
  const activeRange = useMemo(() => {
    if (!from || !to) return null;
    const range = getDashboardPeriod(mode, anchor);
    return range.startDay === from && range.endDay === to ? range : null;
  }, [from, to, mode, anchor]);

  const hasDates = Boolean(from || to);

  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-1.5", className)}>
      <PosDatePicker
        value={from}
        onChange={(value) => onChange({ from: value, to, preset: value || to ? "custom" : "all" })}
        lang={lang}
        label={isAr ? "من تاريخ" : "From"}
        allowEmpty
        responsive
        className="pos-date-responsive w-9 min-[780px]:w-[160px]"
        controlClassName="!min-w-0"
      />
      <PosDatePicker
        value={to}
        onChange={(value) =>
          onChange({ from, to: value, preset: from || value ? "custom" : "all" })
        }
        lang={lang}
        label={isAr ? "إلى تاريخ" : "To"}
        allowEmpty
        responsive
        className="pos-date-responsive w-9 min-[780px]:w-[160px]"
        controlClassName="!min-w-0"
      />

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors",
              activeRange
                ? "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-border/70 bg-surface text-muted-foreground hover:border-primary/40 hover:text-foreground",
            )}
            aria-label={isAr ? "فلترة بالفترة (يوم / أسبوع / شهر)" : "Filter by period"}
          >
            <CalendarRange className="size-3.5" aria-hidden />
            <span>
              {activeRange ? periodModeLabel(activeRange.mode, isAr) : isAr ? "الفترة" : "Period"}
            </span>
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
