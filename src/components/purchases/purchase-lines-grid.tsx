import * as React from "react";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { Calendar, GripVertical, Layers, RotateCcw, Trash2 } from "lucide-react";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";

import { cn } from "@/lib/utils";
import { formatQuantity, money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { LineUnitPicker } from "@/components/units/line-unit-picker";
import { AmountInput } from "@/components/ui/amount-input";
import { Input } from "@/components/ui/input";
import { useNumberFormatSettings } from "@/hooks/use-number-format";
import { getDisplayDecimals } from "@/lib/number-format-settings";
import type { PurchasableProduct } from "./purchase-product-finder";

export interface UnitOption {
  id: string | null;
  label: string;
  factor: number;
  price: number;
  quantityIncrement: number;
}

export interface PurchaseCartLine {
  lineKey: string;
  product: PurchasableProduct;
  quantity: string | number;
  unitPrice: string | number;
  uomId: string | null;
  uomFactor: number;
  uomLabel: string;
  quantityIncrement: number;
  batchNumber?: string;
  expiryDate?: string;
}

export interface PurchaseLinesGridProps {
  lines: PurchaseCartLine[];
  focusLineKey?: string | null;
  focusLineRequest?: number;
  isRtl: boolean;
  currencyCode?: string;
  onUpdate: (index: number, patch: Partial<PurchaseCartLine>) => void;
  unitOptionsFor?: (line: PurchaseCartLine) => UnitOption[];
  onUnitChange?: (index: number, uomId: string | null) => void;
  onRemove: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
  deleteShortcutHint?: string;
  allocatedCostsMap?: Map<
    string,
    { allocatedPerUnit: number; totalAllocated: number; effectiveUnitCost: number }
  >;
  /** يظهر عمود «المحملة» فقط عند وجود تكاليف شراء على الفاتورة. */
  showLandedColumn?: boolean;
  /** الحصص اليدوية لكل سطر من التكاليف (المبلغ الكلي للسطر). */
  manualShares?: ReadonlyMap<string, number>;
  onManualShareChange?: (lineKey: string, value: number | null) => void;
  /** صفوف إضافية تظهر في نهاية البنود (بنود التكاليف). تستلم عدد أعمدة الجدول. */
  renderTrailingRows?: (columnCount: number) => React.ReactNode;
}

interface CellHandle {
  row: number;
  field: "qty" | "price";
  el: HTMLInputElement | null;
}

export function PurchaseLinesGrid({
  lines,
  focusLineKey,
  focusLineRequest = 0,
  isRtl,
  currencyCode,
  onUpdate,
  unitOptionsFor,
  onUnitChange,
  onRemove,
  onMove,
  onRequestAdd,
  onExitForward,
  deleteShortcutHint,
  allocatedCostsMap,
  showLandedColumn = false,
  manualShares,
  onManualShareChange,
  renderTrailingRows,
}: PurchaseLinesGridProps) {
  const columnCount = showLandedColumn ? 8 : 7;
  const numberFormat = useNumberFormatSettings();
  const displayDecimals = getDisplayDecimals(currencyCode, numberFormat);
  const cellRefs = React.useRef<Map<string, CellHandle>>(new Map());
  const gridRef = React.useRef<HTMLDivElement>(null);
  const handledFocusRequestRef = React.useRef(0);
  const [activeRow, setActiveRow] = React.useState<number | null>(null);

  const register = (row: number, field: "qty" | "price") => (el: HTMLInputElement | null) => {
    const key = `${row}:${field}`;
    if (el) cellRefs.current.set(key, { row, field, el });
    else cellRefs.current.delete(key);
  };

  React.useEffect(() => {
    if (!focusLineKey || focusLineRequest <= handledFocusRequestRef.current) return;
    handledFocusRequestRef.current = focusLineRequest;
    const row = lines.findIndex((line) => line.lineKey === focusLineKey);
    if (row < 0) return;
    requestAnimationFrame(() => {
      // يبدأ السطر الجديد من الوحدة إن كان للصنف أكثر من وحدة.
      if (focusLineRowStart(gridRef.current, row)) setActiveRow(row);
      else focusCell(row, "qty");
    });
  }, [focusLineKey, focusLineRequest, lines]);

  function focusCell(row: number, field: "qty" | "price") {
    const handle = cellRefs.current.get(`${row}:${field}`);
    if (!handle?.el) return;
    handle.el.focus();
    try {
      handle.el.select();
    } catch {
      /* ignore */
    }
    setActiveRow(row);
  }

  function handleAdvance(row: number, field: "qty" | "price", backwards: boolean) {
    if (!backwards) {
      if (field === "qty") return focusCell(row, "price");
      if (field === "price") {
        if (row < lines.length - 1) return focusCell(row + 1, "qty");
        if (onExitForward) return onExitForward();
        if (onRequestAdd) return onRequestAdd();
      }
    } else {
      if (field === "price") return focusCell(row, "qty");
      if (field === "qty" && row > 0) return focusCell(row - 1, "price");
    }
  }

  function handleKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    row: number,
    field: "qty" | "price",
  ) {
    // الوحدة ← الكمية ← السعر، ورجوعًا بـ Shift+Enter أو الأسهم الأفقية.
    if (handleLineCellNavigation(event)) {
      setActiveRow(row);
      return;
    }
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const dir = event.key === "ArrowUp" ? -1 : 1;
      const target = row + dir;
      if (target >= 0 && target < lines.length) {
        onMove(row, dir);
        window.setTimeout(() => focusCell(target, field), 40);
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (row < lines.length - 1) focusCell(row + 1, field);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (row > 0) focusCell(row - 1, field);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      handleAdvance(row, field, event.shiftKey);
      return;
    }

    if (event.altKey && event.key === "Delete") {
      event.preventDefault();
      onRemove(row);
      const next = Math.min(row, lines.length - 2);
      if (next >= 0) window.setTimeout(() => focusCell(next, "qty"), 40);
      else onRequestAdd?.();
      return;
    }

    if (event.key === "Backspace" || event.key === "Delete") {
      const val = field === "qty" ? lines[row]?.quantity : lines[row]?.unitPrice;
      if (val === "" || val === 0 || val === "0") {
        if (lines.length > 1 && field === "qty") {
          event.preventDefault();
          onRemove(row);
          const next = Math.min(row, lines.length - 2);
          window.setTimeout(() => focusCell(next, "qty"), 40);
        }
      }
    }
  }

  if (lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        onRequestAdd={onRequestAdd}
        title={isRtl ? "أضف أول صنف للفاتورة" : "Add the first purchase item"}
        className="min-h-[240px] [&>div]:h-full [&>div]:justify-center"
      />
    );
  }

  return (
    <div
      ref={gridRef}
      data-form-nav-skip
      {...{ [LINE_GRID_ATTRIBUTE]: "" }}
      className="relative overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs"
    >
      <div className="overflow-x-auto">
        {deleteShortcutHint && <span className="sr-only">{deleteShortcutHint}</span>}
        <table
          className={cn(
            "w-full border-collapse text-right text-xs",
            showLandedColumn ? "min-w-[760px]" : "min-w-[620px]",
          )}
        >
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5">{isRtl ? "الصنف والبيان" : "Item & Details"}</th>
              <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "الوحدة" : "Unit"}</th>
              <th className="w-28 px-2 py-2.5 text-center">{isRtl ? "الكمية" : "Quantity"}</th>
              <th className="w-32 px-2 py-2.5 text-center">
                {isRtl ? "سعر الشراء" : "Cost Price"}
              </th>
              {showLandedColumn && (
                <th className="w-32 px-2 py-2.5 text-center text-amber-700 dark:text-amber-300">
                  {isRtl ? "التكاليف المحملة" : "Landed costs"}
                </th>
              )}
              <th className="w-32 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
              <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {lines.map((line, index) => {
              const unitOptions = unitOptionsFor ? unitOptionsFor(line) : [];
              const quantityNum = Number(line.quantity) || 0;
              const priceNum = Number(line.unitPrice) || 0;
              const lineAmount = Math.round(quantityNum * priceNum * 100) / 100;
              const isSelected = activeRow === index;
              const isBatchTracked = line.product.tracking === "BATCH";

              return (
                <tr
                  key={line.lineKey}
                  className={cn(
                    "group transition-colors",
                    isSelected ? "bg-primary/5" : "hover:bg-muted/30",
                  )}
                >
                  <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
                    <div className="flex items-center justify-center gap-1">
                      <span className="opacity-0 transition group-hover:opacity-100">
                        <GripVertical className="size-3 cursor-grab text-muted-foreground/60" />
                      </span>
                      <span>{toSystemDigits(index + 1)}</span>
                    </div>
                  </td>

                  <td className="px-3 py-2 align-middle">
                    <div className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="min-w-0 break-words font-semibold leading-snug text-foreground">
                          {line.product.name}
                        </span>
                        {line.product.sku && (
                          <span className="rounded border border-border/60 bg-surface-2 px-1 font-mono text-[10px] text-muted-foreground">
                            {line.product.sku}
                          </span>
                        )}
                        {isBatchTracked && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/10 px-1 py-0.2 text-[9px] font-semibold text-amber-700 dark:text-amber-400">
                            <Layers className="size-2.5" />
                            {isRtl ? "دفعة" : "Batch"}
                          </span>
                        )}
                      </div>

                      {/* إدخال رقم الدفعة وتاريخ الصلاحية للصنف المتتبع */}
                      {isBatchTracked && (
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-muted-foreground">
                              {isRtl ? "رقم الدفعة:" : "Batch #:"}
                            </span>
                            <Input
                              value={line.batchNumber || ""}
                              onChange={(e) => onUpdate(index, { batchNumber: e.target.value })}
                              placeholder={isRtl ? "رقم الدفعة…" : "Batch #"}
                              className="h-6 w-28 rounded border-border/80 bg-background px-1.5 text-[10px]"
                            />
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-muted-foreground">
                              <Calendar className="size-2.5 inline me-0.5" />
                              {isRtl ? "الانتهاء:" : "Exp:"}
                            </span>
                            <Input
                              type="date"
                              value={line.expiryDate || ""}
                              onChange={(e) => onUpdate(index, { expiryDate: e.target.value })}
                              className="h-6 w-32 rounded border-border/80 bg-background px-1.5 text-[10px]"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* اختيار الوحدة */}
                  <td className="px-2 py-2 align-middle text-center">
                    {unitOptions.length > 1 && onUnitChange ? (
                      <LineUnitPicker
                        options={unitOptions}
                        value={line.uomId ?? unitOptions[0]?.id ?? null}
                        onChange={(id) => onUnitChange(index, id)}
                        baseLabel={unitOptions[0]?.label ?? line.product.base_unit_label ?? ""}
                        isRtl={isRtl}
                        title={isRtl ? "وحدة الشراء" : "Purchase unit"}
                        ariaLabel={isRtl ? `وحدة البند ${index + 1}` : `Unit of line ${index + 1}`}
                        priceLabel={isRtl ? "سعر الشراء" : "Cost"}
                        currency={currencyCode}
                        onTriggerKeyDown={(e) => handleLineCellNavigation(e)}
                        triggerProps={{ ...lineCellProps(index, "unit"), "data-form-nav": true }}
                      />
                    ) : (
                      <span className="inline-block rounded-md border border-border/60 bg-surface-2/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
                        {line.uomLabel || line.product.base_unit_label || "—"}
                      </span>
                    )}
                  </td>

                  {/* الكمية */}
                  <td className="px-2 py-2 align-middle">
                    <QuantityInput
                      ref={register(index, "qty")}
                      decimals={Math.min(
                        6,
                        (String(line.quantityIncrement ?? 0.001).split(".")[1] ?? "").length,
                      )}
                      min={0}
                      value={line.quantity === "" ? null : Number(line.quantity)}
                      onValueChange={(v) =>
                        onUpdate(index, { quantity: v == null ? "" : String(v) })
                      }
                      onFocus={(e) => {
                        setActiveRow(index);
                        e.currentTarget.select();
                      }}
                      onKeyDown={(e) => handleKeyDown(e, index, "qty")}
                      {...lineCellProps(index, "qty")}
                      className="h-8 rounded-lg border-border/70 bg-surface px-2 text-center [text-align:center] [direction:ltr]"
                      containerClassName="[&_input]:h-8 [&_input]:text-center"
                      aria-label={
                        isRtl ? `كمية البند ${index + 1}` : `Quantity of line ${index + 1}`
                      }
                    />
                  </td>

                  {/* سعر الشراء (تكلفة الوحدة - قابل للتعديل بحرية) */}
                  <td className="px-2 py-2 align-middle">
                    <div className="min-w-24">
                      <AmountInput
                        ref={register(index, "price")}
                        currency={currencyCode}
                        displayDecimals={displayDecimals}
                        min={0}
                        showInWords={false}
                        value={line.unitPrice === "" ? null : Number(line.unitPrice)}
                        onValueChange={(v) =>
                          onUpdate(index, { unitPrice: v == null ? "" : String(v) })
                        }
                        onFocus={(e) => {
                          setActiveRow(index);
                          e.currentTarget.select();
                        }}
                        onKeyDown={(e) => handleKeyDown(e, index, "price")}
                        {...lineCellProps(index, "price")}
                        className="h-8 rounded-lg border-border/70 bg-surface text-center [text-align:center]"
                        containerClassName="[&_input]:h-8 [&_input]:text-center"
                        aria-label={
                          isRtl ? `سعر شراء البند ${index + 1}` : `Cost of line ${index + 1}`
                        }
                      />
                    </div>
                  </td>

                  {/* التكاليف المحملة: تلقائية، ويمكن تعديل حصة الصنف يدوياً */}
                  {showLandedColumn && (
                    <td className="px-2 py-2 align-middle">
                      <LandedShareCell
                        isRtl={isRtl}
                        index={index}
                        alloc={allocatedCostsMap?.get(line.lineKey)}
                        manual={manualShares?.get(line.lineKey)}
                        onChange={(v) => onManualShareChange?.(line.lineKey, v)}
                      />
                    </td>
                  )}

                  {/* الإجمالي */}
                  <td className="px-3 py-2 align-middle text-end">
                    <span className="font-mono text-[13px] font-bold tabular-nums text-foreground">
                      {toSystemDigits(money(lineAmount))}
                    </span>
                  </td>

                  {/* إجراء حذف */}
                  <td className="px-2 py-2 align-middle text-center">
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onRemove(index)}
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
          {renderTrailingRows?.(columnCount)}
          <tfoot className="sticky bottom-0 z-10 bg-muted">
            <tr className="border-t border-border/70 text-xs">
              <td />
              <td className="px-3 py-2 font-semibold text-muted-foreground">
                {isRtl
                  ? `إجمالي ${toSystemDigits(lines.length)} بند`
                  : `${toSystemDigits(lines.length)} item(s)`}
              </td>
              <td />
              <td className="px-2 py-2 text-center font-mono font-bold text-foreground">
                {formatQuantity(lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0))}
              </td>
              <td />
              {showLandedColumn && (
                <td className="px-2 py-2 text-center font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  {toSystemDigits(
                    money(
                      lines.reduce(
                        (s, l) => s + (allocatedCostsMap?.get(l.lineKey)?.totalAllocated ?? 0),
                        0,
                      ),
                    ),
                  )}
                </td>
              )}
              <td className="px-3 py-2 text-end font-mono font-bold text-foreground">
                {toSystemDigits(
                  money(
                    lines.reduce(
                      (s, l) =>
                        s +
                        Math.round((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * 100) /
                          100,
                      0,
                    ),
                  ),
                )}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

interface LandedShareCellProps {
  isRtl: boolean;
  index: number;
  alloc?: { allocatedPerUnit: number; totalAllocated: number; effectiveUnitCost: number };
  manual?: number;
  onChange: (value: number | null) => void;
}

/**
 * حقل حصة الصنف من التكاليف: يعرض التوزيع التلقائي، والكتابة فيه تثبّت حصة يدوية.
 * صف واحد بارتفاع بقية خلايا البند — لا شارة «تلقائي» ولا رقم تحت الحقل؛ تكلفة الوحدة
 * بعد التحميل في التلميح، وزر صغير بجانب الحقل يعيد الحصة اليدوية إلى التوزيع التلقائي.
 */
function LandedShareCell({ isRtl, index, alloc, manual, onChange }: LandedShareCellProps) {
  const isManual = manual !== undefined;
  const shown = isManual ? manual : Math.round((alloc?.totalAllocated ?? 0) * 100) / 100;
  const unitCostHint =
    alloc && alloc.allocatedPerUnit > 0
      ? `${isRtl ? "تكلفة الوحدة بعد التحميل" : "Unit cost after landed costs"}: ${toSystemDigits(
          money(alloc.effectiveUnitCost),
        )}`
      : undefined;
  return (
    <div className="flex min-w-24 items-center gap-1" title={unitCostHint}>
      <AmountInput
        min={0}
        showInWords={false}
        value={shown}
        onValueChange={(v) => {
          // إعادة تنسيق القيمة عند المغادرة لا تُعد تعديلاً يدوياً.
          if (!isManual && Math.abs((v ?? 0) - shown) < 0.005) return;
          onChange(v ?? 0);
        }}
        onFocus={(e) => e.currentTarget.select()}
        className={cn(
          "h-8 rounded-lg text-center [text-align:center]",
          isManual
            ? "border-amber-500/50 bg-amber-500/10 font-bold text-amber-800 dark:text-amber-200"
            : "border-dashed border-border/80 bg-surface-2/40 text-muted-foreground",
        )}
        containerClassName="flex-1 [&_input]:h-8 [&_input]:text-center"
        aria-label={
          isRtl
            ? `حصة البند ${index + 1} من التكاليف${isManual ? " (يدوية)" : " (تلقائية)"}`
            : `Line ${index + 1} cost share${isManual ? " (manual)" : " (auto)"}`
        }
      />
      {isManual && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onChange(null)}
          className="grid size-6 shrink-0 place-items-center rounded-full bg-amber-500/15 text-amber-700 transition hover:bg-amber-500/25 dark:text-amber-300"
          title={isRtl ? "العودة للتوزيع التلقائي" : "Back to automatic split"}
          aria-label={isRtl ? "العودة للتوزيع التلقائي" : "Back to automatic split"}
        >
          <RotateCcw className="size-3" />
        </button>
      )}
    </div>
  );
}
