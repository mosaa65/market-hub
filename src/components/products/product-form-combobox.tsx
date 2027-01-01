import { Fragment, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import { toSystemDigits } from "@/lib/format-preferences";
import { FORM_NAVIGATION_SKIP_ATTRIBUTE, moveFieldFocus } from "@/lib/keyboard/form-navigation";

/**
 * FormCombobox — القائمة المنسدلة الموحدة لنماذج الأصناف.
 *
 * نفس لغة تصميم منتقي الموردين/العملاء (PartyPicker): رأس متدرّج بأيقونة
 * دائرية، بحث، فلاتر سريعة على شكل حبوب، مجموعات بعناوين، أيقونة دائرية ملوّنة
 * لكل خيار، وزر «إضافة جديد» ثابت في الأسفل.
 *
 * قواعد الانبعاث (لا تُكسر):
 *   • `avoidCollisions` + `collisionPadding` + `sticky="always"`: تنقلب القائمة
 *     للأعلى عند عدم وجود مساحة في الأسفل ولا تخرج عن الشاشة.
 *   • ارتفاع اللوحة = أقل من 30rem والمساحة المتاحة فعليًا
 *     (`--radix-popover-content-available-height`)، والقائمة وحدها هي التي
 *     تتمرر؛ الرأس والبحث والفلاتر وزر الإضافة تبقى ظاهرة دائمًا.
 *   • الجوال: لوحة ثابتة أعلى الشاشة (PickerSurface) بدل منبثقة تقفز.
 *   • فرز محفوظ لكل شاشة (الأكثر استخداماً/آخر استخدام/أبجدي) للقوائم المسطحة
 *     فقط؛ القوائم الشجرية (level > 0) تحتفظ بترتيبها الهرمي.
 */

export interface FormComboboxOption {
  id: string;
  label: string;
  sublabel?: string | null;
  badge?: string | null;
  disabled?: boolean;
  /** أيقونة خاصة بالخيار (تُعرض داخل دائرة ملوّنة). */
  icon?: ReactNode;
  /** أصناف Tailwind للدائرة: خلفية ولون، مثل `bg-sky-500/10 text-sky-600`. */
  tone?: string;
  /** عنوان المجموعة التي ينتمي إليها الخيار (تحافظ على ترتيب الظهور). */
  group?: string;
  /** مستوى التداخل (0 جذر، 1 فرع...) للهياكل الشجرية مثل المجموعات والتصنيفات. */
  level?: number;
  /** معرّف الفلتر السريع الذي يطابق هذا الخيار. */
  filterId?: string;
  /** كلمات بحث إضافية غير معروضة. */
  keywords?: string;
}

export interface FormComboboxFilter {
  id: string;
  label: string;
  icon?: ReactNode;
}

export interface FormComboboxProps {
  value: string;
  onChange: (value: string) => void;
  options: FormComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  title: string;
  /** سطر وصفي تحت عنوان اللوحة. */
  subtitle?: string;
  icon?: ReactNode;
  clearable?: boolean;
  clearLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-describedby"?: string;
  lang?: string;
  dataFormNav?: boolean;
  /** فلاتر سريعة أعلى القائمة؛ تُخفى الفلاتر التي لا تطابق أي خيار. */
  filters?: FormComboboxFilter[];
  /** يظهر زر «إضافة» ثابت في أسفل القائمة. يستقبل نص البحث الحالي ليُستخدم اسماً مقترحاً. */
  onAddNew?: (query: string) => void;
  addNewLabel?: string;
  /** نوع القائمة لعدّاد الاستخدام (الافتراضي = العنوان). */
  sortEntity?: string;
  /** مفتاح حفظ الفرز؛ الافتراضي نوع القائمة + المسار الحالي. */
  sortScope?: string;
  defaultSort?: PickerSortId;
  /** تعطيل حبوب الفرز لقوائم ترتيبها مقصود. */
  sortable?: boolean;
}

const ICON_CIRCLE = "grid shrink-0 place-items-center rounded-full";

export function FormCombobox({
  value,
  onChange,
  options,
  placeholder,
  searchPlaceholder,
  emptyText,
  title,
  subtitle,
  icon,
  clearable = true,
  clearLabel,
  disabled = false,
  className,
  id,
  "aria-describedby": ariaDescribedBy,
  lang = "ar",
  dataFormNav = true,
  filters,
  onAddNew,
  addNewLabel,
  sortEntity,
  sortScope,
  defaultSort = "usage",
  sortable = true,
}: FormComboboxProps) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const compact = useIsCompactViewport();
  const [filter, setFilter] = useState<string>("__all__");
  const [search, setSearch] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isArabic = lang === "ar";

  const selected = useMemo(() => options.find((opt) => opt.id === value), [options, value]);

  const fallbackPlaceholder = placeholder ?? (isArabic ? "اختر..." : "Select...");
  const fallbackClearLabel = clearLabel ?? (isArabic ? "بدون تحديد" : "None");

  const filterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const option of options) {
      if (option.filterId) counts.set(option.filterId, (counts.get(option.filterId) ?? 0) + 1);
    }
    return counts;
  }, [options]);
  const visibleFilters = (filters ?? []).filter((f) => (filterCounts.get(f.id) ?? 0) > 0);
  const showFilters = visibleFilters.length > 1;

  const filtered = useMemo(
    () =>
      showFilters && filter !== "__all__"
        ? options.filter((option) => option.filterId === filter)
        : options,
    [options, filter, showFilters],
  );

  // ── الفرز: للقوائم المسطحة فقط حتى لا تنكسر الشجرة ──
  const isTree = useMemo(() => options.some((option) => (option.level ?? 0) > 0), [options]);
  const showSort = sortable && !isTree && options.length >= PICKER_SORT_MIN_OPTIONS;
  const allowedSorts = useMemo<PickerSortId[]>(() => ["usage", "recent", "name"], []);
  const entity = `form:${sortEntity ?? title}`;
  const [sort, setSort] = usePickerSort(entity, defaultSort, allowedSorts, sortScope);
  const { usage, record: recordUsage, refresh: refreshUsage } = usePickerUsage(entity);

  /** يجمع الخيارات حسب `group` مع الحفاظ على ترتيب ظهورها. */
  const groups = useMemo(() => {
    const ordered: { heading: string; items: FormComboboxOption[] }[] = [];
    const byHeading = new Map<string, { heading: string; items: FormComboboxOption[] }>();
    for (const option of filtered) {
      const heading = option.group ?? "";
      let bucket = byHeading.get(heading);
      if (!bucket) {
        bucket = { heading, items: [] };
        byHeading.set(heading, bucket);
        ordered.push(bucket);
      }
      bucket.items.push(option);
    }
    if (!showSort) return ordered;
    // الفرز داخل كل مجموعة مع إبقاء ترتيب المجموعات كما هو.
    return ordered.map((bucket) => ({
      heading: bucket.heading,
      items: sortPickerItems(bucket.items, sort, usage, {
        id: (o) => o.id,
        name: (o) => o.label,
      }),
    }));
  }, [filtered, showSort, sort, usage]);

  const selectAndAdvance = (nextValue: string) => {
    recordUsage(nextValue);
    onChange(nextValue);
    setOpen(false);
    if (dataFormNav && triggerRef.current) {
      const trigger = triggerRef.current;
      requestAnimationFrame(() => {
        moveFieldFocus(trigger, "next");
      });
    }
  };

  const renderOptionIcon = (option: FormComboboxOption, isSelected: boolean, size: string) => {
    const glyph = option.icon ?? icon;
    if (!glyph) return null;
    return (
      <span
        className={cn(
          ICON_CIRCLE,
          size,
          option.tone ??
            (isSelected ? "bg-primary/10 text-primary" : "bg-muted/70 text-muted-foreground"),
          "[&_svg]:size-3.5",
        )}
      >
        {glyph}
      </span>
    );
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setFilter("__all__");
          setSearch("");
          refreshUsage();
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          id={id}
          aria-describedby={ariaDescribedBy}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={title}
          aria-expanded={open}
          disabled={disabled}
          {...(dataFormNav ? { "data-form-nav": "" } : {})}
          onKeyDown={(e) => {
            if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(true);
            }
          }}
          className={cn(
            "group h-10 min-w-0 w-full justify-between gap-2 rounded-2xl border-border/70 bg-background/75 px-2 text-start shadow-xs transition hover:border-primary/35 hover:bg-primary/[0.035] data-[state=open]:border-primary/45 data-[state=open]:ring-2 data-[state=open]:ring-primary/10",
            className,
          )}
        >
          {/* data-combo-* تسمح للحاويات الضيقة (مثل سطر الوحدة) بإخفاء الأيقونة والتفاصيل. */}
          <span data-combo-icon="" className="contents">
            {selected
              ? renderOptionIcon(selected, true, "size-7")
              : icon && (
                  <span
                    className={cn(
                      ICON_CIRCLE,
                      "size-7 bg-primary/10 text-primary [&_svg]:size-3.5",
                    )}
                  >
                    {icon}
                  </span>
                )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span
                className={cn(
                  "block truncate text-xs leading-normal",
                  selected ? "font-bold text-foreground" : "font-normal text-muted-foreground",
                )}
              >
                {selected?.label ?? fallbackPlaceholder}
              </span>
              {selected?.badge && (
                <span
                  data-combo-meta=""
                  className="shrink-0 rounded-full border border-primary/25 bg-primary/10 px-1.5 text-[9px] font-bold text-primary"
                >
                  {selected.badge}
                </span>
              )}
            </span>
            {selected?.sublabel && (
              <span
                data-combo-meta=""
                className="block truncate text-[10px] font-normal text-muted-foreground"
              >
                {selected.sublabel}
              </span>
            )}
          </span>
          <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
            <ChevronDown
              className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
            />
          </span>
        </Button>
      </PopoverTrigger>
      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title={title}
        isArabic={isArabic}
        focusRef={searchInputRef}
        maxHeight="30rem"
        widthClassName="w-[min(380px,calc(100vw-1.5rem))]"
        className="z-[70]"
        contentProps={{ [FORM_NAVIGATION_SKIP_ATTRIBUTE]: "" }}
        onEscapeKeyDown={(e) => {
          e.stopPropagation();
        }}
      >
        <PickerHeader
          icon={icon}
          title={title}
          subtitle={subtitle ?? (isArabic ? "اختر من القائمة أو ابحث" : "Select or search")}
          count={toSystemDigits(String(options.length))}
          compact={compact}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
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
            value={search}
            onValueChange={setSearch}
            placeholder={
              searchPlaceholder ?? (isArabic ? `ابحث في ${title}...` : `Search ${title}...`)
            }
            className="h-11 text-xs"
          />
          {showFilters && (
            <div
              role="tablist"
              aria-label={isArabic ? "فلاتر سريعة" : "Quick filters"}
              className="flex shrink-0 gap-1.5 overflow-x-auto overscroll-x-contain border-b border-border/60 px-2.5 py-2 [scrollbar-width:none]"
            >
              {[
                { id: "__all__", label: isArabic ? "الكل" : "All", icon: null as ReactNode },
                ...visibleFilters,
              ].map((chip) => {
                const active = filter === chip.id;
                const count =
                  chip.id === "__all__" ? options.length : (filterCounts.get(chip.id) ?? 0);
                return (
                  <button
                    key={chip.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(chip.id)}
                    className={cn(
                      "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition [&_svg]:size-3",
                      active
                        ? "border-primary/40 bg-primary text-primary-foreground shadow-sm shadow-primary/20"
                        : "border-border/70 bg-background/70 text-muted-foreground hover:border-primary/30 hover:text-foreground",
                    )}
                  >
                    {chip.icon}
                    {chip.label}
                    <span
                      className={cn(
                        "rounded-full px-1 text-[9px] tabular-nums",
                        active ? "bg-primary-foreground/20" : "bg-muted",
                      )}
                    >
                      {toSystemDigits(String(count))}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
            <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
              {emptyText ?? (isArabic ? "لا توجد نتائج مطابقة" : "No matching results")}
            </CommandEmpty>
            {clearable && (
              <CommandItem
                value={`__empty__ ${fallbackClearLabel}`}
                onSelect={() => selectAndAdvance("")}
                className={cn(
                  "mb-1 min-h-10 cursor-pointer gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset",
                  !value ? "bg-primary/[0.08] text-primary ring-primary/25" : "ring-transparent",
                )}
              >
                <span className={cn(ICON_CIRCLE, "size-7 bg-muted text-muted-foreground")}>
                  <X className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {fallbackClearLabel}
                </span>
                <Check
                  className={cn(
                    "size-4 shrink-0 text-primary",
                    !value ? "opacity-100" : "opacity-0",
                  )}
                />
              </CommandItem>
            )}
            {groups.map((bucket) => {
              const items = bucket.items.map((option) => {
                const isSelected = value === option.id;
                const level = option.level ?? 0;
                return (
                  <CommandItem
                    key={option.id}
                    value={`${option.label} ${option.sublabel ?? ""} ${option.badge ?? ""} ${option.group ?? ""} ${option.keywords ?? ""} ${option.id}`}
                    disabled={option.disabled}
                    onSelect={() => selectAndAdvance(option.id)}
                    style={level > 0 ? { paddingInlineStart: `${0.625 + level * 1.1}rem` } : {}}
                    className={cn(
                      "relative min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors data-[disabled=true]:opacity-55",
                      isSelected
                        ? "bg-primary/[0.08] text-foreground ring-primary/25"
                        : "ring-transparent",
                    )}
                  >
                    {level > 0 && (
                      <span
                        aria-hidden
                        className="absolute inset-y-2 w-px bg-border"
                        style={{ insetInlineStart: `${0.95 + (level - 1) * 1.1}rem` }}
                      />
                    )}
                    {renderOptionIcon(option, isSelected, "size-8")}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "block truncate text-xs font-semibold",
                            isSelected && "text-primary",
                          )}
                        >
                          {option.label}
                        </span>
                        {option.badge && (
                          <span className="shrink-0 rounded-full border border-border/70 bg-muted/60 px-1.5 text-[9px] font-medium text-muted-foreground">
                            {option.badge}
                          </span>
                        )}
                      </span>
                      {option.sublabel && (
                        <span className="mt-0.5 block truncate text-[10px] font-normal text-muted-foreground">
                          {option.sublabel}
                        </span>
                      )}
                    </span>
                    <Check
                      className={cn(
                        "size-4 shrink-0 text-primary",
                        isSelected ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </CommandItem>
                );
              });
              return bucket.heading ? (
                <CommandGroup
                  key={bucket.heading}
                  heading={bucket.heading}
                  className="p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-bold [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-items]]:space-y-0.5"
                >
                  {items}
                </CommandGroup>
              ) : (
                <Fragment key="__ungrouped__">{items}</Fragment>
              );
            })}
          </CommandList>
        </Command>
        {onAddNew && (
          <div className="shrink-0 border-t border-border/70 bg-surface/80 p-1.5">
            <button
              type="button"
              onClick={() => {
                const query = search.trim();
                setOpen(false);
                setSearch("");
                onAddNew(query);
              }}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-primary/35 bg-primary/[0.05] text-xs font-bold text-primary transition hover:bg-primary/10"
            >
              <Plus className="size-4" />
              {addNewLabel ?? (isArabic ? "إضافة جديد" : "Add new")}
            </button>
          </div>
        )}
      </PickerSurface>
    </Popover>
  );
}
