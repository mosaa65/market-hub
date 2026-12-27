import * as React from "react";
import { AlertTriangle, Check, ChevronDown, Coins, Globe2, RefreshCw, Star } from "lucide-react";
import { useCurrencies, type CurrencyRow } from "@/hooks/use-currencies";
import { useEffectiveRate } from "@/hooks/use-effective-rate";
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
import { CurrencyFlag } from "@/components/currency/currency-flag";
import { CurrencyRateQuickEditor } from "@/components/currency/currency-rate-quick-editor";
import { formatFxRate } from "@/lib/currency/format-rate";
import { normalizeForSearch } from "@/design/fuzzy";
import { useAuth } from "@/lib/auth";
import { toSystemDigits } from "@/lib/format-preferences";
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import { todayKey } from "@/lib/time/business-date";
import { cn } from "@/lib/utils";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
const CURRENCY_SORTS: PickerSortId[] = ["usage", "code", "name"];

function currencyCommandFilter(value: string, search: string): number {
  const needle = normalizeForSearch(search);
  if (!needle) return 1;
  const hay = normalizeForSearch(value);
  if (hay.includes(needle)) return 1;
  const tokens = needle.split(" ").filter(Boolean);
  return tokens.every((token) => hay.includes(token)) ? 0.8 : 0;
}

function placeholderCurrency(code: string, isBase: boolean): CurrencyRow {
  return {
    code,
    name_ar: code === "YER" ? "ريال يمني" : code,
    name_en: code,
    symbol: code,
    decimal_places: 2,
    is_active: true,
    is_system: isBase,
    sort_order: isBase ? 0 : 999,
    last_rate: null,
    last_rate_date: null,
  };
}

/** شارة رمز العملة بنفس لغة شارة كود الحساب في قائمة طرق الدفع. */
function CurrencyCodeBadge({ code, base }: { code: string; base?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums shadow-2xs [unicode-bidi:isolate]",
        base
          ? "border-amber-400/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : "border-primary/25 bg-primary/10 text-primary",
      )}
    >
      {base && <Star className="size-2.5 shrink-0 fill-current opacity-80" />}
      {code}
    </span>
  );
}

export interface CurrencySelectProps {
  value: string | null | undefined;
  onChange: (code: string) => void;
  baseCurrency?: string;
  disabled?: boolean;
  /** تخطيط الغلاف فقط (العرض/الأعمدة). */
  className?: string;
  /** تخصيص زر الفتح نفسه عند الحاجة. */
  triggerClassName?: string;
  id?: string;
  "aria-label"?: string;
  /** عنوان القائمة ونص الحقل للقارئ الآلي. */
  label?: string;
  /** تاريخ المستند لعرض السعر الفعّال في الحقل (افتراضيًا اليوم). */
  rateDate?: string | null;
  /** إظهار سعر الصرف تحت اسم العملة الأجنبية في الحقل. */
  showRate?: boolean;
  /** md = ارتفاع حقول النماذج (h-10)، sm = الشاشات الكثيفة كنقاط البيع (h-9). */
  size?: "md" | "sm";
  /** compact = علم ورمز فقط للخلايا الضيقة (صفوف توزيع الدفع). */
  variant?: "field" | "compact";
  /** عند false لا يُضاف خيار العملة الأساسية إن لم يكن ضمن العملات النشطة. */
  includeBaseOption?: boolean;
}

/**
 * قائمة العملات الموحّدة — نفس سطح وتصميم قائمة طرق الدفع والعملاء:
 * حقل رسمي بعلم العملة واسمها وسعرها، ولوحة بحث وفرز ومجموعات
 * (الأساسية / الأجنبية)، مع تحديث سريع لسعر صرف اليوم لمن يملك الصلاحية.
 */
