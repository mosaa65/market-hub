import { useMemo, useRef, useState, type ReactNode } from "react";
import { Building2, Check, ChevronDown, Layers, Landmark, Smartphone, Wallet } from "lucide-react";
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

export type TreasuryAccountKind = "group" | "cashbox" | "bank" | "wallet";

export interface TreasuryAccountOption {
  /** معرّف كشف الخزينة (`treasury:cashbox:<id>` أو `treasury:group:bank`...). */
  id: string;
  name: string;
  kind: TreasuryAccountKind;
  /** رمز الحساب أو الصندوق أو اسم البنك. */
  code?: string | null;
  /** سطر وصفي صغير تحت الاسم (رقم الحساب، العملة…). */
  hint?: string | null;
  currency?: string | null;
  isDefault?: boolean | null;
}

interface TreasuryAccountPickerProps {
  options: TreasuryAccountOption[];
  value: string;
  onChange: (value: string) => void;
  lang?: string;
  loading?: boolean;
  className?: string;
  disabled?: boolean;
}

const KIND_META: Record<
  TreasuryAccountKind,
  {
    ar: string;
    en: string;
    singleAr: string;
    singleEn: string;
    icon: ReactNode;
    tone: string;
    ring: string;
  }
> = {
  group: {
    ar: "حسابات تجميعية",
    singleAr: "تجميعي",
    singleEn: "Combined",
    en: "Combined",
    icon: <Layers />,
    tone: "bg-primary/12 text-primary",
    ring: "ring-primary/30 bg-primary/[0.07]",
  },
  cashbox: {
    ar: "الصناديق",
    singleAr: "صندوق",
    singleEn: "Cashbox",
    en: "Cashboxes",
    icon: <Wallet />,
    tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
    ring: "ring-emerald-500/30 bg-emerald-500/[0.07]",
  },
  bank: {
    ar: "الحسابات البنكية",
    singleAr: "حساب بنكي",
    singleEn: "Bank",
    en: "Bank accounts",
    icon: <Building2 />,
    tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
    ring: "ring-sky-500/30 bg-sky-500/[0.07]",
  },
  wallet: {
    ar: "المحافظ الإلكترونية",
    singleAr: "محفظة",
    singleEn: "Wallet",
    en: "E-wallets",
    icon: <Smartphone />,
    tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
    ring: "ring-amber-500/30 bg-amber-500/[0.07]",
  },
};

const KIND_ORDER: TreasuryAccountKind[] = ["group", "cashbox", "bank", "wallet"];

/**
 * قائمة الصناديق والبنوك والمحافظ — بنفس سلوك القوائم الموحدة (العملاء،
 * الموردين، طرق الدفع، العملات): لوحة ثابتة على الجوال، منبثقة مقاسة على
 * سطح المكتب، بحث، فرز محفوظ، عدّاد استخدام، وتجميع حسب نوع الوعاء.
 */
