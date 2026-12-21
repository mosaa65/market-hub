/**
 * Expense filter sheet.
 *
 * Uses the unified ExpenseCategoryPicker, collapsible status dropdown/chips,
 * settlement chips, and PosDatePicker so every control inside the sheet matches
 * the rest of the Market Hub ERP design language.
 */

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { VortexFilterSheet, VortexFilterSection } from "@/components/vortex-ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RecordsDateRangeFilter } from "@/components/ui/records-date-range-filter";
import { dateFilterPinScope } from "@/components/ui/records-date-range";

/** مفتاح تثبيت فترة المصروفات (يُطبَّق عند فتح السجل). */
export const EXPENSE_DATE_PIN_KEY = "date";
import { ExpenseCategoryPicker } from "@/components/expenses/expense-category-picker";
import {
  EMPTY_EXPENSE_FILTERS,
  EXPENSE_STATUS_ORDER,
  EXPENSE_STATUS_META,
  activeExpenseFilterCount,
  addDays,
  startOfMonth,
  today,
  type ExpenseListFilters,
} from "@/lib/expenses/query-keys";
import type { ExpenseLookups, ExpensePaymentState, ExpenseStatus } from "@/lib/expenses/types";
import { CalendarRange, Check, ChevronDown, CircleDollarSign, Layers, Tag } from "lucide-react";

const APPROVAL_STATUSES: ExpenseStatus[] = ["SUBMITTED", "APPROVED", "REJECTED", "DRAFT"];

const CONTROL_TRIGGER_CLASS =
  "h-10 w-full rounded-xl border border-border/70 bg-surface/65 px-3.5 text-xs font-medium text-foreground shadow-2xs transition hover:border-primary/40 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/25";

