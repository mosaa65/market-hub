import * as React from "react";
import { AlertCircle, Landmark, Plus, ReceiptText, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { CategoryAvatar } from "@/components/expenses/expense-category-picker";
import { expenseDescriptionHint } from "@/lib/expenses/category-catalog";
import type { ExpenseLookupCategory } from "@/lib/expenses/types";

/**
 * ExpenseLinesGrid — جدول بنود المصروف بنفس هوية جدول بنود فاتورة المبيعات:
 *   م | البند (أيقونة ولون + حساب + بيان مختصر) | الكمية | السعر | الإجمالي | حذف
 *
 * الكيبورد (مطابق للمبيعات قدر الإمكان):
 *   • بند جديد يركّز خلية السعر مباشرة (الكمية ١ افتراضيًا).
 *   • Enter: الكمية ← السعر ← البيان ← سعر البند التالي، وبعد آخر بند يعود
 *     إلى حقل البحث لإضافة بند آخر (Enter في بحث فارغ يقفز إلى مصدر الصرف).
 *   • Shift+Enter للخلف، ↑/↓ نفس الخلية في البند السابق/التالي.
 */

export interface ExpenseGridLine {
  key: string;
  category_id: string;
  description: string;
  quantity: string;
  unit_price: string;
}

export type ExpenseCellField = "qty" | "price" | "description";

export interface ExpenseFocusRequest {
  key: string;
  field: ExpenseCellField;
  nonce: number;
}

const FIELD_ORDER: ExpenseCellField[] = ["qty", "price", "description"];
/** ترتيب Enter داخل البند: السعر هو نقطة الدخول، ثم البيان. */
const ENTER_NEXT: Record<ExpenseCellField, ExpenseCellField | null> = {
  qty: "price",
  price: "description",
  description: null,
};
const ENTER_PREV: Record<ExpenseCellField, ExpenseCellField | null> = {
  qty: null,
  price: "qty",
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
  isRtl: boolean;
  currencyCode?: string;
  showErrors?: boolean;
  focusRequest?: ExpenseFocusRequest | null;
  onUpdate: (key: string, patch: Partial<ExpenseGridLine>) => void;
  onRemove: (key: string) => void;
  /** Enter بعد بيان آخر بند / زر «بند آخر». */
  onAppend: () => void;
  onRequestAdd: () => void;
  loading?: boolean;
}

export function ExpenseLinesGrid({
  lines,
  categoriesById,
  isRtl,
  currencyCode,
  showErrors,
  focusRequest,
  onUpdate,
  onRemove,
  onAppend,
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
    let qty = 0;
    let amount = 0;
    for (const line of lines) {
      qty += Number(line.quantity === "" ? 1 : line.quantity) || 0;
      amount += lineAmount(line);
    }
    return { qty, amount: Math.round(amount * 100) / 100 };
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
              ? "ابحث عن البند (كهرباء، إيجار، وقود…) واضغط Enter"
              : "Search an item (electricity, rent, fuel…) and press Enter"
        }
        actionLabel={isRtl ? "أضف بندًا" : "Add item"}
        shortcut="F2"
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
        <table className="w-full min-w-[620px] border-collapse text-start text-xs">
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5 text-start">
                {isRtl ? "البند والبيان" : "Item & description"}
              </th>
              <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "الكمية" : "Qty"}</th>
              <th className="w-32 px-2 py-2.5 text-center">{isRtl ? "المبلغ" : "Amount"}</th>
              <th className="w-32 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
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
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-foreground">
                            {name}
                          </span>
                          {mapped && category?.account_code ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-primary/20 bg-primary/[0.07] px-1 font-mono text-[9px] font-semibold text-primary [unicode-bidi:isolate]">
                              <Landmark className="size-2.5" />
                              {category.account_code}
                            </span>
                          ) : category ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                              <AlertCircle className="size-2.5" />
                              {isRtl ? "غير مربوط" : "Unlinked"}
                            </span>
                          ) : null}
                        </div>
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
                          className="mt-0.5 h-6 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1 -mx-1 text-[11px] text-muted-foreground outline-none transition placeholder:text-muted-foreground/55 hover:border-border/60 focus:border-primary/50 focus:bg-surface focus:text-foreground"
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-2 align-middle">
                    <QuantityInput
                      data-expense-cell="qty"
                      decimals={3}
                      min={0}
                      value={line.quantity === "" ? null : Number(line.quantity)}
                      onValueChange={(v) =>
                        onUpdate(line.key, { quantity: v == null ? "" : String(v) })
                      }
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => handleKeyDown(e, index, "qty")}
                      className="h-8 rounded-lg border-border/70 bg-surface px-2 text-center [text-align:center] [direction:ltr]"
                      containerClassName="[&_input]:h-8 [&_input]:text-center"
                      aria-label={
                        isRtl ? `كمية البند ${index + 1}` : `Quantity of line ${index + 1}`
                      }
                    />
                  </td>
                  <td className="px-2 py-2 align-middle">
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
                  <td className="px-3 py-2 text-end align-middle">
                    <span
                      className={cn(
                        "font-mono text-[13px] font-bold tabular-nums [unicode-bidi:isolate]",
                        amount > 0 ? "text-foreground" : "text-muted-foreground/50",
                      )}
                    >
                      {fmt(amount)}
                    </span>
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
              <td className="px-2 py-2 text-center font-mono font-semibold text-foreground">
                {toSystemDigits(Math.round(totals.qty * 1000) / 1000)}
              </td>
              <td />
              <td className="px-3 py-2 text-end font-mono text-sm font-black text-foreground [unicode-bidi:isolate]">
                {fmt(totals.amount)}
              </td>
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
