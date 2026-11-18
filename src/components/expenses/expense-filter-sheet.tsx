/**
 * Expense filter sheet.
 *
 * Clean, structured filters using standard dropdown selects and date pickers,
 * avoiding chaotic multi-line button wraps.
 */

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { VortexFilterSheet, VortexFilterSection } from "@/components/vortex-ui";
import { FieldInput } from "@/components/ui/input";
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
import { CalendarRange, CircleDollarSign, Layers, Tag } from "lucide-react";

export function ExpenseFilterSheet({
  open,
  onOpenChange,
  filters,
  onApply,
  lookups,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: ExpenseListFilters;
  onApply: (next: ExpenseListFilters) => void;
  lookups: ExpenseLookups | undefined;
}) {
  const { t, lang } = useI18n();
  const ar = lang === "ar";
  const [draft, setDraft] = useState<ExpenseListFilters>(filters);

  useEffect(() => {
    if (open) setDraft(filters);
  }, [open, filters]);

  const set = <K extends keyof ExpenseListFilters>(key: K, value: ExpenseListFilters[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const applyPreset = (preset: "today" | "month" | "quarter" | "year" | "all") => {
    const end = today();
    if (preset === "all") return setDraft((prev) => ({ ...prev, dateFrom: null, dateTo: null }));
    setDraft((prev) => ({
      ...prev,
      dateTo: end,
      dateFrom:
        preset === "today"
          ? end
          : preset === "month"
            ? startOfMonth()
            : preset === "quarter"
              ? addDays(end, -90)
              : `${new Date().getFullYear()}-01-01`,
    }));
  };

  return (
    <VortexFilterSheet
      open={open}
      onOpenChange={onOpenChange}
      activeCount={activeExpenseFilterCount(draft)}
      title={ar ? "تصفية المصروفات" : "Filter expenses"}
      subtitle={ar ? "خيارات البحث والفرز المنظم" : "Structured filter options"}
      applyLabel={ar ? "تطبيق الفلترة" : "Apply"}
      resetLabel={ar ? "إعادة ضبط" : "Reset"}
      onApply={() => onApply(draft)}
      onReset={() => {
        setDraft({ ...EMPTY_EXPENSE_FILTERS, search: filters.search });
        onApply({ ...EMPTY_EXPENSE_FILTERS, search: filters.search });
      }}
    >
      {/* 1. تصنيف المصروف (قائمة منسدلة منظمة) */}
      <VortexFilterSection
        title={ar ? "تصنيف المصروف" : "Expense Category"}
        icon={<Tag className="size-3.5" />}
        description={ar ? "اختر تصنيف المصروف من الدليل" : "Select category"}
      >
        <select
          value={draft.categoryId ?? ""}
          onChange={(e) => set("categoryId", e.target.value || null)}
          className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <option value="">{ar ? "كل التصنيفات" : "All Categories"}</option>
          {(lookups?.categories ?? []).map((cat) => {
            const label = ar ? cat.name_ar || cat.name : cat.name;
            const code = cat.account_code ? `${cat.account_code} · ` : "";
            return (
              <option key={cat.id} value={cat.id}>
                {code}
                {label}
              </option>
            );
          })}
        </select>
      </VortexFilterSection>

      {/* 2. حالة المصروف (قائمة منسدلة منظمة) */}
      <VortexFilterSection
        title={ar ? "حالة المستند" : "Expense Status"}
        icon={<Layers className="size-3.5" />}
        description={ar ? "مرحلة المصروف في دورة العمل" : "Workflow stage"}
      >
        <select
          value={draft.status[0] ?? ""}
          onChange={(e) => {
            const val = e.target.value as ExpenseStatus;
            set("status", val ? [val] : []);
          }}
          className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <option value="">{ar ? "كل الحالات" : "All Statuses"}</option>
          {EXPENSE_STATUS_ORDER.map((status) => (
            <option key={status} value={status}>
              {t(EXPENSE_STATUS_META[status].labelKey)}
            </option>
          ))}
        </select>
      </VortexFilterSection>

      {/* 3. حالة السداد (قائمة منسدلة منظمة) */}
      <VortexFilterSection
        title={ar ? "حالة السداد والذمم" : "Settlement Status"}
        icon={<CircleDollarSign className="size-3.5" />}
        description={ar ? "موقف الصرف والمدفوعات" : "Payment status"}
      >
        <select
          value={draft.paymentState ?? ""}
          onChange={(e) => {
            const val = e.target.value as ExpensePaymentState;
            set("paymentState", val || null);
          }}
          className="h-10 w-full rounded-xl border border-input bg-background px-3 text-xs font-medium text-foreground transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <option value="">{ar ? "الكل (المسدد وغير المسدد)" : "All Payments"}</option>
          <option value="unpaid">{ar ? "غير مسدد (مستحق بالكامل)" : "Unpaid (Fully Due)"}</option>
          <option value="partial">{ar ? "مسدد جزئياً" : "Partially Paid"}</option>
          <option value="paid">{ar ? "مسدد بالكامل" : "Fully Paid"}</option>
        </select>
      </VortexFilterSection>

      {/* 4. الفترة والمدى الزمني */}
      <VortexFilterSection
        title={ar ? "فترة المصروف" : "Date Period"}
        icon={<CalendarRange className="size-3.5" />}
      >
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {(["today", "month", "quarter", "year", "all_time"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => applyPreset(preset === "all_time" ? "all" : preset)}
              className="rounded-lg border border-border/70 bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
            >
              {t(`expenses.filter.${preset}`)}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-[10px] text-muted-foreground">
              {ar ? "من تاريخ" : "From"}
            </label>
            <FieldInput
              type="date"
              size="sm"
              value={draft.dateFrom ?? ""}
              onValueChange={(value) => set("dateFrom", value || null)}
            />
          </div>
          <div>
            <label className="mb-1 block text-[10px] text-muted-foreground">
              {ar ? "إلى تاريخ" : "To"}
            </label>
            <FieldInput
              type="date"
              size="sm"
              value={draft.dateTo ?? ""}
              onValueChange={(value) => set("dateTo", value || null)}
            />
          </div>
        </div>
      </VortexFilterSection>
    </VortexFilterSheet>
  );
}