export function CurrencySelect({
  value,
  onChange,
  baseCurrency,
  disabled,
  className,
  triggerClassName,
  id,
  "aria-label": ariaLabel,
  label,
  rateDate,
  showRate = true,
  size = "md",
  variant = "field",
  includeBaseOption = true,
}: CurrencySelectProps) {
  const { activeCurrencies, baseCurrency: fetchedBase, isLoading } = useCurrencies();
  const { hasRole } = useAuth();
  const canEditRates = hasRole("manager");
  const base = (baseCurrency ?? fetchedBase ?? FALLBACK_BASE_CURRENCY).trim().toUpperCase();
  const current = (value || base).trim().toUpperCase();
  const compact = useIsCompactViewport();
  const [open, setOpenState] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [rateEditing, setRateEditing] = React.useState<string | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const [sort, setSort] = usePickerSort("currency", "usage", CURRENCY_SORTS);
  const { usage, record, refresh } = usePickerUsage("currency");
  const title = label ?? ariaLabel ?? "عملة الدفع";

  const setOpen = React.useCallback(
    (next: boolean) => {
      setOpenState(next);
      if (next) refresh();
      else {
        setQuery("");
        setRateEditing(null);
      }
    },
    [refresh],
  );

  const options = React.useMemo(() => {
    const map = new Map<string, CurrencyRow>();
    for (const currency of activeCurrencies) {
      const code = currency.code.trim().toUpperCase();
      if (code) map.set(code, { ...currency, code });
    }
    if (includeBaseOption && !map.has(base)) map.set(base, placeholderCurrency(base, true));
    if (current && !map.has(current)) map.set(current, placeholderCurrency(current, false));
    return Array.from(map.values());
  }, [activeCurrencies, base, current, includeBaseOption]);

  const baseRow = options.find((c) => c.code === base) ?? null;
  const foreign = React.useMemo(() => {
    const list = options.filter((c) => c.code !== base);
    if (options.length < PICKER_SORT_MIN_OPTIONS) {
      return [...list].sort((a, b) => a.sort_order - b.sort_order);
    }
    return sortPickerItems(list, sort, usage, {
      id: (c) => c.code,
      code: (c) => c.code,
      name: (c) => c.name_ar,
    });
  }, [options, base, sort, usage]);

  const selected = options.find((c) => c.code === current) ?? baseRow ?? options[0] ?? null;
  const isForeign = Boolean(selected && selected.code !== base);
  const isCompactTrigger = variant === "compact";
  const fx = useEffectiveRate(
    selected?.code ?? base,
    base,
    rateDate,
    showRate && isForeign && !isCompactTrigger,
  );
  const editingRow = rateEditing ? (options.find((c) => c.code === rateEditing) ?? null) : null;

  const choose = (code: string) => {
    record(code);
    onChange(code);
    setOpen(false);
    const trigger = triggerRef.current;
    if (trigger)
      window.setTimeout(() => trigger.isConnected && moveFieldFocus(trigger, "next"), 60);
  };

  // Alt+C يفتح أول قائمة عملات ظاهرة في الشاشة.
  React.useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.code !== "KeyC" && event.key.toLowerCase() !== "c") return;
      if (disabled) return;
      const target = event.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      )
        return;
      const visible = Array.from(
        document.querySelectorAll<HTMLElement>("[data-currency-trigger]"),
      ).filter((element) => element.offsetParent !== null);
      if (visible[0] !== triggerRef.current) return;
      event.preventDefault();
      triggerRef.current?.focus();
      setOpen(true);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [disabled, setOpen]);

  const rateLine = (() => {
    if (!selected) return { text: "", tone: "muted" as const };
    if (!isForeign) return { text: "العملة الأساسية للمنشأة", tone: "muted" as const };
    if (!showRate) return { text: selected.name_en || selected.code, tone: "muted" as const };
    if (fx.isLoading) return { text: "جارٍ جلب سعر الصرف…", tone: "muted" as const };
    if (!fx.rateReady) return { text: "لا يوجد سعر صرف لهذا التاريخ", tone: "warn" as const };
    return {
      text: `1 ${selected.code} = ${formatFxRate(fx.rate)} ${base}`,
      tone: "muted" as const,
    };
  })();

  const today = todayKey();

  const renderRow = (currency: CurrencyRow) => {
    const isSelected = currency.code === selected?.code;
    const isBase = currency.code === base;
    const lastRate = Number(currency.last_rate);
    const hasRate = lastRate > 0;
    const isToday = currency.last_rate_date === today;
    return (
      <CommandItem
        key={currency.code}
        value={`${currency.code} ${currency.name_ar} ${currency.name_en} ${currency.symbol}`}
        onSelect={() => choose(currency.code)}
        className={cn(
          "group/row flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
          isSelected
            ? "border-primary/40 bg-primary/10"
            : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
        )}
      >
        <CurrencyFlag code={currency.code} size="sm" className="size-8 ring-1" />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-xs font-bold text-foreground">
            {currency.name_ar}
          </span>
          <span
            className={cn(
              "flex items-center gap-1 truncate text-[10px]",
              !isBase && !hasRate ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground",
            )}
          >
            {isBase ? (
              "العملة الأساسية · سعر 1"
            ) : hasRate ? (
              <>
                <span className="font-mono tabular-nums [unicode-bidi:isolate]">
                  {formatFxRate(lastRate)} {base}
                </span>
                <span
                  className={cn(
                    "rounded px-1 text-[9px] font-bold",
                    isToday
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {isToday ? "اليوم" : toSystemDigits(currency.last_rate_date ?? "")}
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="size-3" />
                بلا سعر صرف
              </>
            )}
          </span>
        </div>
        {!isBase && canEditRates && (
          <button
            type="button"
            tabIndex={-1}
            title="تحديث سعر صرف اليوم"
            aria-label={`تحديث سعر صرف ${currency.name_ar} لليوم`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setRateEditing(currency.code);
            }}
            className={cn(
              "grid size-7 shrink-0 place-items-center rounded-lg border text-muted-foreground transition hover:border-primary/30 hover:bg-primary/10 hover:text-primary",
              rateEditing === currency.code
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-border/60 bg-background/70",
              !hasRate && "border-amber-400/40 text-amber-600",
            )}
          >
            <RefreshCw className="size-3.5" />
          </button>
        )}
        <CurrencyCodeBadge code={currency.code} base={isBase} />
        <Check
          className={cn("size-4 shrink-0 text-primary", isSelected ? "opacity-100" : "opacity-0")}
        />
      </CommandItem>
    );
  };

  return (
    <div className={cn("relative min-w-0", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            data-form-nav
            data-currency-trigger
            aria-label={ariaLabel ?? title}
            aria-expanded={open}
            aria-keyshortcuts="Alt+C"
            title="اختصار فتح العملات: Alt+C"
            disabled={disabled}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key === "Enter") {
                event.preventDefault();
                if (selected) moveFieldFocus(event.currentTarget, "next");
                else setOpen(true);
                return;
              }
              if ([" ", "ArrowDown", "ArrowUp"].includes(event.key)) {
                event.preventDefault();
                setOpen(true);
              }
            }}
            className={cn(
              "group relative w-full min-w-0 items-center justify-between gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035]",
              isCompactTrigger ? "h-10 px-2" : size === "sm" ? "h-9 rounded-xl px-2" : "h-10",
              open && "border-primary/60 ring-2 ring-primary/15",
              disabled && "cursor-not-allowed opacity-60",
              triggerClassName,
            )}
          >
            {isCompactTrigger ? (
              <>
                <span className="flex min-w-0 items-center gap-1.5">
                  <CurrencyFlag code={selected?.code ?? base} size="xs" className="ring-1" />
                  <span className="truncate font-mono text-xs font-black text-foreground">
                    {selected?.code ?? base}
                  </span>
                </span>
                <ChevronDown
                  className={cn(
                    "size-3.5 shrink-0 text-muted-foreground transition-transform",
                    open && "rotate-180",
                  )}
                />
              </>
            ) : (
              <>
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  {selected ? (
                    <CurrencyFlag
                      code={selected.code}
                      size="sm"
                      className={cn("ring-1", size === "sm" && "size-6")}
                    />
                  ) : (
                    <span className="grid size-7 place-items-center rounded-full bg-primary/10 text-primary">
                      <Coins className="size-3.5" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold leading-normal text-foreground">
                      {isLoading && !selected ? "جارٍ التحميل…" : (selected?.name_ar ?? base)}
                    </span>
                    <span
                      className={cn(
                        "block truncate text-[10px] leading-tight",
                        rateLine.tone === "warn"
                          ? "font-semibold text-amber-700 dark:text-amber-300"
                          : "text-muted-foreground",
                      )}
                      dir="auto"
                    >
                      {rateLine.text}
                    </span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <CurrencyCodeBadge code={selected?.code ?? base} base={!isForeign} />
                  <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
                    <ChevronDown
                      className={cn(
                        "size-3.5 transition-transform duration-200",
                        open && "rotate-180",
                      )}
                    />
                  </span>
                </span>
              </>
            )}
          </Button>
        </PopoverTrigger>

        <PickerSurface
          open={open}
          onOpenChange={setOpen}
          compact={compact}
          title={title}
          isArabic
          focusRef={searchRef}
        >
          <PickerHeader
            icon={<Coins />}
            title={title}
            subtitle={
              canEditRates
                ? "اختر العملة · زر التحديث يسجّل سعر صرف اليوم مباشرة"
                : "اختر العملة · الأسعار مقابل العملة الأساسية"
            }
            count={options.length}
            compact={compact}
            isArabic
            onClose={() => setOpen(false)}
          />
          {options.length >= PICKER_SORT_MIN_OPTIONS && (
            <PickerSortChips
              allowed={CURRENCY_SORTS}
              value={sort}
              onChange={setSort}
              isArabic
              labels={{ code: "الرمز" }}
              onAfterChange={() => {
                listRef.current?.scrollTo({ top: 0 });
                searchRef.current?.focus();
              }}
            />
          )}
          <Command dir="rtl" filter={currencyCommandFilter} className={PICKER_COMMAND_CLASS}>
            <CommandInput
              ref={searchRef}
              value={query}
              onValueChange={setQuery}
              placeholder="ابحث بالاسم أو الرمز: دولار، USD، ريال…"
              className="h-11 text-xs"
            />
            <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
              <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
                لا توجد عملة مطابقة — فعّل العملات من الإعدادات ← العملات
              </CommandEmpty>
              {baseRow && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Star className="size-3.5" />
                      العملة الأساسية
                    </span>
                  }
                  className="mb-1"
                >
                  {renderRow(baseRow)}
                </CommandGroup>
              )}
              {foreign.length > 0 && (
                <CommandGroup
                  heading={
                    <span className="flex items-center gap-1.5 text-[11px] font-bold text-primary/80">
                      <Globe2 className="size-3.5" />
                      العملات الأجنبية
                      <span className="rounded-full bg-muted px-1.5 font-mono text-[9px] text-muted-foreground">
                        {toSystemDigits(foreign.length)}
                      </span>
                    </span>
                  }
                  className="mb-1"
                >
                  {foreign.map(renderRow)}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
          {editingRow && (
            <CurrencyRateQuickEditor
              key={editingRow.code}
              currency={editingRow}
              baseCurrency={base}
              onCancel={() => {
                setRateEditing(null);
                searchRef.current?.focus();
              }}
              onDone={() => {
                setRateEditing(null);
                searchRef.current?.focus();
              }}
            />
          )}
        </PickerSurface>
      </Popover>
    </div>
  );
}
