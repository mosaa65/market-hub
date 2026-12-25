import { useMemo, useState, useRef } from "react";
import { Check, ChevronDown, Warehouse, Sparkles, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  PICKER_SORT_MIN_OPTIONS,
  PickerHeader,
  PickerSortChips,
  PickerSurface,
  sortPickerItems,
  useIsCompactViewport,
  usePickerSort,
  usePickerUsage,
  type PickerSortId,
} from "@/components/ui/picker-kit";
import { cn } from "@/lib/utils";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";

export interface WarehouseOption {
  id: string;
  name: string;
  name_ar?: string | null;
  code?: string | null;
  is_default?: boolean | null;
}

interface WarehousePickerProps {
  options: WarehouseOption[];
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  label?: string;
  emptyLabel?: string;
  className?: string;
  disabled?: boolean;
  onAddNew?: () => void;
  compactOnSmall?: boolean;
  dataFormNav?: boolean;
  /** مفتاح حفظ الفرز؛ الافتراضي المسار الحالي. */
  sortScope?: string;
  defaultSort?: PickerSortId;
  /**
   * `pill`: زر كبسولة بنفس مقاس وشكل حقل التاريخ في ترويسة لوحة الفاتورة
   * (ارتفاع 9، حواف دائرية، أيقونة بلا خلفية) ليجلسا متجاورين كقطعة واحدة.
   */
  variant?: "default" | "pill";
}

