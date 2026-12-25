import { useMemo, useState } from "react";
import { Check, ChevronsUpDown, Crown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { CurrencyFlag } from "@/components/currency/currency-flag";
import type { CurrencyRow } from "@/hooks/use-currencies";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

/** العملات الأكثر استخدامًا في المنطقة تظهر أولًا. */
const POPULAR = ["YER", "SAR", "USD", "AED", "OMR", "KWD", "EUR", "EGP"];

function nameOf(row: CurrencyRow, isAr: boolean) {
  return (isAr ? row.name_ar || row.name_en : row.name_en || row.name_ar) || row.code;
}

/**
 * منتقي العملة الأساسية — يعرض العملات «المفعّلة» فقط من كتالوج العملات
 * (العملة الأساسية يجب أن تكون مفعّلة)، بعلم الدولة والرمز والمنازل.
 * الاعتماد الفعلي يمر عبر مسار الخادم المحمي (`onPick`).
 */
export function BaseCurrencyPicker({
  currencies,
  baseCurrency,
  isAr,
  disabled,
  busy,
  onPick,
}: {
  currencies: CurrencyRow[];
  baseCurrency: string;
  isAr: boolean;
  disabled?: boolean;
  busy?: boolean;
  onPick: (row: CurrencyRow) => void;
}) {
  const t = (ar: string, en: string) => (isAr ? ar : en);
  const [open, setOpen] = useState(false);
  const active = useMemo(() => currencies.filter((c) => c.is_active), [currencies]);
  const popular = useMemo(
    () =>
      POPULAR.map((code) => active.find((c) => c.code === code)).filter((c): c is CurrencyRow =>
        Boolean(c),
      ),
    [active],
  );
  const rest = useMemo(() => active.filter((c) => !POPULAR.includes(c.code)), [active]);

  const item = (row: CurrencyRow, group: string) => {
    const selected = row.code === baseCurrency;
    return (
      <CommandItem
        key={`${group}-${row.code}`}
        value={`${group} ${row.code} ${row.name_ar} ${row.name_en} ${row.symbol}`}
        onSelect={() => {
          setOpen(false);
          if (!selected) onPick(row);
        }}
        className="gap-2.5 rounded-lg px-2 py-2"
      >
        <CurrencyFlag code={row.code} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-semibold text-foreground">
            {nameOf(row, isAr)}
          </span>
          <span className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <span className="font-mono font-semibold" dir="ltr">
              {row.code}
            </span>
            <span className="size-1 rounded-full bg-border" aria-hidden />
            {t(`${toSystemDigits(row.decimal_places)} منازل`, `${row.decimal_places} decimals`)}
          </span>
        </span>
        <bdi className="min-w-9 shrink-0 rounded-md border border-border/60 bg-background px-1.5 py-0.5 text-center text-[11px] font-bold text-foreground">
          {row.symbol}
        </bdi>
        {selected ? (
          <Crown className="size-4 shrink-0 text-amber-500" />
        ) : (
          <Check className="size-4 shrink-0 opacity-0" />
        )}
      </CommandItem>
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled || busy}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={cn(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-background/80 px-3 text-[12px] font-bold text-primary backdrop-blur transition",
            "hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
            "disabled:pointer-events-none disabled:opacity-50",
          )}
        >
          <ChevronsUpDown className="size-3.5" />
          {busy ? t("جارٍ الاعتماد…", "Applying…") : t("تغيير العملة الأساسية", "Change base")}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(360px,calc(100vw-2rem))] p-0">
        <Command dir={isAr ? "rtl" : "ltr"}>
          <CommandInput placeholder={t("ابحث: ريال، USD، $", "Search: riyal, USD, $")} />
          <CommandList className="max-h-[min(340px,55vh)] p-1">
            <CommandEmpty>
              {t(
                "لا توجد عملة مفعّلة مطابقة. فعّل العملة من الكتالوج أولًا.",
                "No matching active currency. Activate it in the catalogue first.",
              )}
            </CommandEmpty>
            {popular.length > 0 && (
              <CommandGroup heading={t("الأكثر استخدامًا", "Popular")}>
                {popular.map((c) => item(c, "popular"))}
              </CommandGroup>
            )}
            {rest.length > 0 && (
              <CommandGroup heading={t("بقية العملات المفعّلة", "Other active currencies")}>
                {rest.map((c) => item(c, "all"))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
