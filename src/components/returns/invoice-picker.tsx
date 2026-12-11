/**
 * منتقي الفاتورة الأصلية لشاشة المرتجع — «الفاتورة أولاً».
 *
 * يعرض كل الفواتير المؤهلة (أو فواتير الطرف المختار فقط إن وُجد)، ويُظهر في كل
 * خيار: الرقم، التاريخ، اسم العميل/المورد، الإجمالي، وشارة حالة السداد.
 * البحث يُمرَّر للأب (debounce 250ms) ليُنفَّذ في الخادم.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Check, ChevronDown, FileText, Loader2, Search, User, X } from "lucide-react";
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
import { formatFormalDate, toSystemDigits } from "@/lib/format-preferences";
import type { ReturnInvoicePaymentState, ReturnSourceInvoice } from "@/lib/returns/create-return";

export function PaymentStateBadge({
  state,
  isArabic,
  className,
}: {
  state: ReturnInvoicePaymentState;
  isArabic: boolean;
  className?: string;
}) {
  const map: Record<ReturnInvoicePaymentState, { ar: string; en: string; cls: string }> = {
    unpaid: {
      ar: "آجل",
      en: "Credit",
      cls: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    },
    partial: {
      ar: "مسدد جزئياً",
      en: "Partly paid",
      cls: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    },
    paid: {
      ar: "مسدد",
      en: "Paid",
      cls: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    },
  };
  const entry = map[state];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[9px] font-bold",
        entry.cls,
        className,
      )}
    >
      {isArabic ? entry.ar : entry.en}
    </span>
  );
}

interface InvoicePickerProps {
  options: ReturnSourceInvoice[];
  /** الفاتورة المختارة — تُمرَّر منفصلة لأنها قد لا تكون ضمن نتيجة البحث الحالية. */
  selected?: ReturnSourceInvoice | null;
  value: string;
  onChange: (invoice: ReturnSourceInvoice | null) => void;
  search: string;
  onSearchChange: (value: string) => void;
  loading?: boolean;
  disabled?: boolean;
  lang: string;
  partyLabel: string;
  label?: string;
  placeholder?: string;
  className?: string;
  /** حقل يحمل خصائص التنقل بلوحة المفاتيح. */
  dataFormNav?: boolean;
}

