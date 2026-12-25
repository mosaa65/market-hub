import { normalizeForSearch } from "@/design/fuzzy";
/**
 * PaymentMethodPicker — المكوّن الموحّد لاختيار طريقة الدفع في النماذج والجداول.
 *
 * يستخدم الآن نفس أسلوب Popover + Command المتناسق مع قائمة العملاء ودليل الحسابات،
 * مع أفاتار دائري ملون بتدرجات راقية، وبحث سريع، وتصنيف أنيق.
 */

import { useMemo, useState, useRef } from "react";
import { Check, ChevronDown, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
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
import { moveFieldFocus } from "@/lib/keyboard/form-navigation";
import {
  getPaymentMethodDefinition,
  isSplitPaymentValue,
  ledgerKindLabel,
  paymentMethodLabel,
  toCatalogId,
  type PaymentContext,
} from "@/lib/payments/payment-methods";
import {
  usePaymentMethodOverrides,
  usePaymentMethods,
  usePaymentMethodsForContext,
  type ResolvedPaymentMethod,
} from "@/hooks/use-payment-methods";
import { PaymentMethodIcon } from "./payment-method-icon";
import { PaymentMethodAvatar } from "./payment-method-select";

export type PaymentMethodPickerMethod = Omit<ResolvedPaymentMethod, "legacyValue"> & {
  /** Split-only allocations may extend the stored legacy enum. */
  legacyValue: string;
};

function resolveEnsureId(
  id: string | null | undefined,
  methods: PaymentMethodPickerMethod[],
): PaymentMethodPickerMethod | undefined {
  if (!id) return undefined;
  const byId = methods.find((method) => method.id === id);
  if (byId) return byId;
  const catalogId = toCatalogId(id);
  return catalogId ? methods.find((method) => method.id === catalogId) : undefined;
}

export interface PaymentMethodPickerProps {
  context: PaymentContext;
  value: string | null;
  onChange: (methodId: string) => void;
  includeCredit?: boolean;
  disabled?: boolean;
  ensureIds?: (string | null | undefined)[];
  allowedLegacyValues?: readonly string[];
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  "data-form-nav"?: boolean;
  /** Optional already-resolved list for embedded editors. The picker keeps the
   * same search, avatar and keyboard interaction without re-filtering context. */
  methods?: PaymentMethodPickerMethod[];
  isLoading?: boolean;
}

function paymentCommandFilter(value: string, search: string): number {
  if (!search) return 1;
  const normVal = normalizeForSearch(value);
  const normSearch = normalizeForSearch(search);
  if (!normSearch) return 1;
  if (normVal.includes(normSearch)) return 1;

  const searchTokens = normSearch.split(" ").filter(Boolean);
  const valTokens = normVal.split(" ").filter(Boolean);
  const allMatch = searchTokens.every((st) =>
    valTokens.some((vt) => vt.includes(st) || vt.startsWith(st)),
  );
  if (allMatch) return 0.85;
  return 0;
}

export function PaymentMethodPicker({
  context,
  value,
  onChange,
  includeCredit = true,
  disabled = false,
  ensureIds,
  allowedLegacyValues,
  className,
  ariaLabel,
  placeholder,
  "data-form-nav": formNav = true,
  methods: providedMethods,
  isLoading: providedIsLoading,
}: PaymentMethodPickerProps) {
  const { t, lang } = useI18n();
  const isRtl = lang === "ar";
  const [open, setOpenState] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const compact = useIsCompactViewport();
  const allowedSorts = useMemo<PickerSortId[]>(() => ["usage", "recent", "name"], []);
  const [sort, setSort] = usePickerSort("payment-method", "usage", allowedSorts);
  const { usage, record: recordUsage, refresh: refreshUsage } = usePickerUsage("payment-method");
  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (next) refreshUsage();
  };
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const loaded = usePaymentMethodsForContext(context, {
    includeCredit,
  });
  const methods = providedMethods ?? loaded.methods;
  const isLoading = providedIsLoading ?? loaded.isLoading;

  const options = useMemo(() => {
    if (!ensureIds || ensureIds.length === 0) return methods;

    const present = new Set(methods.map((method) => method.id));
    const extra = ensureIds
      .map((id) => resolveEnsureId(id, methods))
      .filter((method): method is PaymentMethodPickerMethod => Boolean(method))
      .filter(
        (method, index, all) =>
          !present.has(method.id) && all.findIndex((m) => m.id === method.id) === index,
      );

    return extra.length === 0 ? methods : [...methods, ...extra];
  }, [methods, ensureIds]);

  const selectableOptions = useMemo(() => {
    if (!allowedLegacyValues) return options;
    return options.filter(
      (method) => method.id === value || allowedLegacyValues.includes(method.legacyValue),
    );
  }, [options, allowedLegacyValues, value]);

  const showSort = selectableOptions.length >= PICKER_SORT_MIN_OPTIONS;

  const labelFor = (method: PaymentMethodPickerMethod): string => {
    const name = isRtl ? method.nameAr : (method.nameEn ?? method.nameAr);
    if (name && name.trim()) return name;
    return t(`pos.pm.${method.legacyValue}`);
  };

  const kindLabelFor = (method: PaymentMethodPickerMethod): string => {
    if (method.legacyValue === "customer_credit") {
      return isRtl ? "رصيد دائن" : "Customer credit";
    }
    return ledgerKindLabel(method.ledgerKind, isRtl ? "ar" : "en");
  };

  const selectedMethod = value
    ? (selectableOptions.find((method) => method.id === value) ??
      selectableOptions.find((method) => method.legacyValue === value))
    : undefined;

  const isSplit = value === "split";

  const selectedLabel = isSplit
    ? isRtl
      ? "دفع بأكثر من طريقة"
      : "Split payment"
    : selectedMethod
      ? labelFor(selectedMethod)
      : value
        ? paymentMethodLabel(value, isRtl ? "ar" : "en")
        : undefined;

  const sortedOptions = showSort
    ? sortPickerItems(selectableOptions, sort, usage, {
        id: (m) => m.id,
        name: (m) => labelFor(m),
      })
    : selectableOptions;

  const select = (id: string) => {
    recordUsage(id);
    onChange(id);
    setOpen(false);
    setSearchQuery("");
    if (triggerRef.current) {
      const trigger = triggerRef.current;
      setTimeout(() => {
        if (trigger.isConnected) {
          moveFieldFocus(trigger, "next");
        }
      }, 60);
    }
  };

  return (
    <div className="relative min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="outline"
            role="combobox"
            aria-label={ariaLabel ?? (isRtl ? "طريقة الدفع" : "Payment method")}
            aria-expanded={open}
            data-form-nav={formNav ? "" : undefined}
            disabled={disabled || isLoading}
            onKeyDown={(e) => {
              if (disabled || isLoading) return;
              if (e.key === "Enter") {
                e.preventDefault();
                if (selectedMethod) {
                  moveFieldFocus(e.currentTarget, "next");
                } else {
                  setOpen(true);
                }
                return;
              }
              if ([" ", "ArrowDown", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                setOpen(true);
              }
            }}
            className={cn(
              "group h-10 min-w-0 w-full justify-between items-center gap-2 rounded-2xl border border-border/70 bg-background/80 px-2.5 text-start shadow-xs transition hover:border-primary/40 hover:bg-primary/[0.035]",
              open && "border-primary/60 ring-2 ring-primary/15",
              (disabled || isLoading) && "cursor-not-allowed opacity-60",
              className,
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <PaymentMethodAvatar
                methodId={selectedMethod?.id}
                iconKey={selectedMethod?.iconKey}
                ledgerKind={selectedMethod?.ledgerKind}
                isSplit={isSplit}
                className="size-7"
              />
              <span className="truncate text-xs font-bold text-foreground leading-normal">
                {selectedLabel ?? placeholder ?? (isRtl ? "طريقة الدفع" : "Payment method")}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {selectedMethod && (
                <span className="rounded-md border border-primary/20 bg-primary/5 px-2 py-0.5 text-[10px] font-semibold text-primary/80">
                  {kindLabelFor(selectedMethod)}
                </span>
              )}
              <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-surface-2/70 text-muted-foreground/80 transition-colors group-hover:bg-muted group-hover:text-foreground">
                <ChevronDown
                  className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")}
                />
              </span>
            </div>
          </Button>
        </PopoverTrigger>

        <PickerSurface
          open={open}
          onOpenChange={setOpen}
          compact={compact}
          title={ariaLabel ?? (isRtl ? "طريقة الدفع" : "Payment method")}
          isArabic={isRtl}
          focusRef={searchInputRef}
          maxHeight="28rem"
          widthClassName="w-[min(360px,calc(100vw-1rem))]"
        >
          <PickerHeader
            icon={<Wallet />}
            title={ariaLabel ?? (isRtl ? "طريقة الدفع" : "Payment method")}
            subtitle={isRtl ? "اختر من القائمة أو ابحث" : "Select or search"}
            count={selectableOptions.length}
            compact={compact}
            isArabic={isRtl}
            onClose={() => setOpen(false)}
          />
          {showSort && (
            <PickerSortChips
              allowed={allowedSorts}
              value={sort}
              onChange={setSort}
              isArabic={isRtl}
              onAfterChange={() => {
                listRef.current?.scrollTo({ top: 0 });
                searchInputRef.current?.focus();
              }}
            />
          )}

          <Command
            dir={isRtl ? "rtl" : "ltr"}
            filter={paymentCommandFilter}
            className={PICKER_COMMAND_CLASS}
          >
            <CommandInput
              ref={searchInputRef}
              autoFocus
              value={searchQuery}
              onValueChange={setSearchQuery}
              placeholder={isRtl ? "ابحث عن طريقة دفع..." : "Search payment method..."}
              className="h-11 text-xs"
            />
            <CommandList ref={listRef} className={PICKER_LIST_CLASS}>
              <CommandEmpty className="py-8 text-center text-xs text-muted-foreground">
                {isRtl ? "لا توجد نتائج مطابقة" : "No matching results"}
              </CommandEmpty>

              <CommandGroup>
                {sortedOptions.map((method) => {
                  const active = value === method.id;
                  return (
                    <CommandItem
                      key={method.id}
                      value={`${method.nameAr} ${method.nameEn ?? ""} ${method.legacyValue}`}
                      onSelect={() => select(method.id)}
                      className={cn(
                        "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                        active
                          ? "border-primary/40 bg-primary/10"
                          : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                      )}
                    >
                      <PaymentMethodAvatar
                        methodId={method.id}
                        iconKey={method.iconKey}
                        ledgerKind={method.ledgerKind}
                        className="size-8"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-foreground">
                          {labelFor(method)}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {kindLabelFor(method)}
                        </span>
                      </div>
                      <Check
                        className={cn(
                          "size-4 shrink-0 text-primary",
                          active ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  );
                })}

                {allowedLegacyValues?.includes("split") && (
                  <>
                    <CommandSeparator className="my-1.5 bg-border/50" />
                    <CommandItem
                      value="split دفع بأكثر من طريقة تجزئة سداد"
                      onSelect={() => select("split")}
                      className={cn(
                        "flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-start transition",
                        isSplit
                          ? "border-primary/40 bg-primary/10"
                          : "border-transparent hover:border-primary/20 hover:bg-primary/[0.06] data-[selected=true]:bg-primary/[0.08]",
                      )}
                    >
                      <PaymentMethodAvatar isSplit className="size-8" />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-foreground">
                          {isRtl ? "دفع بأكثر من طريقة" : "Split payment"}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {isRtl ? "سداد متعدد" : "Multiple tenders"}
                        </span>
                      </div>
                      <Check
                        className={cn(
                          "size-4 shrink-0 text-primary",
                          isSplit ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </CommandItem>
                  </>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PickerSurface>
      </Popover>
    </div>
  );
}

/**
 * Read-only rendering of a method on a stored document.
 */
export function PaymentMethodChip({
  value,
  note,
  lang = "ar",
  className,
  methodId,
}: {
  value: string | null | undefined;
  note?: string | null;
  lang?: "ar" | "en";
  className?: string;
  methodId?: string | null;
}) {
  const { methods } = usePaymentMethods();
  const overrides = usePaymentMethodOverrides();

  const isSplit =
    value === "split" ||
    ((value === null || value === undefined) && isSplitPaymentValue(value, note));
  const method =
    methods.find((m) => methodId && m.id === methodId) ??
    methods.find((m) => m.id === value) ??
    methods.find((m) => m.legacyValue === value);

  const label = isSplit
    ? lang === "ar"
      ? "دفع بأكثر من طريقة"
      : "Split payment"
    : method
      ? // الاسم العربي أولاً في الواجهة العربية — بعض طرق المستأجر تُخزن
        // الاسم الإنجليزي فقط فتظهر إنجليزية في واجهة عربية دون هذا الاحتياط.
        lang === "ar"
        ? method.nameAr || method.nameEn
        : method.nameEn || method.nameAr
      : paymentMethodLabel(value, lang, overrides);

  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs", className)}>
      <PaymentMethodIcon
        iconKey={isSplit ? "split" : (method?.iconKey ?? "generic")}
        methodId={methodId ?? method?.id}
        ledgerKind={isSplit ? "OTHER" : method?.ledgerKind}
        className="h-3.5 w-3.5"
      />
      <span className="font-medium">{label}</span>
    </span>
  );
}