export function TreasuryAccountPicker({
  options,
  value,
  onChange,
  lang = "ar",
  loading = false,
  className,
  disabled = false,
}: TreasuryAccountPickerProps) {
  const [open, setOpenState] = useState(false);
  const compact = useIsCompactViewport();
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isArabic = lang === "ar";
  const selected = options.find((option) => option.id === value);
  const selectedMeta = selected ? KIND_META[selected.kind] : null;

  const allowedSorts = useMemo<PickerSortId[]>(() => ["usage", "recent", "code", "name"], []);
  const showSort = options.length >= PICKER_SORT_MIN_OPTIONS;
  const [sort, setSort] = usePickerSort("treasury-account", "usage", allowedSorts);
  const { usage, record, refresh } = usePickerUsage("treasury-account");

  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (next) refresh();
  };

  const select = (id: string) => {
    record(id);
    onChange(id);
    setOpen(false);
  };

  const groups = useMemo(
    () =>
      KIND_ORDER.map((kind) => {
        const items = options.filter((option) => option.kind === kind);
        // المجموعات التجميعية تبقى بترتيبها الثابت؛ الأوعية تُفرز حسب اختيار المستخدم،
        // مع تثبيت الوعاء الافتراضي أولًا.
        const sorted =
          kind === "group" || !showSort
            ? items
            : sortPickerItems(items, sort, usage, {
                id: (o) => o.id,
                name: (o) => o.name,
                code: (o) => o.code,
              });
        const pinned = sorted.filter((o) => o.isDefault);
        return { kind, items: [...pinned, ...sorted.filter((o) => !o.isDefault)] };
      }).filter((group) => group.items.length > 0),
    [options, showSort, sort, usage],
  );

  const placeholder = loading
    ? isArabic
      ? "جارٍ تحميل الحسابات…"
      : "Loading accounts…"
    : isArabic
      ? "اختر الصندوق أو الحساب البنكي"
      : "Select cashbox or bank account";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={isArabic ? "الصندوق أو الحساب" : "Cashbox or account"}
          disabled={disabled}
          className={cn(
            "group h-10 w-full min-w-0 items-center justify-between gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.03]",
            className,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-lg shadow-2xs [&_svg]:size-4",
                selectedMeta?.tone ?? "bg-muted text-muted-foreground",
              )}
            >
              {selectedMeta?.icon ?? <Landmark />}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block truncate text-xs font-bold leading-normal",
                  selected ? "text-foreground" : "text-muted-foreground",
                )}
              >
                {selected ? selected.name : placeholder}
              </span>
              {selected && (selected.hint || selected.code) ? (
                <span className="hidden truncate font-mono text-[10px] text-muted-foreground sm:block">
                  {selected.hint || selected.code}
                </span>
              ) : null}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {selected && selectedMeta ? (
              <span className="hidden rounded-md border border-border/60 bg-surface-2/70 px-2 py-0.5 text-[10px] font-bold text-muted-foreground sm:inline">
                {isArabic ? selectedMeta.singleAr : selectedMeta.singleEn}
              </span>
            ) : null}
            {selected?.isDefault ? (
              <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                {isArabic ? "افتراضي" : "Default"}
              </span>
            ) : null}
            <span className="grid size-6 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </span>
        </Button>
      </PopoverTrigger>

      <PickerSurface
        open={open}
        onOpenChange={setOpen}
        compact={compact}
        title={isArabic ? "الصناديق والبنوك" : "Cashboxes & banks"}
        isArabic={isArabic}
        focusRef={searchInputRef}
        widthClassName="w-[min(400px,calc(100vw-1rem))]"
      >
        <PickerHeader
          icon={<Landmark />}
          title={isArabic ? "الصناديق والبنوك" : "Cashboxes & banks"}
          subtitle={
            isArabic ? "اختر الوعاء المالي لعرض كشف حركته" : "Choose a vessel to view its movements"
          }
          count={options.length}
          compact={compact}
          isArabic={isArabic}
          onClose={() => setOpen(false)}
          iconClassName="rounded-xl border-primary/15 bg-primary/10 text-primary"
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
            placeholder={isArabic ? "ابحث بالاسم أو الرمز أو البنك…" : "Search name, code or bank…"}
            className="h-11 text-xs"
          />
          <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
            <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
              {isArabic ? "لا توجد حسابات مطابقة" : "No matching accounts"}
            </CommandEmpty>
            {groups.map((group, groupIndex) => {
              const meta = KIND_META[group.kind];
              return (
                <div key={group.kind}>
                  {groupIndex > 0 && <CommandSeparator className="my-1 bg-border/50" />}
                  <CommandGroup
                    heading={
                      <span className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <span>{isArabic ? meta.ar : meta.en}</span>
                        <span className="font-mono tabular-nums">{group.items.length}</span>
                      </span>
                    }
                    className="p-0 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-items]]:space-y-1"
                  >
                    {group.items.map((option) => {
                      const active = option.id === value;
                      return (
                        <CommandItem
                          key={option.id}
                          value={`${option.name} ${option.code ?? ""} ${option.hint ?? ""} ${option.currency ?? ""} ${meta.ar} ${meta.en} ${option.id}`}
                          onSelect={() => select(option.id)}
                          className={cn(
                            "min-h-12 items-center justify-between gap-2 rounded-xl px-2.5 py-2 ring-1 ring-inset transition-colors",
                            active
                              ? cn("text-foreground", meta.ring)
                              : "ring-transparent hover:bg-muted/60",
                          )}
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span
                              className={cn(
                                "grid size-8 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
                                meta.tone,
                              )}
                            >
                              {meta.icon}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5">
                                <span className="truncate text-xs font-bold text-foreground">
                                  {option.name}
                                </span>
                                {option.isDefault ? (
                                  <span className="shrink-0 rounded-md border border-primary/25 bg-primary/10 px-1.5 text-[9px] font-bold text-primary">
                                    {isArabic ? "افتراضي" : "Default"}
                                  </span>
                                ) : null}
                              </span>
                              {option.hint || option.code ? (
                                <span className="block truncate font-mono text-[10px] text-muted-foreground">
                                  {option.hint || option.code}
                                </span>
                              ) : null}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {option.currency ? (
                              <span className="rounded-md bg-surface-2/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
                                {option.currency}
                              </span>
                            ) : null}
                            <Check
                              className={cn(
                                "size-4 text-primary transition-opacity",
                                active ? "opacity-100" : "opacity-0",
                              )}
                            />
                          </span>
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                </div>
              );
            })}
          </CommandList>
        </Command>
      </PickerSurface>
    </Popover>
  );
}