export function WarehousePicker({
  options,
  value,
  onChange,
  lang = "ar",
  label,
  emptyLabel,
  className = "",
  disabled = false,
  onAddNew,
  compactOnSmall = false,
  dataFormNav = true,
  sortScope,
  defaultSort = "usage",
  variant = "default",
}: WarehousePickerProps) {
  const pill = variant === "pill";
  const [open, setOpenState] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const compact = useIsCompactViewport();
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isArabic = lang === "ar";
  const selected = options.find((option) => option.id === value);
  const fallbackLabel = emptyLabel ?? (isArabic ? "اختر المستودع…" : "Select warehouse…");
  const defaultLabel = label ?? (isArabic ? "المستودع" : "Warehouse");

  // ── الفرز (محفوظ لكل شاشة) ──
  const allowedSorts = useMemo<PickerSortId[]>(() => ["usage", "recent", "code", "name"], []);
  const showSort = options.length >= PICKER_SORT_MIN_OPTIONS;
  const [sort, setSort] = usePickerSort("warehouse", defaultSort, allowedSorts, sortScope);
  const { usage, record: recordUsage, refresh: refreshUsage } = usePickerUsage("warehouse");

  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (next) refreshUsage();
  };

  const select = (nextValue: string) => {
    recordUsage(nextValue);
    onChange(nextValue);
    setOpen(false);
    if (triggerRef.current) {
      requestAnimationFrame(() => {
        moveFieldFocus(triggerRef.current!, "next");
      });
    }
  };

  const { pinned, regular } = useMemo(() => {
    const pinnedOptions = options.filter((option) => option.is_default);
    const rest = options.filter((option) => !option.is_default);
    return {
      pinned: pinnedOptions,
      regular: showSort
        ? sortPickerItems(rest, sort, usage, {
            id: (w) => w.id,
            name: (w) => w.name_ar || w.name,
            code: (w) => w.code,
          })
        : rest,
    };
  }, [options, showSort, sort, usage]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={defaultLabel}
          aria-expanded={open}
          {...(dataFormNav ? { "data-form-nav": true } : {})}
          tabIndex={dataFormNav ? 0 : -1}
          onKeyDown={(e) => {
            if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          disabled={disabled}
          className={cn(
            pill
              ? "group h-9 min-w-0 w-full justify-between items-center gap-1.5 rounded-full border border-border/80 bg-surface px-1 text-start shadow-none transition-all duration-150 hover:border-primary/40 hover:bg-surface focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 data-[state=open]:border-primary data-[state=open]:ring-2 data-[state=open]:ring-primary/20"
              : "group h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-amber-500/40 hover:bg-amber-500/[0.035]",
            compactOnSmall && !pill && "w-11 px-2 sm:w-auto sm:min-w-40 sm:px-2.5",
            disabled && "cursor-not-allowed opacity-60",
            className,
          )}
        >
          {/* الجانب الأيمن: أيقونة المستودع + اسم المستودع في المنتصف تماماً */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center",
                pill
                  ? "rounded-full text-primary/80 transition group-hover:bg-primary/10 group-hover:text-primary"
                  : "rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 shadow-2xs",
              )}
            >
              <Warehouse className="size-4" />
            </span>
            <span
              data-wh-label
              className={cn(
                "truncate text-xs font-bold text-foreground leading-normal",
                compactOnSmall && "hidden sm:inline",
              )}
            >
              {selected ? selected.name_ar || selected.name : fallbackLabel}
            </span>
          </div>

          {/* الجانب الأيسر: شارة افتراضي + سهم واحد منسدل أنيق */}
          <div className="flex shrink-0 items-center gap-1.5">
            {selected?.is_default && !pill && (
              <span
                data-wh-badge
                className={cn(
                  "rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-700 shadow-2xs dark:text-amber-300",
                  compactOnSmall && "hidden sm:inline",
                )}
              >
                {isArabic ? "افتراضي" : "Default"}
              </span>
            )}
            <span
              data-wh-chevron
              className={cn(
                "grid size-6 shrink-0 place-items-center text-muted-foreground/80 transition-colors group-hover:text-foreground",
                pill ? "rounded-full" : "rounded-lg bg-surface-2/70 group-hover:bg-muted",
              )}
            >
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>

      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title={isArabic ? "المستودعات والمخازن" : "Warehouses"}
        isArabic={isArabic}
        focusRef={searchInputRef}
        widthClassName="w-[min(360px,calc(100vw-1rem))]"
      >
        {/* الترويسة الأنيقة */}
        <PickerHeader
          icon={<Warehouse />}
          title={isArabic ? "المستودعات والمخازن" : "Warehouses"}
          subtitle={isArabic ? "اختر المستودع المعتمد للعملية" : "Select warehouse"}
          count={options.length}
          compact={compact}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
          toneClassName="from-amber-500/[0.12] via-amber-500/[0.04]"
          iconClassName="rounded-xl border-amber-500/20 bg-amber-500/15 text-amber-600 dark:text-amber-400"
        />
        {showSort && (
          <PickerSortChips
            allowed={allowedSorts}
            value={sort}
            onChange={setSort}
            isArabic={isArabic}
            onAfterChange={() => {
              listRef.current?.scrollTo({ top: 0 });
              searchInputRef.current?.focus();
            }}
          />
        )}

        <Command dir={isArabic ? "rtl" : "ltr"} className={PICKER_COMMAND_CLASS}>
          <CommandInput
            ref={searchInputRef}
            placeholder={isArabic ? "ابحث عن مستودع أو كود..." : "Search warehouse or code..."}
            className="h-11 text-xs"
          />
          <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
            <CommandEmpty className="py-6 text-xs text-muted-foreground">
              {isArabic ? "لا توجد مستودعات مطابقة للبحث" : "No matching warehouses"}
            </CommandEmpty>

            {/* المستودع الافتراضي المثبت في الأعلى إن وجد */}
            {pinned.length > 0 && (
              <>
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-amber-700/80 dark:text-amber-300/80">
                      <Sparkles className="size-3" />
                      {isArabic ? "المستودع الافتراضي" : "Default Warehouse"}
                    </span>
                  }
                  className="mb-1 p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
                >
                  {pinned.map((option) => {
                    const active = value === option.id;
                    return (
                      <CommandItem
                        key={option.id}
                        value={`${option.name_ar || option.name} ${option.code ?? ""} default افتراضي`}
                        onSelect={() => select(option.id)}
                        className={cn(
                          "flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl border px-2.5 py-2 text-start transition",
                          active
                            ? "border-amber-500/40 bg-amber-500/10"
                            : "border-transparent hover:border-amber-500/20 hover:bg-amber-500/[0.06] data-[selected=true]:bg-amber-500/[0.08]",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400">
                            <Warehouse className="size-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="block truncate text-xs font-bold text-foreground">
                                {option.name_ar || option.name}
                              </span>
                              <span className="rounded-md border border-amber-500/30 bg-amber-500/15 px-1.5 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                                {isArabic ? "افتراضي" : "Default"}
                              </span>
                            </div>
                            {option.code && (
                              <span className="block font-mono text-[10px] text-muted-foreground">
                                {option.code}
                              </span>
                            )}
                          </div>
                        </div>
                        <Check
                          className={cn(
                            "size-4 shrink-0 text-amber-600 dark:text-amber-400",
                            active ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
                {regular.length > 0 && <CommandSeparator className="my-1 bg-border/50" />}
              </>
            )}

            {regular.length > 0 && (
              <CommandGroup className="p-0 [&_[cmdk-group-items]]:space-y-1">
                {regular.map((option) => {
                  const active = value === option.id;
                  return (
                    <CommandItem
                      key={option.id}
                      value={`${option.name_ar || option.name} ${option.code ?? ""}`}
                      onSelect={() => select(option.id)}
                      className={cn(
                        "min-h-12 items-center justify-between rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
                        active
                          ? "bg-amber-500/[0.09] text-foreground ring-amber-500/30"
                          : "ring-transparent hover:bg-muted/60",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                          <Warehouse className="size-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-semibold text-foreground">
                            {option.name_ar || option.name}
                          </span>
                          {option.code && (
                            <span className="block font-mono text-[10px] text-muted-foreground">
                              {option.code}
                            </span>
                          )}
                        </div>
                      </div>
                      <Check
                        className={cn(
                          "size-4 shrink-0 text-amber-600 dark:text-amber-400",
                          active ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            )}
          </CommandList>
        </Command>

        {/* زر إضافة مستودع جديد أسفل القائمة إن تم تمرير onAddNew */}
        {onAddNew && (
          <div className="shrink-0 border-t border-border/70 bg-muted/20 p-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onAddNew();
              }}
              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 text-xs font-bold text-amber-700 transition hover:bg-amber-500/10 dark:text-amber-300"
            >
              <Plus className="size-3.5" />
              <span>{isArabic ? "إضافة مستودع جديد" : "Add New Warehouse"}</span>
            </button>
          </div>
        )}
      </PickerSurface>
    </Popover>
  );
}
