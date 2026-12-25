"use client";

import * as React from "react";
import { Check, ChevronDown, ListFilter, Loader2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { normalizeForSearch } from "@/design/fuzzy";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import {
  PICKER_COMMAND_CLASS,
  PICKER_LIST_CLASS,
  PickerHeader,
  PickerSurface,
  useIsCompactViewport,
} from "@/components/ui/picker-kit";
import { toSystemDigits } from "@/lib/format-preferences";
import { decodeMultiValue, encodeMultiValue } from "@/lib/records/multi-value";
import type { FilterDefinition, FilterOption } from "@/components/ui/table-toolbar";

/**
 * فلتر «اختيار متعدد» بنفس شكل القائمة الغنية في شيت الفلترة.
 *
 * - يختار المستخدم أكثر من عميل أو صنف أو مورد، والقيمة معرّفات مفصولة بفواصل.
 * - مع `def.loadOptions` يبحث في الخادم أثناء الكتابة (بتأخير 250ms)، فلا تقتصر
 *   القائمة على أول 100 سجل كما كانت منتقيات التقارير.
 * - أسماء المختارين تُحفظ محليًا، فتبقى ظاهرة حتى لو خرجت من نتائج البحث.
 */

const ITEM_CLASS =
  "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-start transition";
const ITEM_ACTIVE = "border-primary/40 bg-primary/10";
const ITEM_IDLE =
  "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]";

function initials(label: string): string {
  return label.trim().slice(0, 1) || "•";
}

function OptionAvatar({ option }: { option: FilterOption }) {
  if (option.icon) return <span className="shrink-0 [&>*]:size-7">{option.icon}</span>;
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary"
    >
      {initials(option.label)}
    </span>
  );
}

function matches(option: FilterOption, query: string): boolean {
  const q = normalizeForSearch(query);
  if (!q) return true;
  const hay = normalizeForSearch(
    `${option.label} ${option.description ?? ""} ${option.keywords ?? ""}`,
  );
  return q
    .split(" ")
    .filter(Boolean)
    .every((token) => hay.includes(token));
}

export interface FilterMultiPickerProps {
  def: FilterDefinition;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  isArabic: boolean;
}

