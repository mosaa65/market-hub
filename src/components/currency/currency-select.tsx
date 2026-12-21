import * as React from "react";
import { Check, ChevronDown, Coins } from "lucide-react";
import { useCurrencies, type CurrencyRow } from "@/hooks/use-currencies";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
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
import { cn } from "@/lib/utils";
import { FlagIcon, currencyToCountryCode } from "@/components/ui/flag-icon";

/** اختيار عملة موحّد، صغير في حالته المغلقة وبنفس سطح قائمة طرق الدفع عند الفتح. */
export function CurrencySelect({
  value,
  onChange,
  baseCurrency,
  disabled,
  className,
  id,
  "aria-label": ariaLabel,
  includeBaseOption = true,
}: {
  value: string | null | undefined;
  onChange: (code: string) => void;
  baseCurrency?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  includeBaseOption?: boolean;
}) {
  const { activeCurrencies, baseCurrency: fetchedBase } = useCurrencies();
  const base = (baseCurrency ?? fetchedBase ?? "YER").trim().toUpperCase();
  const current = (value ?? base).trim().toUpperCase();
  const compact = useIsCompactViewport();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const searchRef = React.useRef<HTMLInputElement | null>(null);

  const options = React.useMemo(() => {
    const map = new Map<string, CurrencyRow>();
    for (const currency of activeCurrencies) {
      const code = currency.code.trim().toUpperCase();
      if (code) map.set(code, { ...currency, code });
    }
    if (!map.has(base) && (map.size === 0 || current === base)) {
      map.set(base, {
        code: base,
        name_ar: base === "YER" ? "ريال يمني" : base,
        name_en: base,
        symbol: base,
        decimal_places: 2,
        is_active: true,
        is_system: true,
        sort_order: 0,
        last_rate: null,
        last_rate_date: null,
      });
    }
    if (current && !map.has(current)) {
      map.set(current, {
        code: current,
        name_ar: current,
        name_en: current,
        symbol: current,
        decimal_places: 2,
        is_active: true,
        is_system: false,
        sort_order: 999,
        last_rate: null,
        last_rate_date: null,
      });
    }
    return Array.from(map.values());
  }, [activeCurrencies, base, current]);

  const selected = options.find((currency) => currency.code === current) ?? options[0];
  const selectedFlag = selected ? currencyToCountryCode(selected.code) : null;

  React.useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "c"
      )
        return;
      if (disabled) return;
      const target = event.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable
      )
        return;
      const visibleTriggers = Array.from(
        document.querySelectorAll<HTMLElement>("[data-currency-trigger]"),
      ).filter((element) => element.offsetParent !== null);
      if (visibleTriggers[0] !== triggerRef.current) return;
      event.preventDefault();
      triggerRef.current?.focus();
      setOpen(true);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [disabled]);

  React.useEffect(() => {
    if (open) window.setTimeout(() => searchRef.current?.focus(), 80);
    else setQuery("");
  }, [open]);

  return (
    <div className={cn("relative min-w-0", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={id}
            type="button"
            variant="outline"
            data-currency-trigger
            aria-label={ariaLabel ?? "عملة الدفع"}
            aria-expanded={open}
            aria-keyshortcuts="Alt+C"
            title="اختصار فتح العملات: Alt+C"
            disabled={disabled}
            className={cn(
              "group h-8 min-w-0 w-full justify-between gap-1 rounded-xl border-border/70 bg-background/80 px-1.5 text-[10px] font-bold shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035]",
              open && "border-primary/60 ring-2 ring-primary/15",
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="grid size-5 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
                {selectedFlag ? (
                  <FlagIcon code={selectedFlag} size="size-3.5" />
                ) : (
                  <Coins className="size-3" />
                )}
              </span>
              <span className="truncate">{selected?.code ?? base}</span>
            </span>
            <ChevronDown
              className={cn(
                "size-3 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
          </Button>
        </PopoverTrigger>

        <PickerSurface
          open={open}
          onOpenChange={setOpen}
          compact={compact}
          title="العملات"
          isArabic
          focusRef={searchRef}
        >
          <PickerHeader
            icon={<Coins />}
            title="عملة الدفع"
            subtitle="اختر العملة الإضافية للدفع مع بقاء الأسعار بالعملة الأساسية"
            count={options.length}
            compact={compact}
            isArabic
            onClose={() => setOpen(false)}
          />
          <Command dir="rtl" className={PICKER_COMMAND_CLASS}>
            <CommandInput
              ref={searchRef}
              value={query}
              onValueChange={setQuery}
              placeholder="ابحث عن عملة..."
              className="h-9 text-xs"
            />
            <CommandList className={PICKER_LIST_CLASS}>
              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                لا توجد عملة مطابقة
              </CommandEmpty>
              {options.map((currency) => {
                const flag = currencyToCountryCode(currency.code);
                const isSelected = currency.code === current;
                return (
                  <CommandItem
                    key={currency.code}
                    value={`${currency.code} ${currency.name_ar} ${currency.name_en}`}
                    onSelect={() => {
                      onChange(currency.code);
                      setOpen(false);
                    }}
                    className="my-0.5 min-h-9 rounded-xl px-2 py-1.5 text-xs"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-muted/70">
                        {flag ? (
                          <FlagIcon code={flag} size="size-4" />
                        ) : (
                          <Coins className="size-3.5 text-primary" />
                        )}
                      </span>
                      <span className="inline-flex min-w-9 items-center justify-center rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-black text-primary">
                        {currency.code}
                      </span>
                      <span className="truncate font-semibold">{currency.name_ar}</span>
                      {currency.code === base && (
                        <span className="mr-auto text-[9px] text-muted-foreground">أساسية</span>
                      )}
                    </span>
                    {isSelected && <Check className="size-4 shrink-0 text-primary" />}
                  </CommandItem>
                );
              })}
            </CommandList>
          </Command>
        </PickerSurface>
      </Popover>
    </div>
  );
}
