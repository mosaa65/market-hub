/**
 * جدول أسطر المرتجع — بنفس بنية وتنسيق `PurchaseLinesGrid` (نفس رأس الجدول،
 * التذييل، والتنقل بين الخلايا بلوحة المفاتيح)، مع فرق واحد جوهري:
 * **الكمية فقط قابلة للتحرير**؛ السعر والضريبة للعرض من الفاتورة الأصلية،
 * والخادم يعيد حسابهما ولا يقبلهما من الواجهة.
 */
import * as React from "react";
import { Eraser, FileSearch, ListChecks, PackageX } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { quantityIncrementDecimals } from "@/lib/invoice-returnable-quantities";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { ItemRoleAvatar } from "@/components/products/item-role-avatar";

export interface ReturnGridLine {
  key: string;
  invoice_item_id: string | null;
  product_id: string;
  name: string;
  sku: string | null;
  item_class?: string | null;
  item_nature?: string | null;
  inventory_policy?: string | null;
  unit_label: string;
  uom_id: string | null;
  sold: number;
  returned_before: number;
  /** مرتجع المشتريات: ما بيع من بضاعة السطر بعد شرائها (مخصوم من المتاح). */
  sold_after_purchase?: number;
  available: number;
  step: number;
  unit_price: number;
  tax_per_unit: number;
  quantity: number;
}

export function returnLineTotal(line: ReturnGridLine, discountFactor: number): number {
  const gross =
    line.quantity * line.unit_price * discountFactor + line.quantity * line.tax_per_unit;
  return Math.round(gross * 100) / 100;
}

export interface ReturnLinesGridProps {
  lines: ReturnGridLine[];
  discountFactor: number;
  isRtl: boolean;
  loading?: boolean;
  hasInvoice: boolean;
  onQuantityChange: (key: string, quantity: number) => void;
  /** يُستدعى عندما يُدخل المستخدم أكثر من المتبقي بسبب كمية مباعة من الفاتورة. */
  onSoldLimitExceeded?: (line: ReturnGridLine) => void;
  onReturnAll: () => void;
  onClearAll: () => void;
  onExitForward?: () => void;
  onRequestInvoice?: () => void;
}