export function InvoicePicker({
  options,
  selected: selectedProp,
  value,
  onChange,
  search,
  onSearchChange,
  loading = false,
  disabled = false,
  lang,
  partyLabel,
  label,
  placeholder,
  className,
  dataFormNav,
}: InvoicePickerProps) {
  const isArabic = lang === "ar";
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(search);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // debounce 250ms قبل طلب الخادم
  useEffect(() => {
    if (text === search) return;
    const id = window.setTimeout(() => onSearchChange(text), 250);
    return () => window.clearTimeout(id);
  }, [text, search, onSearchChange]);

  const selected = useMemo(
    () => selectedProp ?? options.find((inv) => inv.id === value) ?? null,
    [selectedProp, options, value],
  );

  const fallbackLabel =
    placeholder ?? (isArabic ? "ابحث عن الفاتورة الأصلية..." : "Find the original invoice...");

  const handleSelect = (invoice: ReturnSourceInvoice) => {
    onChange(invoice);
    setOpen(false);
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange(null);
  };

  return (
    <Popover open={open} onOpenChange={disabled ? undefined : setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          data-form-nav={dataFormNav ? true : undefined}
          data-return-invoice-picker
          aria-label={label ?? (isArabic ? "الفاتورة الأصلية" : "Original invoice")}
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            "group h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-border/80 bg-surface px-3 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035] disabled:opacity-60",
            className,
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-lg transition-colors",
                selected ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
              )}
            >
              <FileText className="size-4" />
            </span>
            {selected ? (
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate font-mono text-xs font-bold text-foreground">
                  {toSystemDigits(selected.invoice_number)}
                </span>
                {selected.party_name && (
                  <span className="hidden min-w-0 items-center gap-1 truncate text-[11px] text-muted-foreground sm:inline-flex">
                    <User className="size-3 shrink-0" />
                    <span className="truncate">{selected.party_name}</span>
                  </span>
                )}
              </div>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold text-muted-foreground">
                <Search className="size-3.5 shrink-0" />
                <span className="truncate">{fallbackLabel}</span>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {selected && (
              <>
                <PaymentStateBadge state={selected.payment_state} isArabic={isArabic} />
                <span className="hidden rounded-lg border border-primary/20 bg-primary/5 px-2 py-0.5 font-mono text-[11px] font-extrabold text-foreground sm:inline">
                  {toSystemDigits(money(Number(selected.total)))}
                </span>
                <span
                  role="button"
                  tabIndex={-1}
                  onClick={handleClear}
                  className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label={isArabic ? "إلغاء اختيار الفاتورة" : "Clear selected invoice"}
                >
                  <X className="size-3" />
                </span>
              </>
            )}
            <ChevronDown
              className={cn(
                "size-3.5 text-muted-foreground transition-transform duration-200",
                open && "rotate-180",
              )}
            />
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        align={isArabic ? "end" : "start"}
        sideOffset={6}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          searchInputRef.current?.focus();
        }}
        className="max-h-[min(30rem,75dvh)] w-[min(460px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border-border/80 bg-popover p-0 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-border/70 bg-gradient-to-b from-primary/[0.10] via-primary/[0.04] to-transparent px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <FileText className="size-4" />
            </span>
            <div className="min-w-0">
              <span className="block truncate text-xs font-bold text-foreground">
                {isArabic ? "اختيار الفاتورة الأصلية" : "Select original invoice"}
              </span>
              <span className="block text-[10px] text-muted-foreground">
                {isArabic
                  ? `ابحث برقم الفاتورة أو اسم/هاتف ${partyLabel}`
                  : `Search by number or ${partyLabel.toLowerCase()} name/phone`}
              </span>
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[10px] font-bold text-muted-foreground">
            {loading ? <Loader2 className="size-3 animate-spin" /> : toSystemDigits(options.length)}
          </span>
        </div>

        <Command shouldFilter={false} className="border-0 bg-transparent">
          <div className="relative border-b border-border/70 p-2">
            <Search className="pointer-events-none absolute start-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <CommandInput
              ref={searchInputRef}
              value={text}
              onValueChange={setText}
              placeholder={
                isArabic
                  ? `رقم الفاتورة أو اسم ${partyLabel}...`
                  : `Invoice number or ${partyLabel.toLowerCase()}...`
              }
              className="h-9 w-full rounded-xl border border-border/70 bg-surface pe-3 ps-8 text-xs font-medium focus:border-primary"
            />
          </div>

          <CommandList className="max-h-72 overflow-y-auto p-1.5">
            {options.length === 0 ? (
              <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                {loading
                  ? isArabic
                    ? "جارٍ البحث..."
                    : "Searching..."
                  : isArabic
                    ? "لا توجد فواتير مؤهلة للإرجاع"
                    : "No eligible invoices"}
              </CommandEmpty>
            ) : (
              options.map((inv) => {
                const isSelected = inv.id === value;
                return (
                  <CommandItem
                    key={inv.id}
                    value={inv.id}
                    onSelect={() => handleSelect(inv)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition",
                      isSelected
                        ? "bg-primary/10 font-bold text-primary"
                        : "text-foreground hover:bg-muted/60",
                    )}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-foreground">
                          {toSystemDigits(inv.invoice_number)}
                        </span>
                        <PaymentStateBadge state={inv.payment_state} isArabic={isArabic} />
                      </div>
                      <div className="flex min-w-0 items-center gap-2 text-[10px] text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-1 truncate">
                          <User className="size-2.5 shrink-0" />
                          <span className="truncate">{inv.party_name ?? "—"}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <Calendar className="size-2.5" />
                          {formatFormalDate(inv.created_at, { isRtl: isArabic })}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono text-xs font-extrabold text-foreground">
                        {toSystemDigits(money(Number(inv.total)))}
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
