import * as React from "react";
import { Check, ChevronDown, ChevronsUpDown, Search } from "lucide-react";
import { COUNTRIES, Country } from "@/lib/country-data";
import { cn } from "@/lib/utils";
import { FlagIcon } from "@/components/ui/flag-icon";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface CountrySelectorProps {
  value: Country;
  onChange: (country: Country) => void;
  disabled?: boolean;
  /** "inline" يدمج الزر داخل حقل الهاتف (بلا إطار) — يُستخدم في شاشة الدخول. */
  variant?: "default" | "inline";
}

export function CountrySelector({
  value,
  onChange,
  disabled,
  variant = "default",
}: CountrySelectorProps) {
  const inline = variant === "inline";
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const filteredCountries = React.useMemo(() => {
    if (!search.trim()) return COUNTRIES;
    const term = search.toLowerCase().trim();
    return COUNTRIES.filter(
      (c) =>
        c.nameAr.toLowerCase().includes(term) ||
        c.nameEn.toLowerCase().includes(term) ||
        c.dialCode.includes(term) ||
        c.code.toLowerCase().includes(term),
    );
  }, [search]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          aria-label={`${value.nameAr} ${value.dialCode}`}
          className={cn(
            inline
              ? "h-full shrink-0 gap-1.5 rounded-none rounded-s-[inherit] border-0 bg-transparent ps-3 pe-2 text-foreground shadow-none hover:bg-surface-2/70"
              : "h-12 px-3 min-w-[110px] justify-between border-border bg-surface text-foreground hover:border-primary/45 hover:bg-surface-2 shadow-xs rounded-2xl",
          )}
        >
          <div className="flex items-center gap-2 font-medium dir-ltr">
            <FlagIcon code={value.code} emoji={value.flag} size="size-5" />
            <span
              className={cn(
                "font-semibold tracking-tight tabular-nums",
                inline ? "text-sm" : "text-xs",
              )}
            >
              {value.dialCode}
            </span>
          </div>
          {inline ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronsUpDown className="mr-1 h-3.5 w-3.5 shrink-0 opacity-50 text-muted-foreground" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[280px] p-0 border-border bg-popover text-popover-foreground shadow-2xl rounded-2xl backdrop-blur-xl"
        align="start"
        collisionPadding={12}
      >
        <div className="p-2 border-b border-border flex items-center gap-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            type="text"
            placeholder="ابحث عن الدولة أو الرمز..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground dir-rtl"
          />
        </div>
        <div className="max-h-[220px] overflow-y-auto p-1 text-xs">
          {filteredCountries.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground dir-rtl">
              لا توجد نتائج مطابقة
            </div>
          ) : (
            filteredCountries.map((country) => {
              const isSelected = country.code === value.code;
              return (
                <button
                  key={country.code}
                  type="button"
                  onClick={() => {
                    onChange(country);
                    setOpen(false);
                  }}
                  className={cn(
                    "w-full flex items-center justify-between px-3 py-2 text-xs rounded-xl transition-colors dir-rtl cursor-pointer",
                    isSelected
                      ? "bg-primary/15 text-foreground font-bold"
                      : "hover:bg-surface-2 text-muted-foreground",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <FlagIcon code={country.code} emoji={country.flag} size="size-5" />
                    <span className="truncate">{country.nameAr}</span>
                  </div>
                  <div dir="ltr" className="flex items-center gap-2 font-mono text-xs">
                    <span className="text-muted-foreground">{country.dialCode}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 text-primary" />}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
