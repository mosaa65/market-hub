import * as React from "react";
import { FilterOptionPicker } from "@/components/ui/filter-option-picker";
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  Hash,
  ListFilter,
  RotateCcw,
  Search,
  Settings2,
  ToggleLeft,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { VortexFilterSheet, VortexFilterSection } from "@/components/vortex-ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { FilterDefinition, FilterValues, SortOption } from "@/components/ui/table-toolbar";
import {
  DATE_PRESETS,
  datePresetLabel,
  isDatePreset,
  matchDatePreset,
  resolveDatePreset,
  type DatePreset,
} from "@/lib/records/date-presets";
import { useRecordsFilterSettings } from "@/lib/records/filter-settings";
import { toast } from "@/components/ui/sonner";
import { RecordsDateRangeFilter } from "@/components/ui/records-date-range-filter";
import { dateFilterPinScope } from "@/components/ui/records-date-range";

/**
 * Filter and sort panels shared by every records screen.
 *
 * Axis 10: BOTH panels now wear the «شيت الفلترة الجانبي المتقدم» skin — the
 * VortexFilterSheet chrome the operators already love (icon with a live count
 * badge, «N مفعل» pill, spring side sheet, swipe-to-dismiss) — replacing the
 * plain Modal they used before.
 *
 * Footer order is fixed by the plan: **Apply on the trailing (right) side as
 * a wide solid button with a check icon, Reset on the leading (left) side in
 * grey** — matching the gallery sheet exactly.
 *
 * Option presentation follows one rule:
 *  - ≤ 4 options → segment chips (the elegant boolean-check pattern);
 *  - > 4 options → a COLLAPSED dropdown list — closed by default, opens like
 *    any normal list when tapped (never an always-open wall of buttons).
 *
 * A **draft** still only commits on "Apply", so tapping through the controls
 * does not refetch five times.
 */

const controlClass =
  "h-11 w-full rounded-full border border-border/70 bg-surface px-4 text-sm text-foreground shadow-[inset_0_1px_0_0_oklch(1_0_0/0.06)] transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-muted-foreground/70 hover:border-primary/30 hover:bg-surface focus:border-primary/60 focus:bg-surface focus:outline-none focus:ring-4 focus:ring-primary/12";

function countActive(values: FilterValues): number {
  return Object.values(values).filter((value) => {
    if (value == null) return false;
    if (typeof value === "string") return value !== "";
    return Boolean(value.from || value.to);
  }).length;
}

function filterIcon(type: FilterDefinition["type"]) {
  const Icon =
    type === "date-range"
      ? CalendarDays
      : type === "text"
        ? Search
        : type === "boolean"
          ? ToggleLeft
          : type === "number-range"
            ? Hash
            : ListFilter;
  return <Icon className="size-3.5" aria-hidden />;
}

export interface RecordsFilterPanelProps {
  open: boolean;
  onClose: () => void;
  definitions: FilterDefinition[];
  values: FilterValues;
  onSubmit: (values: FilterValues) => void;
  title?: string;
  /** Custom date controls for screens with a dedicated range/period navigator. */
  dateRangeControl?: (
    value: FilterValues[string],
    onChange: (value: FilterValues[string]) => void,
  ) => React.ReactNode;
  /**
   * مفتاح حفظ إعدادات الفلترة لهذه الشاشة (مثل "sales"). عند تمريره يظهر زر
   * الإعدادات في رأس الشيت، ويُحفظ فيه مثلًا «الفترة الافتراضية عند الفتح».
   */
  settingsScope?: string;
}

