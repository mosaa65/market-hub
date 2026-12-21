/**
 * منتقي الفاتورة الأصلية لشاشة المرتجع — «الفاتورة أولاً».
 *
 * مطابق لمكوّن البحث عن صنف في شاشة إنشاء الفاتورة (`InvoiceProductFinder`):
 * حقل بحث دائم في المقدمة، وأسفله قائمة نتائج تتحرك بينها الأسهم ↑/↓ وتُختار
 * بـ Enter، والاختصار «/» أو F2 يركّز الحقل من أي مكان في الشاشة.
 *
 * يعرض كل الفواتير المؤهلة (أو فواتير الطرف المختار فقط إن وُجد)، ويُظهر في كل
 * نتيجة: الرقم، شارة حالة السداد، اسم العميل/المورد، التاريخ، والإجمالي.
 * البحث يُمرَّر للأب (debounce 250ms) ليُنفَّذ في الخادم.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CornerDownLeft,
  FileText,
  Loader2,
  Search,
  User,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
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
  /** Tab من البحث: ينتقل إلى أول كمية في الأسطر بدل الخروج من الشاشة. */
  onTabForward?: () => void;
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
  onTabForward,
}: InvoicePickerProps) {
  const isArabic = lang === "ar";
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [text, setText] = useState(search);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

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

  // إبقاء التحديد داخل النطاق بعد كل تغيير في النتائج
  useEffect(() => {
    setActiveIndex((current) =>
      current >= options.length ? Math.max(0, options.length - 1) : current,
    );
  }, [options.length]);

  // عند الفتح يبدأ المؤشر على الفاتورة المختارة إن كانت ضمن النتائج
  useEffect(() => {
    if (!open) return;
    const index = options.findIndex((inv) => inv.id === value);
    setActiveIndex(index >= 0 ? index : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // إبقاء العنصر المحدد ظاهرًا داخل القائمة عند التنقل بالأسهم
  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open, options.length]);

  const optionId = (index: number) => `return-invoice-option-${index}`;

  const pick = (invoice: ReturnSourceInvoice) => {
    onChange(invoice);
    setText("");
    setOpen(false);
    setActiveIndex(0);
    inputRef.current?.blur();
  };

  const clear = () => {
    onChange(null);
    setText("");
    inputRef.current?.focus();
    setOpen(true);
  };

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    // المفاتيح التي يملكها هذا المكوّن وحده — تُوقف عن طبقة التنقل العامة.
    if (["Enter", "ArrowDown", "ArrowUp", "Escape"].includes(event.key)) {
      event.stopPropagation();
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) setOpen(true);
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, options.length - 1)));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (open) setOpen(false);
      else setText("");
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const target = options[activeIndex] ?? options[0];
      if (target) pick(target);
      return;
    }
    // Tab: لا يخرج من النموذج — يكمل إلى أسطر المرتجع.
    if (event.key === "Tab" && !event.shiftKey && onTabForward) {
      event.preventDefault();
      setOpen(false);
      onTabForward();
    }
  }

  const fallbackPlaceholder =
    placeholder ??
    (isArabic
      ? `ابحث برقم الفاتورة أو اسم ${partyLabel}… ( / )`
      : `Search invoice number or ${partyLabel.toLowerCase()}… ( / )`);

  return (
    <div className={cn("relative", className)}>
      <div
        className={cn(
          "flex h-11 items-center gap-2.5 rounded-xl border bg-surface px-3.5 transition",
          open
            ? "border-primary/60 ring-4 ring-primary/10"
            : "border-border/80 hover:border-border",
          disabled && "opacity-60",
        )}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          value={text}
          disabled={disabled}
          dir={isArabic ? "rtl" : "ltr"}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => {
            // تأخير بسيط حتى يصل حدث نقرة العنصر قبل إغلاق القائمة
            window.setTimeout(() => setOpen(false), 120);
          }}
          onKeyDown={onKeyDown}
          data-form-nav-skip
          data-return-invoice-picker
          data-document-finder=""
          role="combobox"
          aria-expanded={open}
          aria-controls="return-invoice-results"
          aria-autocomplete="list"
          aria-activedescendant={open && options[activeIndex] ? optionId(activeIndex) : undefined}
          aria-label={label ?? (isArabic ? "الفاتورة الأصلية" : "Original invoice")}
          placeholder={
            selected && !open
              ? isArabic
                ? "ابحث لتغيير الفاتورة… ( / )"
                : "Search to change invoice… ( / )"
              : fallbackPlaceholder
          }
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
        />

        {selected && !text ? (
          <span className="flex min-w-0 shrink items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 py-0.5 pe-1 ps-2 text-primary">
            <FileText className="size-3.5 shrink-0" />
            <span className="truncate font-mono text-xs font-bold">
              {toSystemDigits(selected.invoice_number)}
            </span>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={clear}
              className="grid size-5 shrink-0 place-items-center rounded-full text-primary/80 hover:bg-primary/15 hover:text-primary"
              aria-label={isArabic ? "إلغاء اختيار الفاتورة" : "Clear selected invoice"}
            >
              <X className="size-3" />
            </button>
          </span>
        ) : text ? (
          <span className="hidden shrink-0 rounded-md border border-border/60 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline">
            {loading ? <Loader2 className="size-3 animate-spin" /> : toSystemDigits(options.length)}
          </span>
        ) : null}

        <kbd className="hidden shrink-0 items-center gap-0.5 rounded-md border border-border/70 bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
          <CornerDownLeft className="size-2.5" />
          {isArabic ? "اختيار" : "select"}
        </kbd>
      </div>

      {open && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-border/80 bg-popover/98 shadow-2xl backdrop-blur-xl"
        >
          {options.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
              {loading ? (
                <Loader2 className="size-5 animate-spin text-primary" />
              ) : (
                <FileText className="size-5 text-muted-foreground/50" />
              )}
              <p className="text-xs font-semibold text-foreground">
                {loading
                  ? isArabic
                    ? "جارٍ البحث…"
                    : "Searching…"
                  : isArabic
                    ? "لا توجد فاتورة مطابقة"
                    : "No matching invoice"}
              </p>
              {!loading && (
                <p className="text-[11px] text-muted-foreground">
                  {isArabic
                    ? `جرّب رقمًا آخر أو اسم ${partyLabel}.`
                    : `Try another number or ${partyLabel.toLowerCase()} name.`}
                </p>
              )}
            </div>
          ) : (
            <ul
              ref={listRef}
              id="return-invoice-results"
              role="listbox"
              aria-label={isArabic ? "نتائج البحث" : "Search results"}
              onWheel={(e) => e.stopPropagation()}
              className={cn(
                "max-h-[min(22rem,50dvh)] overflow-y-auto overscroll-contain p-1.5 custom-scrollbar transition-opacity",
                loading && "opacity-70",
              )}
            >
              {options.map((inv, index) => {
                const active = index === activeIndex;
                const isSelected = inv.id === value;
                return (
                  <li
                    key={inv.id}
                    id={optionId(index)}
                    data-option-index={index}
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(inv)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
                      active ? "bg-primary/10" : "hover:bg-surface-2/70",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-lg border",
                        active || isSelected
                          ? "border-primary/40 bg-primary/20 text-primary"
                          : "border-border/60 bg-surface-2 text-muted-foreground",
                      )}
                    >
                      <FileText className="size-4" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-mono text-sm font-semibold text-foreground">
                          {toSystemDigits(inv.invoice_number)}
                        </span>
                        <PaymentStateBadge state={inv.payment_state} isArabic={isArabic} />
                        {isSelected && (
                          <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
                            {isArabic ? "المختارة" : "Selected"}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-3 text-[11px] text-muted-foreground">
                        <span className="flex min-w-0 items-center gap-1 truncate">
                          <User className="size-3 shrink-0" />
                          <strong className="truncate font-medium text-foreground/80">
                            {inv.party_name ?? "—"}
                          </strong>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <Calendar className="size-3" />
                          {formatFormalDate(inv.created_at, { isRtl: isArabic })}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 text-end">
                      <div className="font-mono text-xs font-bold text-foreground">
                        {toSystemDigits(money(Number(inv.total)))}
                      </div>
                    </div>

                    {active && (
                      <CornerDownLeft className="size-3.5 shrink-0 text-primary" aria-hidden />
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/30 px-3 py-1.5 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <ArrowUp className="size-2.5" />
              <ArrowDown className="size-2.5" />
              {isArabic ? "تنقّل" : "move"}
            </span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="size-2.5" />
              {isArabic ? "اختيار الفاتورة" : "select invoice"}
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-border/70 bg-surface px-1">Esc</kbd>
              {isArabic ? "إغلاق" : "close"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
