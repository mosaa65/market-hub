import { useMemo, useState } from "react";
import { Check, ChevronDown, FileText, Search } from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/format";
import { normalizeForSearch } from "@/design/fuzzy";
import { cn } from "@/lib/utils";

export interface InvoicePickerOption {
  id: string;
  invoiceNumber: string;
  total: number;
  paid: number;
  date?: string | null;
}

interface InvoicePickerProps {
  options: InvoicePickerOption[];
  value: string;
  onChange: (value: string) => void;
  lang: string;
  label: string;
  emptyLabel: string;
  className?: string;
}

function filterInvoice(value: string, search: string): number {
  const query = normalizeForSearch(search);
  if (!query) return 1;
  return normalizeForSearch(value).includes(query) ? 1 : 0;
}

export function InvoicePicker({
  options,
  value,
  onChange,
  lang,
  label,
  emptyLabel,
  className,
}: InvoicePickerProps) {
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => options.find((option) => option.id === value), [options, value]);
  const isAr = lang === "ar";

  const select = (next: string) => {
    onChange(next);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          className={cn(
            "group h-10 w-full justify-between rounded-xl border-border/80 bg-card px-2.5 text-start",
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <FileText className="size-3.5" />
            </span>
            <span className="truncate text-xs font-semibold">
              {selected ? `#${selected.invoiceNumber}` : emptyLabel}
            </span>
            {selected && (
              <span className="shrink-0 rounded-md bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300">
                {money(Math.max(0, Number(selected.total) - Number(selected.paid)))}
              </span>
            )}
          </span>
          <ChevronDown
            className={cn(
              "size-4 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={isAr ? "end" : "start"}
        sideOffset={5}
        className="w-[min(380px,calc(100vw-1rem))] overflow-hidden rounded-2xl border-border/70 p-0 shadow-2xl"
      >
        <div className="border-b border-border/70 bg-gradient-to-b from-primary/[0.12] to-transparent px-3.5 py-3">
          <div className="flex items-center gap-2 text-sm font-bold">
            <Search className="size-4 text-primary" />
            {label}
            <span className="ms-auto rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[10px] text-muted-foreground">
              {options.length}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {isAr
              ? "ابحث برقم الفاتورة أو اختر من القائمة"
              : "Search by invoice number or choose from the list"}
          </p>
        </div>
        <Command dir={isAr ? "rtl" : "ltr"} filter={filterInvoice}>
          <CommandInput
            placeholder={isAr ? "بحث برقم الفاتورة…" : "Search invoice number…"}
            className="h-11 text-xs"
          />
          <CommandList className="max-h-[min(22rem,48dvh)] p-1.5">
            <CommandItem
              value={`__general__ ${emptyLabel}`}
              onSelect={() => select("")}
              className={cn("mb-1 min-h-11 rounded-xl px-2.5", !value && "bg-primary/10")}
            >
              <span className="min-w-0 flex-1 text-xs font-semibold">{emptyLabel}</span>
              {!value && <Check className="size-4 text-primary" />}
            </CommandItem>
            <CommandEmpty className="py-8 text-xs text-muted-foreground">
              {isAr ? "لا توجد فواتير مطابقة" : "No matching invoices"}
            </CommandEmpty>
            {options.map((option) => {
              const remaining = Math.max(0, Number(option.total) - Number(option.paid));
              const active = option.id === value;
              return (
                <CommandItem
                  key={option.id}
                  value={`#${option.invoiceNumber} ${option.date ?? ""} ${remaining}`}
                  onSelect={() => select(option.id)}
                  className={cn(
                    "min-h-12 rounded-xl px-2.5",
                    active && "bg-primary/10 text-primary",
                  )}
                >
                  <FileText className="size-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold">
                      #{option.invoiceNumber}
                    </span>
                    <span className="block text-[10px] text-muted-foreground">
                      {isAr ? "الإجمالي" : "Total"}: {money(option.total)} ·{" "}
                      {isAr ? "المدفوع" : "Paid"}: {money(option.paid)}
                    </span>
                  </span>
                  <span className="shrink-0 rounded-md bg-amber-500/10 px-1.5 py-1 font-mono text-[10px] font-bold text-amber-700 dark:text-amber-300">
                    {isAr ? "متبقي" : "Due"} {money(remaining)}
                  </span>
                  {active && <Check className="size-4 shrink-0" />}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