export function RecordsFilterPanel({
  open,
  onClose,
  definitions,
  values,
  onSubmit,
  title,
  dateRangeControl,
  settingsScope,
}: RecordsFilterPanelProps) {
  const { t, dir } = useI18n();
  const isAr = dir === "rtl";
  const [draft, setDraft] = React.useState<FilterValues>(values);
  /* الشيت نفسه يتبدّل بين عرضين بدل فتح نافذة فوق نافذة: «الفلاتر» و«الإعدادات».
   * فلا يحدث تداخل بين طبقتين، والرجوع من الإعدادات يعيد الفلاتر كما تركها. */
  const [view, setView] = React.useState<"filters" | "settings">("filters");
  const { settings, save } = useRecordsFilterSettings(settingsScope);
  const [settingsDraft, setSettingsDraft] = React.useState<DatePreset | null>(
    settings.defaultDatePreset,
  );

  const dateDefinition = definitions.find((definition) => definition.type === "date-range");
  const showSettings = Boolean(settingsScope && dateDefinition);

  // Re-seed on every open so the sheet always reflects what is applied.
  React.useEffect(() => {
    if (open) {
      setDraft(values);
      setView("filters");
    }
  }, [open, values]);

  const openSettings = () => {
    setSettingsDraft(settings.defaultDatePreset);
    setView("settings");
  };

  const saveSettings = () => {
    save({ ...settings, defaultDatePreset: settingsDraft });
    // نعكس الإعداد على المسودة فوراً ليرى المستخدم أثره قبل التطبيق.
    if (dateDefinition) {
      setDraft((prev) => ({
        ...prev,
        [dateDefinition.key]: settingsDraft ? resolveDatePreset(settingsDraft) : undefined,
      }));
    }
    toast.success(isAr ? "تم حفظ إعدادات الفلترة" : "Filter settings saved");
    setView("filters");
  };

  const activeCount = countActive(draft);
  const inSettings = showSettings && view === "settings";

  const settingsButton = showSettings ? (
    <button
      type="button"
      onClick={() => (inSettings ? setView("filters") : openSettings())}
      aria-pressed={inSettings}
      title={isAr ? "إعدادات الفلترة" : "Filter settings"}
      aria-label={isAr ? "إعدادات الفلترة" : "Filter settings"}
      className={cn(
        "relative grid size-8 shrink-0 place-items-center rounded-full border shadow-sm transition-all duration-200 active:scale-90 sm:size-9",
        inSettings
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border bg-background text-muted-foreground hover:border-primary/30 hover:text-foreground",
      )}
    >
      <Settings2 className="size-4" aria-hidden />
      {settings.defaultDatePreset && !inSettings ? (
        <span className="absolute -top-0.5 -end-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-background" />
      ) : null}
    </button>
  ) : null;

  if (inSettings) {
    const options: Array<{ value: DatePreset | null; label: string; hint: string }> = [
      {
        value: null,
        label: isAr ? "كل السجلات" : "All records",
        hint: isAr ? "بدون فلترة تاريخ" : "No date filter",
      },
      ...DATE_PRESETS.map((preset) => {
        const range = resolveDatePreset(preset);
        return {
          value: preset,
          label: datePresetLabel(preset, isAr),
          hint: range.from === range.to ? range.from : `${range.from} → ${range.to}`,
        };
      }),
    ];
    return (
      <VortexFilterSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={isAr ? "إعدادات الفلترة" : "Filter settings"}
        subtitle={isAr ? "تُحفظ على هذا الجهاز وتُطبَّق عند كل فتح للشاشة" : "Saved on this device"}
        icon={<Settings2 className="size-4.5" />}
        headerAction={settingsButton}
        footer={
          <div className="flex w-full items-center gap-2 pt-2">
            <button
              type="button"
              onClick={saveSettings}
              className="flex h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl bg-foreground text-xs font-bold text-background shadow-lg shadow-foreground/15 transition hover:opacity-95 active:scale-[0.98] sm:text-sm"
            >
              <Check className="size-4 text-primary" />
              <span>{isAr ? "حفظ الإعداد" : "Save settings"}</span>
            </button>
            <button
              type="button"
              onClick={() => setView("filters")}
              className="flex h-12 cursor-pointer items-center gap-1.5 rounded-2xl border border-border/80 bg-background px-4 text-xs font-bold text-foreground shadow-xs transition hover:bg-muted active:scale-[0.98] sm:text-sm"
            >
              <ArrowRight className="size-3.5 ltr:rotate-180" />
              <span>{isAr ? "رجوع للفلاتر" : "Back to filters"}</span>
            </button>
          </div>
        }
      >
        <VortexFilterSection
          title={isAr ? "الفترة الافتراضية عند فتح الشاشة" : "Default period on open"}
          icon={<CalendarClock className="size-3.5" aria-hidden />}
        >
          <div
            className="grid grid-cols-2 gap-2"
            role="radiogroup"
            aria-label={isAr ? "الفترة الافتراضية" : "Default period"}
          >
            {options.map((option) => {
              const selected = option.value === settingsDraft;
              return (
                <button
                  key={option.value ?? "all"}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setSettingsDraft(option.value)}
                  className={cn(
                    "flex min-w-0 flex-col items-start gap-0.5 rounded-2xl border px-3 py-2.5 text-start transition-all active:scale-[0.98]",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    selected
                      ? "border-amber-500/50 bg-amber-500/10 shadow-sm"
                      : "border-border/70 bg-surface/60 hover:border-primary/30 hover:bg-surface",
                  )}
                >
                  <span
                    className={cn(
                      "flex w-full items-center justify-between gap-1 text-xs font-bold",
                      selected ? "text-amber-700 dark:text-amber-300" : "text-foreground",
                    )}
                  >
                    <span className="truncate">{option.label}</span>
                    {selected ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                  </span>
                  <span
                    dir="ltr"
                    className="w-full truncate text-start font-mono text-[10px] text-muted-foreground"
                  >
                    {option.hint}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
            {isAr
              ? "مثال: عند اختيار «اليوم» ستظهر سجلات اليوم فقط كلما دخلت إلى الشاشة، ويمكنك دائمًا تغيير الفترة من الفلاتر."
              : "Example: choose “Today” and only today’s records show every time you open this screen. You can still change the period from the filters."}
          </p>
        </VortexFilterSection>
      </VortexFilterSheet>
    );
  }

  // التاريخ أهم فلتر في السجلات: يأتي أولًا وبعرض الشيت كاملًا.
  const orderedDefinitions = [
    ...definitions.filter((definition) => definition.type === "date-range"),
    ...definitions.filter((definition) => definition.type !== "date-range"),
  ];

  return (
    <VortexFilterSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title ?? t("common.filter")}
      activeFiltersCount={activeCount}
      headerAction={settingsButton}
      onApply={() => onSubmit(draft)}
      onReset={() => {
        setDraft({});
        onSubmit({});
      }}
      applyLabel={t("records.apply")}
      resetLabel={t("records.filters.clear_all")}
    >
      {/* بدون غلاف وسيط — الأقسام تصل مباشرة إلى شبكة الشيت فتُوزَّع
          عمودين في الصف على الشاشات العريضة (الغلاف كان يخفيها عن العدّ). */}
      <>
        {orderedDefinitions.map((definition) => (
          <VortexFilterSection
            key={definition.key}
            title={definition.label}
            icon={filterIcon(definition.type)}
            className={definition.type === "date-range" ? "sm:col-span-2" : undefined}
          >
            {definition.type === "date-range" && dateRangeControl ? (
              dateRangeControl(draft[definition.key], (value) =>
                setDraft((prev) => ({ ...prev, [definition.key]: value })),
              )
            ) : (
              <FilterControl
                def={definition}
                value={draft[definition.key]}
                onChange={(value) => setDraft((prev) => ({ ...prev, [definition.key]: value }))}
              />
            )}
          </VortexFilterSection>
        ))}
      </>
    </VortexFilterSheet>
  );
}

/**
 * قائمة منسدلة مغلقة افتراضياً — تُفتح مثل أي ليست عادي عند الضغط، وتُغلق عند
 * الاختيار أو النقر خارجها. نفس حبة حقل الفورم (controlClass) فلا يختل التصميم.
 * يستخدم للفلاتر التي خياراتها كثيرة (> 4) بدل جدار أزرار مفتوح دائماً.
 */
function DropdownOptionList({
  options,
  current,
  onSelect,
  label,
}: {
  options: { value: string; label: string }[];
  current: string;
  onSelect: (value: string) => void;
  label: string;
}) {
  const [open, setOpen] = React.useState(false);
  const selected = options.find((option) => option.value === current);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          className={cn(
            controlClass,
            "flex cursor-pointer items-center justify-between gap-2 text-start",
          )}
        >
          <span className={cn("truncate", !selected && "text-muted-foreground/70")}>
            {selected?.label ?? label}
          </span>
          <ChevronDown
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
              open && "rotate-180",
            )}
            aria-hidden
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="w-[var(--radix-popover-trigger-width)] min-w-48 rounded-2xl border border-border/60 bg-popover p-1.5 shadow-xl"
      >
        <div
          data-vaul-no-drag
          className="flex max-h-72 flex-col gap-0.5 overflow-y-auto overscroll-y-contain touch-pan-y [webkit-overflow-scrolling:touch] custom-scrollbar"
          role="listbox"
          aria-label={label}
        >
          {options.map((option) => {
            const isSelected = option.value === current;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onSelect(option.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2 text-start text-sm transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  isSelected
                    ? "border-primary/25 bg-primary/10 font-medium text-primary"
                    : "text-foreground hover:border-border/60 hover:bg-surface-2/60",
                )}
              >
                <span className="truncate">{option.label}</span>
                {isSelected ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FilterControl({
  def,
  value,
  onChange,
}: {
  def: FilterDefinition;
  value: FilterValues[string];
  onChange: (value: FilterValues[string]) => void;
}) {
  const { t, lang } = useI18n();

  /** Segment chips — the elegant boolean-check pattern, for few options. */
  const optionChips = (
    options: { value: string; label: string }[],
    current: string,
    commit: (value: string) => void,
  ) => (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={def.label}>
      {options.map((option) => {
        const selected = option.value === current;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => commit(option.value)}
            className={cn(
              "inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-medium transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              selected
                ? "border-primary/45 bg-primary/12 text-primary"
                : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground",
            )}
          >
            {selected ? <Check className="size-3" aria-hidden /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );

  if (def.type === "select") {
    const current = typeof value === "string" ? value : "";
    if (def.picker) {
      return (
        <FilterOptionPicker
          def={def}
          value={current}
          onChange={(v) => onChange(v || undefined)}
          allLabel={t("common.all")}
          isArabic={lang === "ar"}
        />
      );
    }
    const options = [{ value: "", label: t("common.all") }, ...(def.options ?? [])];
    // ≤ 4 options render as chips; more render as a collapsed dropdown list
    // (closed by default — opens like any normal list when tapped).
    return options.length <= 4 ? (
      optionChips(options, current, (v) => onChange(v || undefined))
    ) : (
      <DropdownOptionList
        options={options}
        current={current}
        onSelect={(v) => onChange(v || undefined)}
        label={def.label}
      />
    );
  }

  if (def.type === "boolean") {
    const current = typeof value === "string" ? value : "";
    return optionChips(
      [
        { value: "", label: t("common.all") },
        { value: "true", label: t("common.yes") },
        { value: "false", label: t("common.no") },
      ],
      current,
      (v) => onChange(v || undefined),
    );
  }

  if (def.type === "date-range") {
    const range = typeof value === "object" && value != null ? value : {};
    return (
      <RecordsDateRangeFilter
        value={{ from: range.from, to: range.to }}
        onChange={(next) => onChange(next && (next.from || next.to) ? next : undefined)}
        lang={lang}
        label={def.label}
        pinScope={dateFilterPinScope(def.key)}
      />
    );
  }

  if (def.type === "number-range") {
    return <NumberRangeControl def={def} value={value} onChange={onChange} />;
  }

  return (
    <input
      id={`filter-${def.key}`}
      value={typeof value === "string" ? value : ""}
      placeholder={def.placeholder}
      onChange={(event) => onChange(event.target.value || undefined)}
      className={controlClass}
    />
  );
}

/**
 * فلترة التاريخ: اختصارات سريعة بنفس أسلوب لوحة التحكم
 * (اليوم · أمس · هذا الأسبوع · هذا الشهر · هذه السنة) ثم حقلا «من / إلى»
 * للإدخال اليدوي. اختيار اختصار يملأ الحقلين، وتعديل أي حقل يدويًا يلغي
 * الاختصار فتصبح الفترة مخصّصة.
 */
function DateRangeControl({
  def,
  value,
  onChange,
}: {
  def: FilterDefinition;
  value: FilterValues[string];
  onChange: (value: FilterValues[string]) => void;
}) {
  const { t, dir } = useI18n();
  const isAr = dir === "rtl";
  const range = typeof value === "object" && value != null ? value : {};
  const activePreset = isDatePreset(range.preset)
    ? range.preset
    : matchDatePreset(range.from, range.to);

  const setManual = (patch: { from?: string; to?: string }) => {
    const next = { from: range.from, to: range.to, ...patch };
    onChange(next.from || next.to ? { from: next.from, to: next.to } : undefined);
  };

  return (
    <div className="space-y-2.5">
      <div
        className="flex flex-wrap gap-1.5"
        role="radiogroup"
        aria-label={isAr ? "اختصارات الفترة" : "Period shortcuts"}
      >
        {DATE_PRESETS.map((preset) => {
          const selected = activePreset === preset;
          return (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(selected ? undefined : resolveDatePreset(preset))}
              className={cn(
                "h-8 shrink-0 whitespace-nowrap rounded-full border px-3 text-[11px] font-bold transition-all active:scale-95",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                selected
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "border-border/60 bg-zinc-50 text-muted-foreground hover:text-foreground dark:bg-zinc-900/60",
              )}
            >
              {datePresetLabel(preset, isAr)}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
            {t("common.from")}
          </span>
          <input
            type="date"
            aria-label={`${def.label} — ${t("common.from")}`}
            value={range.from ?? ""}
            onChange={(event) => setManual({ from: event.target.value || undefined })}
            className={controlClass}
          />
        </label>
        <label className="space-y-1">
          <span className="block px-1 text-[10.5px] font-semibold text-muted-foreground">
            {t("common.to")}
          </span>
          <input
            type="date"
            aria-label={`${def.label} — ${t("common.to")}`}
            value={range.to ?? ""}
            onChange={(event) => setManual({ to: event.target.value || undefined })}
            className={controlClass}
          />
        </label>
      </div>
    </div>
  );
}

/**
 * فهرس رقمي: «أكبر من» أو «أصغر من» أو «بين» قيمتين.
 * القيمة تُخزَّن كـ `{ op, from, to }` حيث from = الحد الأدنى و to = الحد الأعلى،
 * فتبقى متوافقة مع عدّاد الفلاتر المفعّلة (from || to).
 */
function NumberRangeControl({
  def,
  value,
  onChange,
}: {
  def: FilterDefinition;
  value: FilterValues[string];
  onChange: (value: FilterValues[string]) => void;
}) {
  const { dir } = useI18n();
  const isAr = dir === "rtl";
  const range = typeof value === "object" && value != null ? value : {};
  const op = range.op ?? "gt";
  const operators: { value: "gt" | "lt" | "between"; label: string }[] = [
    { value: "gt", label: isAr ? "أكبر من" : "Greater than" },
    { value: "lt", label: isAr ? "أصغر من" : "Less than" },
    { value: "between", label: isAr ? "بين" : "Between" },
  ];
  const clean = (raw: string) =>
    raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d.-]/g, "");
  const commit = (next: { op: "gt" | "lt" | "between"; from?: string; to?: string }) => {
    if (!next.from && !next.to) {
      onChange(undefined);
      return;
    }
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={def.label}>
        {operators.map((option) => {
          const selected = option.value === op;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                // عند التبديل ننقل القيمة الوحيدة إلى الحقل المناسب للمعامل الجديد.
                const single = range.from || range.to || "";
                if (option.value === "gt") commit({ op: "gt", from: single || undefined });
                else if (option.value === "lt") commit({ op: "lt", to: single || undefined });
                else commit({ op: "between", from: range.from, to: range.to });
                if (!single && !range.from && !range.to) onChange({ op: option.value });
              }}
              className={cn(
                "inline-flex h-9 items-center gap-1 rounded-full border px-3.5 text-xs font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                selected
                  ? "border-primary/45 bg-primary/12 text-primary"
                  : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground",
              )}
            >
              {selected ? <Check className="size-3" aria-hidden /> : null}
              {option.label}
            </button>
          );
        })}
      </div>
      <div className={cn("grid gap-2", op === "between" ? "grid-cols-2" : "grid-cols-1")}>
        {op !== "lt" && (
          <input
            inputMode="decimal"
            dir="ltr"
            aria-label={`${def.label} — ${isAr ? "الحد الأدنى" : "Minimum"}`}
            placeholder={op === "between" ? (isAr ? "من" : "From") : (def.placeholder ?? "0")}
            value={range.from ?? ""}
            onChange={(event) =>
              commit({ op, from: clean(event.target.value) || undefined, to: range.to })
            }
            className={cn(controlClass, "font-mono")}
          />
        )}
        {op !== "gt" && (
          <input
            inputMode="decimal"
            dir="ltr"
            aria-label={`${def.label} — ${isAr ? "الحد الأعلى" : "Maximum"}`}
            placeholder={op === "between" ? (isAr ? "إلى" : "To") : (def.placeholder ?? "0")}
            value={range.to ?? ""}
            onChange={(event) =>
              commit({ op, from: range.from, to: clean(event.target.value) || undefined })
            }
            className={cn(controlClass, "font-mono")}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Sort panel                                                        */
/* ------------------------------------------------------------------ */

export interface RecordsSortPanelProps {
  open: boolean;
  onClose: () => void;
  options: SortOption[];
  value: string;
  onSubmit: (value: string) => void;
  title?: string;
}

export function RecordsSortPanel({
  open,
  onClose,
  options,
  value,
  onSubmit,
  title,
}: RecordsSortPanelProps) {
  const { t, lang } = useI18n();

  /* Draft selection: tapping an option only moves the highlight — the sort
   * commits on "Apply", the same contract as the filter sheet. Reset applies
   * the default order immediately. */
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  const changed = draft !== value;
  const sortOptions = React.useMemo(
    () =>
      options.some((option) => option.value === "")
        ? options
        : [
            {
              value: "",
              label: lang === "ar" ? "الترتيب الافتراضي" : "Default order",
            },
            ...options,
          ],
    [options, lang],
  );

  return (
    <VortexFilterSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title ?? t("common.sort")}
      subtitle={changed ? undefined : t("common.sort")}
      activeFiltersCount={draft ? 1 : 0}
      onApply={() => onSubmit(draft)}
      onReset={() => {
        setDraft("");
        onSubmit("");
      }}
      applyLabel={t("records.apply")}
      resetLabel={t("records.filters.clear_all")}
    >
      {/* استغلال المساحة: خياران في الصف على الشاشات العريضة، وقائمة واحدة
          قابلة للتمرير بحد أقصى على الجوال — التمرير محتوى (overscroll-contain)
          ولا يجرّ الدرَج من الخلف (data-vaul-no-drag). */}
      <div
        data-vaul-no-drag
        className="max-h-[60vh] overflow-y-auto overscroll-contain custom-scrollbar"
        role="listbox"
        aria-label={t("common.sort")}
      >
        <div
          className={cn(
            "grid grid-cols-1 gap-1 sm:grid-cols-2",
            sortOptions.length > 1 && "sm:items-start",
          )}
        >
          {sortOptions.map((option) => {
            const selected = option.value === draft;
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => setDraft(option.value)}
                className={cn(
                  "flex items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2 text-start text-sm transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  selected
                    ? "border-primary/25 bg-primary/10 font-medium text-primary"
                    : "text-foreground hover:border-border/60 hover:bg-surface-2/60",
                )}
              >
                <span className="truncate">{option.label}</span>
                {selected ? <Check className="size-4 shrink-0" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </VortexFilterSheet>
  );
}
