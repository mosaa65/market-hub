"use client";

import * as React from "react";
import { Check, ChevronDown, ListFilter, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { normalizeForSearch } from "@/design/fuzzy";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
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
import type { FilterDefinition, FilterOption } from "@/components/ui/table-toolbar";

/**
 * قائمة الفلترة الغنية — نفس تجربة منتقي «طريقة الدفع والحساب» لكن لاختيار
 * معيار فلترة: رأس بأيقونة وعنوان وعدّاد، بحث فوري، مجموعات بعناوين
 * وأيقونات، وأفاتار ملوّن لكل خيار، وعلامة ✓ على المختار.
 *
 * خيار «الكل» أولاً دائماً ويمسح الفلتر. القيمة لا تُطبَّق إلا مع «تطبيق»
 * في شيت الفلترة (نفس عقد المسودة في بقية الحقول).
 */

function filterSearch(value: string, search: string): number {
  if (!search) return 1;
  const normVal = normalizeForSearch(value);
  const normSearch = normalizeForSearch(search);
  if (!normSearch) return 1;
  if (normVal.includes(normSearch)) return 1;
  const searchTokens = normSearch.split(" ").filter(Boolean);
  const valTokens = normVal.split(" ").filter(Boolean);
  const allMatch = searchTokens.every((st) => valTokens.some((vt) => vt.includes(st)));
  return allMatch ? 0.85 : 0;
}

const ITEM_CLASS =
  "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition";
const ITEM_ACTIVE = "border-primary/40 bg-primary/10";
const ITEM_IDLE =
  "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]";

function AllAvatar({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-slate-400/90 to-slate-600/90 text-white shadow-xs ring-1 ring-black/5",
        className,
      )}
    >
      <ListFilter className="size-3.5" />
    </span>
  );
}

interface OptionGroup {
  key: string;
  label?: string;
  icon?: React.ReactNode;
  options: FilterOption[];
}

function groupOptions(options: FilterOption[]): OptionGroup[] {
  const groups: OptionGroup[] = [];
  const byKey = new Map<string, OptionGroup>();
  for (const option of options) {
    const key = option.group ?? "";
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: option.group, icon: option.groupIcon, options: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.options.push(option);
  }
  return groups;
}

export interface FilterOptionPickerProps {
  def: FilterDefinition;
  value: string;
  onChange: (value: string | undefined) => void;
  allLabel: string;
  isArabic: boolean;
}

export function FilterOptionPicker({
  def,
  value,
  onChange,
  allLabel,
  isArabic,
}: FilterOptionPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const compact = useIsCompactViewport();
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  const options = React.useMemo(() => def.options ?? [], [def.options]);
  const groups = React.useMemo(() => groupOptions(options), [options]);
  const selected = options.find((option) => option.value === value) ?? null;
  const picker = def.picker ?? {};
  const title = picker.title ?? def.label;
  const allDescription =
    picker.allDescription ?? (isArabic ? "بدون تصفية بهذا الحقل" : "No filter on this field");

  const choose = (next: string | undefined) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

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
              selected
                ? "border-primary/35 bg-primary/[0.04] hover:border-primary/50"
                : "border-border/70 hover:border-primary/30",
              open && "border-primary/60 ring-2 ring-primary/15",
            )}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {selected ? (
                <span className="shrink-0 [&>*]:size-8">{selected.icon ?? <AllAvatar />}</span>
              ) : (
                <AllAvatar />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-bold leading-normal text-foreground">
                  {selected ? selected.label : allLabel}
                </span>
                <span className="block truncate text-[10px] leading-tight text-muted-foreground">
                  {selected
                    ? (selected.description ?? selected.group ?? def.label)
                    : allDescription}
                </span>
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {selected?.badge}
              {/* مساحة زر المسح حتى لا يغطي السهم */}
              {selected ? <span className="size-6" aria-hidden /> : null}
              <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
                <ChevronDown
                  className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
                  aria-hidden
                />
              </span>
            </span>
          </button>
        </PopoverTrigger>
        {selected ? (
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
          icon={picker.icon ?? <ListFilter />}
          title={title}
          subtitle={
            picker.subtitle ?? (isArabic ? "اختر قيمة للتصفية" : "Choose a value to filter")
          }
          count={toSystemDigits(String(options.length))}
          compact={compact}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
        />
        <Command
          dir={isArabic ? "rtl" : "ltr"}
          filter={filterSearch}
          className={PICKER_COMMAND_CLASS}
        >
          <CommandInput
            ref={searchRef}
            autoFocus
            value={query}
            onValueChange={(next) => {
              setQuery(next);
              listRef.current?.scrollTo({ top: 0 });
            }}
            placeholder={
              picker.searchPlaceholder ??
              (isArabic ? `ابحث في ${def.label}...` : `Search ${def.label}...`)
            }
            className="h-11 text-xs"
          />
          <CommandList ref={listRef} className={PICKER_LIST_CLASS} data-vaul-no-drag>
            <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
              {isArabic ? "لا توجد نتائج مطابقة" : "No matching results"}
            </CommandEmpty>

            <CommandGroup className="mb-1">
              <CommandItem
                value={`${allLabel} all الكل ::__all__`}
                onSelect={() => choose(undefined)}
                className={cn(ITEM_CLASS, !selected ? ITEM_ACTIVE : ITEM_IDLE)}
              >
                <AllAvatar />
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold text-foreground">
                    {allLabel}
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {allDescription}
                  </span>
                </div>
                <Check
                  className={cn(
                    "size-4 shrink-0 text-primary",
                    !selected ? "opacity-100" : "opacity-0",
                  )}
                  aria-hidden
                />
              </CommandItem>
            </CommandGroup>

            {groups.map((group, index) => (
              <React.Fragment key={group.key || `g-${index}`}>
                {index === 0 ? <CommandSeparator className="my-1 bg-border/50" /> : null}
                <CommandGroup
                  className="mb-1"
                  heading={
                    group.label ? (
                      <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80 [&_svg]:size-3.5">
                        {group.icon}
                        {group.label}
                      </span>
                    ) : undefined
                  }
                >
                  {group.options.map((option) => {
                    const active = option.value === value;
                    return (
                      <CommandItem
                        key={option.value}
                        value={`${option.label} ${option.description ?? ""} ${option.group ?? ""} ${option.keywords ?? ""} ::${option.value}`}
                        onSelect={() => choose(option.value)}
                        className={cn(ITEM_CLASS, active ? ITEM_ACTIVE : ITEM_IDLE)}
                      >
                        <span className="shrink-0 [&>*]:size-8">
                          {option.icon ?? <AllAvatar />}
                        </span>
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
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-primary",
                            active ? "opacity-100" : "opacity-0",
                          )}
                          aria-hidden
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </React.Fragment>
            ))}
          </CommandList>
        </Command>
      </PickerSurface>
    </Popover>
  );
}
