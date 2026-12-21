import { useCurrencies, type CurrencyRow } from "@/hooks/use-currencies";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { FlagIcon, currencyToCountryCode } from "@/components/ui/flag-icon";

/** قائمة عملات موحّدة صغيرة لكل شاشات البيع والشراء والتحصيل والسندات. */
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
  const current = (value ?? "").trim().toUpperCase();
  const options = new Map<string, CurrencyRow>();

  // The base currency is already part of `currencies`; dedupe by ISO code.
  for (const currency of activeCurrencies) {
    const code = currency.code.trim().toUpperCase();
    if (code) options.set(code, { ...currency, code });
  }
  if (!options.has(base) && (options.size === 0 || current === base)) {
    options.set(base, {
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
  if (current && !options.has(current)) {
    options.set(current, {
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

  const selected = options.get(current);
  const selectedLabel = selected ? `${selected.code} — ${selected.name_ar}` : current || undefined;
  const flagCode = currencyToCountryCode(current || base);

  const currencyOption = (currency: CurrencyRow) => (
    <span className="flex min-w-0 items-center gap-2">
      {currencyToCountryCode(currency.code) ? (
        <FlagIcon
          code={currencyToCountryCode(currency.code)!}
          size="size-4"
          className="shrink-0 rounded-sm shadow-sm"
        />
      ) : null}
      <span className="inline-flex min-w-8 items-center justify-center rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-black text-primary">
        {currency.code}
      </span>
      <span className="truncate">{currency.name_ar}</span>
      {currency.code === base && (
        <span className="mr-auto text-[9px] text-muted-foreground">أساسية</span>
      )}
    </span>
  );

  return (
    <Select value={current || undefined} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          "h-8 min-w-0 gap-1.5 rounded-lg border-border/80 bg-card px-2 text-[11px] font-semibold shadow-sm transition-colors hover:border-primary/40 focus:ring-2 focus:ring-primary/15 [&>svg]:size-3.5 [&>svg]:opacity-60",
          className,
        )}
      >
        <SelectValue placeholder={includeBaseOption ? `العملة الأساسية (${base})` : "اختر العملة"}>
          <span className="flex min-w-0 items-center gap-1.5">
            {flagCode ? (
              <FlagIcon code={flagCode} size="size-4" className="shrink-0 rounded-sm" />
            ) : null}
            <span className="truncate">{selectedLabel}</span>
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent
        align="end"
        className="min-w-[180px] rounded-xl border-border/80 p-1 shadow-xl"
      >
        {Array.from(options.values()).map((currency) => (
          <SelectItem
            key={currency.code}
            value={currency.code}
            className="rounded-lg py-1.5 pl-2 pr-8 text-[11px]"
          >
            {currencyOption(currency)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
