import * as React from "react";
import { AlertCircle, Landmark, Plus, ReceiptText, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { CategoryAvatar } from "@/components/expenses/expense-category-picker";
import { expenseDescriptionHint } from "@/lib/expenses/category-catalog";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

/**
 * ExpenseLinesGrid — جدول بنود المصروف:
 *   م | البند (أيقونة ولون + حساب) | البيان | المبلغ | حذف
 *
 * المصروف ليس منتجًا يُصرف بكمية؛ لذا يُدخل المبلغ والبيان مباشرة.
 * الكيبورد:
 *   • بند جديد يركّز خلية المبلغ مباشرة.
 *   • Enter: المبلغ ← البيان ← مبلغ البند التالي، وبعد آخر بند يعود
 *     إلى حقل البحث لإضافة بند آخر.
 */

export interface ExpenseGridLine {
  key: string;
  category_id: string;
  description: string;
  quantity: string;
  unit_price: string;
}

export type ExpenseCellField = "price" | "description";

export interface ExpenseFocusRequest {
  key: string;
  field: ExpenseCellField;
  nonce: number;
}

const FIELD_ORDER: ExpenseCellField[] = ["price", "description"];
/** ترتيب Enter داخل البند: المبلغ هو نقطة الدخول، ثم البيان. */
const ENTER_NEXT: Record<ExpenseCellField, ExpenseCellField | null> = {
  price: "description",
  description: null,
};
const ENTER_PREV: Record<ExpenseCellField, ExpenseCellField | null> = {
  price: null,
  description: "price",
};

export function lineAmount(line: Pick<ExpenseGridLine, "quantity" | "unit_price">): number {
  const qty = Number(line.quantity === "" ? 1 : line.quantity);
  const price = Number(line.unit_price || 0);
  if (!Number.isFinite(qty) || !Number.isFinite(price)) return 0;
  return Math.round(qty * price * 100) / 100;
}

export interface ExpenseLinesGridProps {
  lines: ExpenseGridLine[];
  categoriesById: Map<string, ExpenseLookupCategory>;
  /** اختصارات سريعة بأيقونات تظهر عند فراغ القائمة. */
  quickCategories?: ExpenseLookupCategory[];
  onQuickPick?: (category: ExpenseLookupCategory) => void;
  isRtl: boolean;
  currencyCode?: string;
  showErrors?: boolean;
  focusRequest?: ExpenseFocusRequest | null;
  onUpdate: (key: string, patch: Partial<ExpenseGridLine>) => void;
  onRemove: (key: string) => void;
  /** زر «بند آخر» / الرجوع للبحث. */
  onAppend: () => void;
  /** Enter بعد بيان آخر بند → الانتقال لمصدر الصرف في السلة. */
  onExitForward?: () => void;
  onRequestAdd: () => void;
  loading?: boolean;
}

export function ExpenseLinesGrid({
  lines,
  categoriesById,
  quickCategories = [],
  onQuickPick,
  isRtl,
  currencyCode,
  showErrors,
  focusRequest,
  onUpdate,
  onRemove,
  onAppend,
  onExitForward,
  onRequestAdd,
  loading,
}: ExpenseLinesGridProps) {
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const fmt = React.useCallback(
    (n: number) => toSystemDigits(money(n, currencyCode)),
    [currencyCode],
  );

  const focusCell = React.useCallback((key: string, field: ExpenseCellField) => {
    requestAnimationFrame(() => {
      const el = gridRef.current?.querySelector<HTMLInputElement>(
        `[data-expense-line="${key}"] [data-expense-cell="${field}"]`,
      );
      if (!el) return;
      el.focus();
      el.select?.();
    });
  }, []);

  React.useEffect(() => {
    if (focusRequest) focusCell(focusRequest.key, focusRequest.field);
  }, [focusRequest, focusCell]);

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    index: number,
    field: ExpenseCellField,
  ) => {
    const line = lines[index];
    if (!line) return;
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) {
        const prev = ENTER_PREV[field];
        if (prev) focusCell(line.key, prev);
        else if (lines[index - 1]) focusCell(lines[index - 1].key, "description");
        return;
      }
      const next = ENTER_NEXT[field];
      if (next) {
        focusCell(line.key, next);
        return;
      }
      const nextLine = lines[index + 1];
      if (nextLine) focusCell(nextLine.key, "price");
      else if (onExitForward) onExitForward();
      else onAppend();
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.altKey) {
      const target = lines[index + (event.key === "ArrowDown" ? 1 : -1)];
      if (!target) return;
      event.preventDefault();
      focusCell(target.key, field);
    }
  };

  const totals = React.useMemo(() => {
    let amount = 0;
    for (const line of lines) {
      amount += lineAmount(line);
    }
    return { amount: Math.round(amount * 100) / 100 };
  }, [lines]);

  if (lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        onRequestAdd={onRequestAdd}
        icon={ReceiptText}
        title={isRtl ? "أضف أول بند مصروف" : "Add your first expense item"}
        hint={
          loading
            ? isRtl
              ? "جارٍ تجهيز بنود المصروفات…"
              : "Preparing expense items…"
            : isRtl
              ? "ابحث عن البند أو اختر من الاختصارات السريعة بالأسفل"
              : "Search an item or tap a quick shortcut below"
        }
        actionLabel={isRtl ? "أضف بندًا" : "Add item"}
        shortcut="F2"
        extra={
          quickCategories.length > 0 && onQuickPick ? (
            <div className="mt-2 flex w-full max-w-2xl flex-wrap items-center justify-center gap-1.5">
              {quickCategories.map((category) => {
                const label =
                  (isRtl ? category.name_ar || category.name : category.name || category.name_ar) ??
                  "";
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => onQuickPick(category)}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border border-border/75 bg-surface px-2.5 text-[11px] font-bold text-foreground shadow-2xs transition-all",
                      "hover:-translate-y-0.5 hover:border-primary/40 hover:bg-card hover:shadow-sm active:translate-y-0 active:scale-[0.98]",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30",
                    )}
                  >
                    <CategoryAvatar name={label} category={category} className="size-5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          ) : undefined
        }
      />
    );
  }

  return (
    <div
      ref={gridRef}
      data-form-nav-skip
      data-expense-lines-grid
      className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs"
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[540px] border-collapse text-start text-xs">
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="w-[34%] px-3 py-2.5 text-start">{isRtl ? "البند" : "Item"}</th>
              <th className="w-36 px-3 py-2.5 text-center">{isRtl ? "المبلغ" : "Amount"}</th>
              <th className="px-3 py-2.5 text-start">{isRtl ? "البيان" : "Description"}</th>
              <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {lines.map((line, index) => {
              const category = categoriesById.get(line.category_id) ?? null;
              const name = category
                ? ((isRtl
                    ? category.name_ar || category.name
                    : category.name || category.name_ar) ?? "")
                : isRtl
                  ? "بند غير متاح"
                  : "Unavailable item";
              const mapped = Boolean(category?.account_id);
              const amount = lineAmount(line);
              const missingAmount = showErrors && amount <= 0;
              return (
                <tr
                  key={line.key}
                  data-expense-line={line.key}
                  data-line-key={line.key}
                  className={cn(
                    "group transition-colors animate-in fade-in-0 slide-in-from-top-1 duration-200 hover:bg-muted/30 focus-within:bg-primary/[0.04]",
                    missingAmount && "bg-rose-500/[0.04]",
                  )}
                >
                  <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
                    {toSystemDigits(index + 1)}
                  </td>
                  <td className="px-3 py-2 align-middle">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CategoryAvatar name={name} category={category} className="size-8" />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-foreground">
                          {name}
                        </span>
                        {mapped && category?.account_code ? (
                          <span className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded border border-primary/20 bg-primary/[0.07] px-1 font-mono text-[9px] font-semibold text-primary [unicode-bidi:isolate]">
                            <Landmark className="size-2.5" />
                            {category.account_code}
                          </span>
                        ) : category ? (
                          <span className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                            <AlertCircle className="size-2.5" />
                            {isRtl ? "غير مربوط" : "Unlinked"}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 align-middle">
                    <AmountInput
                      data-expense-cell="price"
                      data-line-amount
                      min={0}
                      showInWords={false}
                      value={line.unit_price === "" ? null : Number(line.unit_price)}
                      onValueChange={(v) =>
                        onUpdate(line.key, { unit_price: v == null ? "" : String(v) })
                      }
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => handleKeyDown(e, index, "price")}
                      className={cn(
                        "h-8 rounded-lg border-border/70 bg-surface text-center font-semibold [text-align:center]",
                        missingAmount && "border-rose-500/60 ring-2 ring-rose-500/15",
                      )}
                      containerClassName="[&_input]:h-8 [&_input]:text-center"
                      aria-label={isRtl ? `مبلغ البند ${index + 1}` : `Amount of line ${index + 1}`}
                      aria-invalid={missingAmount || undefined}
                    />
                  </td>
                  <td className="px-3 py-2 align-middle">
                    <input
                      data-expense-cell="description"
                      data-line-description
                      value={line.description}
                      onChange={(e) => onUpdate(line.key, { description: e.target.value })}
                      onKeyDown={(e) => handleKeyDown(e, index, "description")}
                      placeholder={
                        category
                          ? expenseDescriptionHint(category, isRtl)
                          : isRtl
                            ? "البيان (اختياري)"
                            : "Description (optional)"
                      }
                      aria-label={
                        isRtl ? `بيان البند ${index + 1}` : `Description of line ${index + 1}`
                      }
                      className="h-8 w-full min-w-0 rounded-lg border border-border/60 bg-surface px-2.5 text-xs text-foreground outline-none transition placeholder:text-muted-foreground/55 hover:border-border focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
                    />
                  </td>
                  <td className="px-2 py-2 text-center align-middle">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onRemove(line.key)}
                      title={isRtl ? "حذف البند (Alt+Delete)" : "Remove line (Alt+Delete)"}
                      aria-label={isRtl ? `حذف البند ${index + 1}` : `Remove line ${index + 1}`}
                      className="grid size-7 place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="sticky bottom-0 z-10 bg-muted">
            <tr className="border-t border-border/70 text-xs">
              <td />
              <td className="px-3 py-2 font-semibold text-muted-foreground">
                {isRtl
                  ? `${toSystemDigits(lines.length)} بند`
                  : `${toSystemDigits(lines.length)} lines`}
              </td>
              <td className="px-3 py-2 text-center font-mono text-sm font-black text-foreground [unicode-bidi:isolate]">
                {fmt(totals.amount)}
              </td>
              <td />
              <td>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={onRequestAdd}
                  title={isRtl ? "بند آخر (F2)" : "Another item (F2)"}
                  aria-label={isRtl ? "إضافة بند" : "Add line"}
                  className="grid size-7 place-items-center rounded-full text-primary transition hover:bg-primary/10"
                >
                  <Plus className="size-4" />
                </button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export { FIELD_ORDER as EXPENSE_FIELD_ORDER };