export function ReturnLinesGrid({
  lines,
  discountFactor,
  isRtl,
  loading = false,
  hasInvoice,
  onQuantityChange,
  onSoldLimitExceeded,
  onReturnAll,
  onClearAll,
  onExitForward,
  onRequestInvoice,
}: ReturnLinesGridProps) {
  const cellRefs = React.useRef<Map<number, HTMLInputElement>>(new Map());
  const [activeRow, setActiveRow] = React.useState<number | null>(null);

  const register = (row: number) => (el: HTMLInputElement | null) => {
    if (el) cellRefs.current.set(row, el);
    else cellRefs.current.delete(row);
  };

  const editableRows = React.useMemo(
    () => lines.map((line, index) => (line.available > 0 ? index : -1)).filter((i) => i >= 0),
    [lines],
  );

  function focusRow(row: number) {
    const el = cellRefs.current.get(row);
    if (!el) return;
    el.focus();
    try {
      el.select();
    } catch {
      /* ignore */
    }
    setActiveRow(row);
  }

  function moveFrom(row: number, dir: 1 | -1) {
    const pos = editableRows.indexOf(row);
    const next = editableRows[pos + dir];
    if (next != null) return focusRow(next);
    if (dir === 1) onExitForward?.();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>, row: number) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const pos = editableRows.indexOf(row);
      const next = editableRows[pos + 1];
      if (next != null) focusRow(next);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const pos = editableRows.indexOf(row);
      const prev = editableRows[pos - 1];
      if (prev != null) focusRow(prev);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      moveFrom(row, event.shiftKey ? -1 : 1);
      return;
    }
    // Tab من آخر كمية: إلى الحقل المناسب التالي (طريقة الدفع/الملاحظة) لا إلى منتقي الطرف
    if (event.key === "Tab" && !event.shiftKey) {
      const pos = editableRows.indexOf(row);
      if (pos === editableRows.length - 1) {
        event.preventDefault();
        onExitForward?.();
      }
    }
  }

  if (!hasInvoice) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        icon={FileSearch}
        onRequestAdd={onRequestInvoice}
        title={isRtl ? "اختر الفاتورة الأصلية" : "Choose the original invoice"}
        hint={
          isRtl
            ? "ابحث بالرقم أو اسم الطرف؛ تُملأ الأسطر تلقائياً"
            : "Search by number or party; lines fill in automatically"
        }
        actionLabel={isRtl ? "اختيار فاتورة" : "Choose invoice"}
        className="flex-1"
      />
    );
  }

  if (!loading && lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        icon={PackageX}
        shortcut={null}
        accentClassName="from-amber-400/25 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300"
        title={isRtl ? "لا توجد أسطر مخزنية في هذه الفاتورة" : "This invoice has no stock lines"}
        hint={
          isRtl
            ? "لا يمكن إنشاء مرتجع لفاتورة بلا أصناف."
            : "A return needs at least one item line."
        }
        className="flex-1"
      />
    );
  }

  const totalQty = lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
  const totalAmount = lines.reduce((s, l) => s + returnLineTotal(l, discountFactor), 0);
  const anyAvailable = lines.some((l) => l.available > 0);
  const anyEntered = lines.some((l) => l.quantity > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-end gap-1.5 px-1">
        <button
          type="button"
          onClick={onReturnAll}
          disabled={!anyAvailable || loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-bold text-primary transition hover:bg-primary/20 disabled:pointer-events-none disabled:opacity-40"
        >
          <ListChecks className="size-3.5" />
          {isRtl ? "إرجاع الكل" : "Return all"}
        </button>
        <button
          type="button"
          onClick={onClearAll}
          disabled={!anyEntered || loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-surface px-3 py-1.5 text-xs font-bold text-muted-foreground transition hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <Eraser className="size-3.5" />
          {isRtl ? "تصفير" : "Reset"}
        </button>
      </div>

      <div
        data-form-nav-skip
        data-line-grid=""
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs"
      >
        {/* التمرير داخل السلة فقط — الشاشة نفسها ثابتة كشاشة فاتورة المبيعات */}
        <div className="custom-scrollbar min-h-0 flex-1 overflow-auto overscroll-contain">
          <table className="w-full min-w-[760px] border-collapse text-right text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">م</th>
                <th className="px-3 py-2.5">{isRtl ? "الصنف" : "Item"}</th>
                <th className="w-20 px-2 py-2.5 text-center">{isRtl ? "الوحدة" : "Unit"}</th>
                <th className="w-24 px-2 py-2.5 text-center">
                  {isRtl ? "كمية الفاتورة" : "Invoice qty"}
                </th>
                <th className="w-24 px-2 py-2.5 text-center">
                  {isRtl ? "مرتجع سابقاً" : "Returned"}
                </th>
                <th className="w-20 px-2 py-2.5 text-center">{isRtl ? "المتاح" : "Available"}</th>
                <th className="w-28 px-2 py-2.5 text-center">
                  {isRtl ? "كمية الإرجاع" : "Return qty"}
                </th>
                <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "السعر" : "Price"}</th>
                <th className="w-28 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {lines.map((line, index) => {
                const isActive = activeRow === index;
                const exhausted = line.available <= 0;
                const decimals = quantityIncrementDecimals(line.step);
                const lineAmount = returnLineTotal(line, discountFactor);
                return (
                  <tr
                    key={line.key}
                    className={cn(
                      "group transition-colors",
                      exhausted && "opacity-55",
                      isActive
                        ? "bg-primary/5"
                        : line.quantity > 0
                          ? "bg-primary/[0.025]"
                          : "hover:bg-muted/30",
                    )}
                  >
                    <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
                      {toSystemDigits(index + 1)}
                    </td>
                    <td className="px-3 py-2 align-middle">
                      <div className="flex items-center gap-2.5">
                        <ItemRoleAvatar
                          size="xs"
                          isRtl={isRtl}
                          active={line.quantity > 0}
                          itemClass={line.item_class}
                          itemNature={line.item_nature}
                          inventoryPolicy={line.inventory_policy}
                        />
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-semibold text-foreground">{line.name}</span>
                          {line.sku && (
                            <span className="rounded border border-border/60 bg-surface-2 px-1 font-mono text-[10px] text-muted-foreground">
                              {line.sku}
                            </span>
                          )}
                          <span
                            className="inline-flex items-center gap-1 rounded-md border border-primary/20 bg-primary/[0.07] px-1.5 py-0.5 text-[10px] font-semibold text-primary"
                            title={
                              isRtl
                                ? "الكمية المسجلة لهذا البند في الفاتورة الأصلية"
                                : "Quantity of this line on the original invoice"
                            }
                          >
                            {isRtl ? "في الفاتورة:" : "On invoice:"}
                            <span className="font-mono tabular-nums">
                              {toSystemDigits(line.sold.toFixed(decimals))}
                            </span>
                            {line.unit_label}
                          </span>
                          {(line.sold_after_purchase ?? 0) > 0 && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                              title={
                                isRtl
                                  ? "كمية بيعت من بضاعة هذه الفاتورة ولا يمكن إرجاعها للمورد"
                                  : "Quantity already sold from this invoice; it cannot be returned"
                              }
                            >
                              {isRtl ? "مباع:" : "Sold:"}
                              <span className="font-mono tabular-nums">
                                {toSystemDigits((line.sold_after_purchase ?? 0).toFixed(decimals))}
                              </span>
                              {line.unit_label}
                            </span>
                          )}
                          {exhausted && (
                            <span className="rounded bg-muted px-1 text-[9px] font-semibold text-muted-foreground">
                              {(line.sold_after_purchase ?? 0) > 0
                                ? isRtl
                                  ? "لا كمية متبقية للإرجاع"
                                  : "Nothing left to return"
                                : isRtl
                                  ? "أُرجع بالكامل"
                                  : "Fully returned"}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-center align-middle">
                      <span className="inline-block rounded-md border border-border/60 bg-surface-2/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {line.unit_label || "—"}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-center align-middle font-mono font-semibold tabular-nums text-foreground">
                      {toSystemDigits(line.sold.toFixed(decimals))}
                    </td>
                    <td className="px-2 py-2 text-center align-middle font-mono tabular-nums text-muted-foreground">
                      {line.returned_before > 0
                        ? toSystemDigits(line.returned_before.toFixed(decimals))
                        : "—"}
                    </td>
                    <td className="px-2 py-2 text-center align-middle font-mono font-bold tabular-nums text-foreground">
                      {toSystemDigits(line.available.toFixed(decimals))}
                    </td>
                    <td className="px-2 py-2 align-middle">
                      <QuantityInput
                        ref={register(index)}
                        decimals={decimals}
                        min={0}
                        // عند وجود مباع نتحكم بالحد هنا لنُظهر سبب التقييد للمستخدم.
                        max={(line.sold_after_purchase ?? 0) > 0 ? undefined : line.available}
                        disabled={exhausted}
                        value={line.quantity}
                        onValueChange={(v) => {
                          if (
                            v != null &&
                            v > line.available + 1e-9 &&
                            (line.sold_after_purchase ?? 0) > 0
                          ) {
                            onSoldLimitExceeded?.(line);
                          }
                          const next = v == null ? 0 : Math.min(Math.max(0, v), line.available);
                          onQuantityChange(line.key, next);
                        }}
                        onFocus={(e) => {
                          setActiveRow(index);
                          e.currentTarget.select();
                        }}
                        onKeyDown={(e) => handleKeyDown(e, index)}
                        data-line-cell="qty"
                        data-line-row={index}
                        className="h-8 rounded-lg border-border/70 bg-surface px-2 text-center [direction:ltr] [text-align:center]"
                        containerClassName="[&_input]:h-8 [&_input]:text-center"
                        aria-label={
                          isRtl
                            ? `كمية إرجاع البند ${index + 1}`
                            : `Return quantity of line ${index + 1}`
                        }
                      />
                    </td>
                    <td className="px-2 py-2 text-center align-middle">
                      <span
                        className="inline-block min-w-20 rounded-lg border border-dashed border-border/70 bg-surface-2/50 px-2 py-1 font-mono text-[11px] font-semibold tabular-nums text-muted-foreground"
                        title={
                          isRtl
                            ? "سعر الفاتورة الأصلية — غير قابل للتعديل"
                            : "Original invoice price — read only"
                        }
                      >
                        {toSystemDigits(money(line.unit_price))}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-end align-middle">
                      <span className="font-mono text-[13px] font-bold tabular-nums text-foreground">
                        {toSystemDigits(money(lineAmount))}
                      </span>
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
                    ? `${toSystemDigits(lines.filter((l) => l.quantity > 0).length)} من ${toSystemDigits(lines.length)} بند`
                    : `${lines.filter((l) => l.quantity > 0).length} of ${lines.length} line(s)`}
                </td>
                <td colSpan={4} />
                <td className="px-2 py-2 text-center font-mono font-bold text-foreground">
                  {toSystemDigits((Math.round(totalQty * 1000) / 1000).toString())}
                </td>
                <td />
                <td className="px-3 py-2 text-end font-mono font-bold text-foreground">
                  {toSystemDigits(money(Math.round(totalAmount * 100) / 100))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      {discountFactor < 1 && (
        <p className="shrink-0 px-1 text-[10px] text-muted-foreground">
          {isRtl
            ? `يُطبَّق خصم الفاتورة الأصلية على الإجمالي (${toSystemDigits(Math.round((1 - discountFactor) * 1000) / 10)}٪).`
            : `The original invoice discount (${Math.round((1 - discountFactor) * 1000) / 10}%) is applied to the totals.`}
        </p>
      )}
    </div>
  );
}