export function ExpenseFilterSheet({
  open,
  onOpenChange,
  filters,
  onApply,
  lookups,
  mode = "archive",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: ExpenseListFilters;
  onApply: (next: ExpenseListFilters) => void;
  lookups: ExpenseLookups | undefined;
  mode?: "approvals" | "archive";
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const [draft, setDraft] = useState<ExpenseListFilters>(filters);
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(filters);
      setStatusPopoverOpen(false);
    }
  }, [open, filters]);

  const set = <K extends keyof ExpenseListFilters>(key: K, value: ExpenseListFilters[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const defaultStatuses = useMemo<ExpenseStatus[] | undefined>(
    () => (mode === "approvals" ? ["SUBMITTED"] : undefined),
    [mode],
  );

  const statusOptions = useMemo(
    () =>
      (mode === "approvals" ? APPROVAL_STATUSES : EXPENSE_STATUS_ORDER).map((status) => ({
        value: status,
        label: t(EXPENSE_STATUS_META[status].labelKey),
      })),
    [mode, t],
  );

  const currentStatusValue = draft.status.length === 1 ? draft.status[0] : "";
  const currentStatusLabel =
    statusOptions.find((opt) => opt.value === currentStatusValue)?.label ??
    (draft.status.length > 1
      ? ar
        ? `${draft.status.length} حالات محددة`
        : `${draft.status.length} selected`
      : ar
        ? "كل الحالات"
        : "All Statuses");

  const activeCount = activeExpenseFilterCount(draft, { defaultStatuses });

  return (
    <VortexFilterSheet
      open={open}
      onOpenChange={onOpenChange}
      activeCount={activeCount}
      title={
        mode === "approvals"
          ? ar
            ? "تصفية طلبات الاعتماد"
            : "Filter approvals"
          : ar
            ? "تصفية المصروفات"
            : "Filter expenses"
      }
      subtitle={ar ? "خيارات تصفية موحدة ودقيقة" : "Unified structured filters"}
      applyLabel={ar ? "تطبيق الفلترة" : "Apply"}
      resetLabel={ar ? "إعادة ضبط" : "Reset"}
      onApply={() => onApply(draft)}
      onReset={() => {
        const next: ExpenseListFilters = {
          ...EMPTY_EXPENSE_FILTERS,
          search: filters.search,
          status: mode === "approvals" ? ["SUBMITTED"] : [],
        };
        setDraft(next);
        onApply(next);
      }}
    >
      {/* 1. تصنيف المصروف — القائمة المخصصة الأنيقة */}
      <VortexFilterSection
        title={ar ? "تصنيف المصروف" : "Expense Category"}
        icon={<Tag className="size-3.5" />}
        description={ar ? "ابحث بالاسم أو رمز الحساب" : "Search by name or code"}
      >
        <ExpenseCategoryPicker
          categories={lookups?.categories ?? []}
          value={draft.categoryId ?? ""}
          onChange={(value) => set("categoryId", value || null)}
          lang={lang}
          label={ar ? "تصنيف المصروف" : "Expense Category"}
          emptyLabel={ar ? "كل التصنيفات" : "All Categories"}
          className="h-10 rounded-xl"
        />
      </VortexFilterSection>

      {/* 2. حالة المستند — شرائح في الاعتمادات وقائمة منسدلة أنيقة في السجل */}
      <VortexFilterSection
        title={ar ? "حالة المستند" : "Expense Status"}
        icon={<Layers className="size-3.5" />}
        description={ar ? "مرحلة المصروف في دورة العمل" : "Workflow stage"}
      >
        {mode === "approvals" ? (
          <div className="flex flex-wrap gap-1.5" role="radiogroup">
            {statusOptions.map((option) => {
              const selected = draft.status.length === 1 && draft.status[0] === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => set("status", [option.value])}
                  className={cn(
                    "inline-flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors",
                    selected
                      ? "border-primary/45 bg-primary/12 text-primary"
                      : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground",
                  )}
                >
                  {selected ? <Check className="size-3" aria-hidden /> : null}
                  {option.label}
                </button>
              );
            })}
          </div>
        ) : (
          <Popover open={statusPopoverOpen} onOpenChange={setStatusPopoverOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={statusPopoverOpen}
                className={cn(
                  CONTROL_TRIGGER_CLASS,
                  "flex cursor-pointer items-center justify-between gap-2 text-start",
                )}
              >
                <span className={cn("truncate", !draft.status.length && "text-muted-foreground")}>
                  {currentStatusLabel}
                </span>
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                    statusPopoverOpen && "rotate-180",
                  )}
                  aria-hidden
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align={ar ? "end" : "start"}
              sideOffset={6}
              className="w-[var(--radix-popover-trigger-width)] min-w-52 rounded-2xl border border-border/60 bg-popover/95 p-1.5 shadow-xl backdrop-blur-2xl"
            >
              <div
                data-vaul-no-drag
                role="listbox"
                className="flex max-h-72 flex-col gap-0.5 overflow-y-auto overscroll-y-contain custom-scrollbar"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={draft.status.length === 0}
                  onClick={() => {
                    set("status", []);
                    setStatusPopoverOpen(false);
                  }}
                  className={cn(
                    "flex items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2 text-start text-xs transition-colors",
                    draft.status.length === 0
                      ? "border-primary/25 bg-primary/10 font-semibold text-primary"
                      : "text-foreground hover:bg-surface-2/60",
                  )}
                >
                  <span>{ar ? "كل الحالات" : "All Statuses"}</span>
                  {draft.status.length === 0 ? <Check className="size-3.5 shrink-0" /> : null}
                </button>
                {statusOptions.map((option) => {
                  const isSelected = currentStatusValue === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        set("status", [option.value]);
                        setStatusPopoverOpen(false);
                      }}
                      className={cn(
                        "flex items-center justify-between gap-3 rounded-xl border border-transparent px-3 py-2 text-start text-xs transition-colors",
                        isSelected
                          ? "border-primary/25 bg-primary/10 font-semibold text-primary"
                          : "text-foreground hover:bg-surface-2/60",
                      )}
                    >
                      <span className="truncate">{option.label}</span>
                      {isSelected ? <Check className="size-3.5 shrink-0" /> : null}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </VortexFilterSection>

      {/* 3. حالة السداد — شرائح سريعة موحدة (في السجل فقط) */}
      {mode === "archive" ? (
        <VortexFilterSection
          title={ar ? "حالة السداد والذمم" : "Settlement Status"}
          icon={<CircleDollarSign className="size-3.5" />}
          description={ar ? "موقف الصرف والمدفوعات" : "Payment status"}
        >
          <div className="flex flex-wrap gap-1.5" role="radiogroup">
            {(
              [
                { value: "", label: ar ? "الكل" : "All" },
                { value: "unpaid", label: ar ? "غير مسدد" : "Unpaid" },
                { value: "partial", label: ar ? "مسدد جزئياً" : "Partial" },
                { value: "paid", label: ar ? "مسدد بالكامل" : "Paid" },
              ] as { value: "" | ExpensePaymentState; label: string }[]
            ).map((option) => {
              const selected = (draft.paymentState ?? "") === option.value;
              return (
                <button
                  key={option.value || "all"}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => set("paymentState", option.value || null)}
                  className={cn(
                    "inline-flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors",
                    selected
                      ? "border-primary/45 bg-primary/12 text-primary"
                      : "border-border/70 bg-surface/60 text-muted-foreground hover:bg-surface hover:text-foreground",
                  )}
                >
                  {selected ? <Check className="size-3" aria-hidden /> : null}
                  {option.label}
                </button>
              );
            })}
          </div>
        </VortexFilterSection>
      ) : null}

      {/* 4. الفترة — مكوّن التاريخ الموحّد لفلترة السجلات */}
      <VortexFilterSection
        title={ar ? "فترة المصروف" : "Date Period"}
        icon={<CalendarRange className="size-3.5" />}
        className="sm:col-span-2"
      >
        <RecordsDateRangeFilter
          value={{ from: draft.dateFrom ?? undefined, to: draft.dateTo ?? undefined }}
          onChange={(next) =>
            setDraft((prev) => ({
              ...prev,
              dateFrom: next?.from ?? null,
              dateTo: next?.to ?? null,
            }))
          }
          lang={lang}
          pinScope={dateFilterPinScope(EXPENSE_DATE_PIN_KEY)}
        />
      </VortexFilterSection>
    </VortexFilterSheet>
  );
}
