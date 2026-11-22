import { useMemo, useState, useRef } from "react";
import { Check, ChevronDown, FileText, Search, Calendar, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { money } from "@/lib/format";
import { formatFormalDate } from "@/lib/format-preferences";
import type { ReturnSourceInvoice } from "@/lib/returns/create-return";

interface InvoicePickerProps {
  options: ReturnSourceInvoice[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  lang: string;
  label?: string;
  placeholder?: string;
  disabledPlaceholder?: string;
  className?: string;
}

export function InvoicePicker({
  options,
  value,
  onChange,
  disabled = false,
  lang,
  label,
  placeholder,
  disabledPlaceholder,
  className,
}: InvoicePickerProps) {
  const isArabic = lang === "ar";
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => options.find((inv) => inv.id === value), [options, value]);

  const fallbackLabel = disabled
    ? (disabledPlaceholder ?? (isArabic ? "اختر الطرف أولاً" : "Select party first"))
    : (placeholder ?? (isArabic ? "اختر الفاتورة الأصلية..." : "Select original invoice..."));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((inv) => {
      const num = (inv.invoice_number || "").toLowerCase();
      const tot = String(inv.total || "");
      const formattedTot = money(Number(inv.total || 0)).toLowerCase();
      const date = formatFormalDate(inv.created_at, { isRtl: isArabic }).toLowerCase();
      return num.includes(q) || tot.includes(q) || formattedTot.includes(q) || date.includes(q);
    });
  }, [options, search, isArabic]);

  const handleSelect = (invoiceId: string) => {
    onChange(invoiceId);
    setOpen(false);
    setSearch("");
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange("");
    setSearch("");
  };

  return (
    <Popover open={open} onOpenChange={disabled ? undefined : setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label ?? (isArabic ? "الفاتورة الأصلية" : "Original invoice")}
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "group h-10 w-full min-w-0 justify-between items-center gap-2 rounded-2xl border border-border/80 bg-surface px-3 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035] disabled:opacity-60",
            className,
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-lg text-xs font-bold transition-colors",
                selected ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
              )}
            >
              <FileText className="size-4" />
            </span>
            {selected ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-mono text-xs font-bold text-foreground">
                  {selected.invoice_number}
                </span>
                <span className="hidden items-center gap-1 text-[11px] text-muted-foreground sm:inline-flex">
                  <Calendar className="size-3 text-muted-foreground/70" />
                  {formatFormalDate(selected.created_at, { isRtl: isArabic })}
                </span>
              </div>
            ) : (
              <span className="truncate text-xs font-semibold text-muted-foreground">
                {fallbackLabel}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {selected && (
              <>
                <span className="rounded-lg border border-primary/20 bg-primary/5 px-2 py-0.5 font-mono text-[11px] font-extrabold text-foreground">
                  {money(Number(selected.total))}
                </span>
                <button
                  type="button"
                  onClick={handleClear}
                  className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={isArabic ? "إلغاء اختيار الفاتورة" : "Clear selected invoice"}
                >
                  <X className="size-3" />
                </button>
              </>
            )}
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDown
                className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
              />
            </span>
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align={isArabic ? "end" : "start"}
        sideOffset={6}
        className="max-h-[min(26rem,70dvh)] w-[min(380px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border-border/80 bg-popover p-0 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.10] via-primary/[0.04] to-transparent px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <FileText className="size-4" />
            </span>
            <div className="min-w-0">
              <span className="block truncate text-xs font-bold text-foreground">
                {isArabic ? "اختيار الفاتورة الأصلية" : "Select Original Invoice"}
              </span>
              <span className="block text-[10px] text-muted-foreground">
                {isArabic
                  ? "ابحث برقم الفاتورة أو القيمة أو التاريخ"
                  : "Search by number, amount or date"}
              </span>
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
            {options.length}
          </span>
        </div>

        <Command shouldFilter={false} className="border-0 bg-transparent">
          <div className="relative border-b border-border/70 p-2">
            <Search className="pointer-events-none absolute start-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <CommandInput
              ref={searchInputRef}
              value={search}
              onValueChange={setSearch}
              placeholder={
                isArabic
                  ? "ابحث برقم الفاتورة أو المبلغ أو التاريخ..."
                  : "Search by number, amount or date..."
              }
              className="h-9 w-full rounded-xl border border-border/70 bg-surface pe-3 ps-8 text-xs font-medium focus:border-primary"
            />
          </div>

          <CommandList className="max-h-60 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                {options.length === 0
                  ? isArabic
                    ? "لا توجد فواتير سابقة مؤهلة للإرجاع لهذا الطرف"
                    : "No eligible previous invoices for this party"
                  : isArabic
                    ? "لا توجد فواتير مطابقة للبحث"
                    : "No matching invoices found"}
              </CommandEmpty>
            ) : (
              filtered.map((inv) => {
                const isSelected = inv.id === value;
                return (
                  <CommandItem
                    key={inv.id}
                    value={inv.id}
                    onSelect={() => handleSelect(inv.id)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition",
                      isSelected
                        ? "bg-primary/10 font-bold text-primary"
                        : "hover:bg-muted/60 text-foreground",
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="font-mono text-xs font-bold text-foreground">
                        {inv.invoice_number}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                        <Calendar className="size-2.5" />
                        {formatFormalDate(inv.created_at, { isRtl: isArabic })}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs font-extrabold text-foreground">
                        {money(Number(inv.total))}
                      </span>
                      {isSelected ? (
                        <Check className="size-4 shrink-0 text-primary" />
                      ) : (
                        <span className="size-4" />
                      )}
                    </div>
                  </CommandItem>
                );
              })
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