export function FilterMultiPicker({ def, value, onChange, isArabic }: FilterMultiPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [remote, setRemote] = React.useState<FilterOption[] | null>(null);
  const [loading, setLoading] = React.useState(false);
  const compact = useIsCompactViewport();
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const labels = React.useRef(new Map<string, FilterOption>());

  const selectedIds = React.useMemo(() => decodeMultiValue(value), [value]);
  const loadOptions = def.loadOptions;

  // البحث في الخادم عند الفتح ومع كل كتابة.
  React.useEffect(() => {
    if (!open || !loadOptions) return;
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(
      () => {
        loadOptions(query.trim())
          .then((options) => {
            if (active) setRemote(options);
          })
          .catch(() => {
            if (active) setRemote([]);
          })
          .finally(() => {
            if (active) setLoading(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query, loadOptions]);

  const options = React.useMemo(() => {
    const base = loadOptions ? (remote ?? []) : (def.options ?? []);
    return loadOptions ? base : base.filter((option) => matches(option, query));
  }, [loadOptions, remote, def.options, query]);

  for (const option of [...(def.options ?? []), ...(remote ?? [])]) {
    labels.current.set(option.value, option);
  }

  const selectedOptions = selectedIds.map(
    (id) => labels.current.get(id) ?? { value: id, label: isArabic ? "عنصر محدد" : "Selected" },
  );
  // المختارون أولًا، ثم بقية النتائج.
  const ordered = React.useMemo(() => {
    const chosen = new Set(selectedIds);
    const rest = options.filter((option) => !chosen.has(option.value));
    const head = selectedIds
      .map((id) => labels.current.get(id))
      .filter((option): option is FilterOption => Boolean(option))
      .filter((option) => matches(option, query));
    return [...head, ...rest];
  }, [options, selectedIds, query]);

  const toggle = (id: string) => {
    const next = selectedIds.includes(id)
      ? selectedIds.filter((entry) => entry !== id)
      : [...selectedIds, id];
    onChange(encodeMultiValue(next));
  };

  const title = def.picker?.title ?? def.label;
  const summary =
    selectedOptions.length === 0
      ? isArabic
        ? `كل ${def.label}`
        : `All ${def.label}`
      : selectedOptions.length === 1
        ? selectedOptions[0].label
        : isArabic
          ? `${selectedOptions[0].label} و${toSystemDigits(String(selectedOptions.length - 1))} آخرين`
          : `${selectedOptions[0].label} +${selectedOptions.length - 1}`;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <div className="relative">
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-label={def.label}
            className={cn(
              "group flex h-12 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-2xl border bg-surface px-2 text-start shadow-xs transition",
              "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/12",
              selectedIds.length
                ? "border-primary/35 bg-primary/[0.04] hover:border-primary/50"
                : "border-border/70 hover:border-primary/30",
              open && "border-primary/60 ring-2 ring-primary/15",
            )}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span
                aria-hidden
                className="grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-slate-400/90 to-slate-600/90 text-white shadow-xs ring-1 ring-black/5"
              >
                {selectedIds.length ? (
                  <span className="text-[11px] font-bold">
                    {toSystemDigits(String(selectedIds.length))}
                  </span>
                ) : (
                  <ListFilter className="size-3.5" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold leading-normal text-foreground">
                  {summary}
                </span>
                <span className="block truncate text-[10px] leading-tight text-muted-foreground">
                  {selectedIds.length
                    ? isArabic
                      ? "يمكن اختيار أكثر من عنصر"
                      : "Multiple selection"
                    : (def.picker?.allDescription ??
                      (isArabic ? "بدون تصفية بهذا الحقل" : "No filter on this field"))}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {selectedIds.length ? <span className="size-6" aria-hidden /> : null}
              <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
                <ChevronDown
                  className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
                  aria-hidden
                />
              </span>
            </span>
          </button>
        </PopoverTrigger>
        {selectedIds.length ? (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            aria-label={isArabic ? `مسح ${def.label}` : `Clear ${def.label}`}
            title={isArabic ? "مسح" : "Clear"}
            className="absolute top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground transition hover:bg-rose-500/10 hover:text-rose-600 ltr:right-9 rtl:left-9"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title={title}
        isArabic={isArabic}
        focusRef={searchRef}
        contentProps={{ "data-vaul-no-drag": true }}
      >
        <PickerHeader
          icon={def.picker?.icon ?? <ListFilter />}
          title={title}
          subtitle={
            def.picker?.subtitle ?? (isArabic ? "اختر عنصرًا أو أكثر" : "Choose one or more")
          }
          count={toSystemDigits(String(selectedIds.length))}
          compact={compact}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
        />
        <Command
          dir={isArabic ? "rtl" : "ltr"}
          shouldFilter={false}
          className={PICKER_COMMAND_CLASS}
        >
          <div className="relative">
            <CommandInput
              ref={searchRef}
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder={
                def.picker?.searchPlaceholder ??
                (isArabic ? `ابحث في ${def.label}...` : `Search ${def.label}...`)
              }
              className="h-11 text-xs"
            />
            {loading ? (
              <Loader2
                className="absolute top-1/2 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground ltr:right-3 rtl:left-3"
                aria-hidden
              />
            ) : null}
          </div>
          <CommandList className={PICKER_LIST_CLASS} data-vaul-no-drag>
            {!loading && ordered.length === 0 ? (
              <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
                {isArabic ? "لا توجد نتائج مطابقة" : "No matching results"}
              </CommandEmpty>
            ) : null}
            <CommandGroup className="mb-1">
              {ordered.map((option) => {
                const active = selectedIds.includes(option.value);
                return (
                  <CommandItem
                    key={option.value}
                    value={`::${option.value}`}
                    onSelect={() => toggle(option.value)}
                    className={cn(ITEM_CLASS, active ? ITEM_ACTIVE : ITEM_IDLE)}
                  >
                    <OptionAvatar option={option} />
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-bold text-foreground">
                        {option.label}
                      </span>
                      {option.description ? (
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {option.description}
                        </span>
                      ) : null}
                    </div>
                    {option.badge}
                    <span
                      className={cn(
                        "grid size-5 shrink-0 place-items-center rounded-md border transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background",
                      )}
                      aria-hidden
                    >
                      {active ? <Check className="size-3" /> : null}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
        {selectedIds.length ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border/70 px-3.5 py-2 text-[11px]">
            <span className="text-muted-foreground">
              {isArabic
                ? `${toSystemDigits(String(selectedIds.length))} محدد`
                : `${selectedIds.length} selected`}
            </span>
            <button
              type="button"
              onClick={() => onChange(undefined)}
              className="font-bold text-muted-foreground transition hover:text-rose-600"
            >
              {isArabic ? "إلغاء التحديد" : "Clear selection"}
            </button>
          </div>
        ) : null}
      </PickerSurface>
    </Popover>
  );
}
