import * as React from "react";
import { GripVertical, Package, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import {
  hasTrackedStock,
  lineUnitCost,
  type PosCartLine,
} from "@/components/sales/invoice-pos-types";
import { ItemRoleBadge } from "@/components/item-role-badge";
import {
  computeProfit,
  formatPct,
  profitTone,
  PROFIT_TONE_SURFACE,
  PROFIT_TONE_TEXT,
} from "@/lib/pricing/profit";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";

/**
 * InvoiceLinesGrid — جدول بنود المستند، لا بطاقات.
 *
 * الجدول هو الشكل الصحيح لمستند: الأعمدة ثابتة (البيان • الكمية • السعر •
 * الإجمالي)، فالعين تقارن بندًا ببند عموديًا، وتسلسل الأسطر يعكس ترتيب الطباعة.
 *
 * ════════════════════════════════════════════
 * المفاتيح (تُدار هنا لأنها داخل نطاق التنقل العام، فتمنعه من سحبها)
 * ════════════════════════════════════════════
 *   ↑ / ↓            التنقل بين البنود (الصف النشط)
 *   Enter            حفظ القيمة والانتقال للخلية التالية (وآخر سعر ينتقل لاختيار العميل)
 *   Shift+Enter      الرجوع للخلية السابقة
 *   Alt+↑ / Alt+↓    تحريك البند أعلى/أسفل في المستند
 *   Delete (فارغ)    حذف الصف النشط
 *
 * الإضافة التالية بعد آخر بند إجراء صريح من زر (+) أو البحث؛ Enter يكمل إلى
 * بيانات العميل بدلاً من اختيار أول نتيجة بحث بالخطأ.
 */

export interface UnitOption {
  id: string | null;
  label: string;
  factor: number;
}

export interface InvoiceLinesGridProps {
  lines: PosCartLine[];
  focusLineKey?: string | null;
  focusLineRequest?: number;
  isRtl: boolean;
  onUpdate: (index: number, patch: Partial<PosCartLine>) => void;
  /** وحدات البيع المتاحة للسطر (من `product.sale_uoms` + الأساسية). */
  unitOptionsFor?: (line: PosCartLine) => UnitOption[];
  /** تغيير وحدة السطر — الشاشة تعيد سعر الوحدة وتحدّث الكمية. */
  onUnitChange?: (index: number, uomId: string | null) => void;
  onRemove: (index: number) => void;
  onMove: (index: number, direction: -1 | 1) => void;
  onAppend: () => void;
  /** يُركّز البحث لإضافة بند أوّل عندما يكون المستند فارغًا. */
  onRequestAdd?: () => void;
  /**
   * Enter بعد آخر سعر: ينتقل إلى اختيار العميل بدل الرجوع لبحث المنتجات.
   */
  onExitForward?: () => void;
  /** عمود الربح — للمالك والمدير فقط (يتطلب تحميل التكلفة). */
  showProfit?: boolean;
}

interface CellHandle {
  row: number;
  field: "qty" | "price";
  el: HTMLInputElement | null;
}

interface InvoiceLineRowProps {
  line: PosCartLine;
  index: number;
  active: boolean;
  isRtl: boolean;
  showProfit: boolean;
  unitOptions: UnitOption[];
  registerCell: (row: number, field: "qty" | "price", el: HTMLInputElement | null) => void;
  onFocusRow: (index: number) => void;
  onUpdate: (index: number, patch: Partial<PosCartLine>) => void;
  onUnitChange?: (index: number, uomId: string | null) => void;
  onRemove: (index: number) => void;
  onCellKeyDown: (
    event: React.KeyboardEvent<HTMLInputElement>,
    row: number,
    field: "qty" | "price",
  ) => void;
}

const InvoiceLineRow = React.memo(function InvoiceLineRow({
  line,
  index,
  active,
  isRtl,
  showProfit,
  unitOptions,
  registerCell,
  onFocusRow,
  onUpdate,
  onUnitChange,
  onRemove,
  onCellKeyDown,
}: InvoiceLineRowProps) {
  const lineQty = Number(line.quantity) || 0;
  const lineAmount = lineQty * (Number(line.unitPrice) || 0);
  const unitCost = lineUnitCost(line);
  const lineProfit = unitCost == null ? null : computeProfit(lineAmount, unitCost * lineQty);
  const lineTone = profitTone(lineProfit?.marginPct ?? null);
  const qtyRef = React.useCallback(
    (el: HTMLInputElement | null) => registerCell(index, "qty", el),
    [registerCell, index],
  );
  const priceRef = React.useCallback(
    (el: HTMLInputElement | null) => registerCell(index, "price", el),
    [registerCell, index],
  );

  return (
    <tr
      onFocusCapture={() => onFocusRow(index)}
      className={cn("group transition-colors", active ? "bg-primary/5" : "hover:bg-muted/30")}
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
        <span className="block max-w-[34ch] truncate text-[13px] font-semibold text-foreground">
          {line.product.name}
        </span>
        <span className="mt-0.5 block">
          <ItemRoleBadge
            itemClass={line.product.item_class}
            itemNature={line.product.item_nature}
            inventoryPolicy={line.product.inventory_policy}
            isRtl={isRtl}
          />
        </span>
        {line.batchNumber && (
          <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground">
            {isRtl ? "دفعة" : "Batch"}: {line.batchNumber}
          </span>
        )}
        {unitCost != null && (
          <span className="mt-1 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded bg-muted/40 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <span>
              {isRtl ? "سعر الشراء" : "Purchase price"}:{" "}
              <span className="font-mono font-semibold text-foreground/80">{money(unitCost)}</span>
            </span>
            {showProfit && lineQty > 0 && Number(line.unitPrice) > 0 && (
              <span className={cn("font-semibold", PROFIT_TONE_TEXT[lineTone])}>
                {isRtl ? "ربح الوحدة" : "Unit profit"}:{" "}
                <span className="font-mono">{money(Number(line.unitPrice) - unitCost)}</span>
              </span>
            )}
          </span>
        )}
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
          {(line.product.sku || line.product.barcode) && (
            <span className="font-mono">{line.product.sku || line.product.barcode}</span>
          )}
          {line.spec && (
            <span className="rounded border border-primary/20 bg-primary/[0.07] px-1 text-[9px] font-semibold text-primary">
              {isRtl ? "مواصفات" : "Spec"}
            </span>
          )}
          {(() => {
            if (!hasTrackedStock(line.product)) return null;
            const factor = line.uomFactor ?? 1;
            if ((Number(line.quantity) || 0) * factor <= Number(line.product.on_hand)) return null;
            const available = line.product.on_hand / Math.max(factor, 1e-9);
            return (
              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                {isRtl
                  ? `يتجاوز المتاح ${toSystemDigits(String(Math.round(available * 100) / 100))} ${line.uomLabel || ""}`
                  : `over stock ${toSystemDigits(String(Math.round(available * 100) / 100))} ${line.uomLabel || ""}`}
              </span>
            );
          })()}
        </span>
      </td>

      <td className="px-2 py-2 align-middle text-center">
        {unitOptions.length > 1 && onUnitChange ? (
          <select
            value={line.uomId ?? unitOptions[0]?.id ?? ""}
            onChange={(e) => onUnitChange(index, e.target.value || null)}
            onKeyDown={(e) => handleLineCellNavigation(e)}
            {...lineCellProps(index, "unit")}
            data-form-nav
            aria-label={isRtl ? `وحدة البند ${index + 1}` : `Unit of line ${index + 1}`}
            className="h-8 w-full min-w-20 rounded-lg border border-border/70 bg-surface px-1 text-center text-[11px] font-semibold text-foreground outline-none transition focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
          >
            {unitOptions.map((unit) => (
              <option key={unit.id ?? "base"} value={unit.id ?? ""}>
                {unit.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="inline-block rounded-md border border-border/60 bg-surface-2/60 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {line.uomLabel || line.product.base_unit_label || "—"}
          </span>
        )}
      </td>

      <td className="px-2 py-2 align-middle">
        <div className="min-w-24">
          <QuantityInput
            ref={qtyRef}
            decimals={Math.min(6, (String(line.quantityStep ?? 0.001).split(".")[1] ?? "").length)}
            min={0}
            value={line.quantity === "" ? null : Number(line.quantity)}
            onValueChange={(v) => onUpdate(index, { quantity: v == null ? "" : String(v) })}
            onFocus={(e) => {
              onFocusRow(index);
              e.currentTarget.select();
            }}
            onKeyDown={(e) => onCellKeyDown(e, index, "qty")}
            {...lineCellProps(index, "qty")}
            className="h-8 rounded-lg border-border/70 bg-surface px-2 text-center [text-align:center] [direction:ltr]"
            containerClassName="[&_input]:h-8 [&_input]:text-center"
            aria-label={isRtl ? `كمية البند ${index + 1}` : `Quantity of line ${index + 1}`}
          />
        </div>
      </td>

      <td className="px-2 py-2 align-middle">
        <div className="min-w-24">
          <AmountInput
            ref={priceRef}
            min={0}
            showInWords={false}
            value={line.unitPrice === "" ? null : Number(line.unitPrice)}
            onValueChange={(v) => onUpdate(index, { unitPrice: v == null ? "" : String(v) })}
            onFocus={(e) => {
              onFocusRow(index);
              e.currentTarget.select();
            }}
            onKeyDown={(e) => onCellKeyDown(e, index, "price")}
            {...lineCellProps(index, "price")}
            className="h-8 rounded-lg border-border/70 bg-surface text-center [text-align:center]"
            containerClassName="[&_input]:h-8 [&_input]:text-center"
            aria-label={isRtl ? `سعر البند ${index + 1}` : `Price of line ${index + 1}`}
          />
        </div>
        <span className="sr-only">
          {isRtl
            ? "Enter: التالي · Alt+السهمين: تحريك البند · حذف: إزالة"
            : "Enter: next · Alt+arrows: move · Delete: remove"}
        </span>
      </td>

      <td className="px-3 py-2 align-middle text-end">
        <span className="font-mono text-[13px] font-bold tabular-nums text-foreground">
          {toSystemDigits(money(lineAmount))}
        </span>
      </td>

      {showProfit && (
        <td className="px-2 py-2 align-middle text-center">
          {lineProfit && lineAmount > 0 ? (
            <span
              className={cn(
                "inline-flex min-w-20 flex-col items-center rounded-lg border px-1.5 py-0.5 leading-tight",
                PROFIT_TONE_SURFACE[lineTone],
              )}
              title={
                isRtl
                  ? `التكلفة ${money(lineProfit.cost)} — هامش ${formatPct(lineProfit.marginPct)}`
                  : `Cost ${money(lineProfit.cost)} — margin ${formatPct(lineProfit.marginPct)}`
              }
            >
              <span
                className={cn(
                  "font-mono text-[12px] font-bold tabular-nums",
                  PROFIT_TONE_TEXT[lineTone],
                )}
              >
                {toSystemDigits(money(lineProfit.profit))}
              </span>
              <span
                className={cn("font-mono text-[9px] font-semibold", PROFIT_TONE_TEXT[lineTone])}
              >
                {toSystemDigits(formatPct(lineProfit.marginPct))}
              </span>
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground/60">—</span>
          )}
        </td>
      )}

      <td className="px-2 py-2 text-center align-middle">
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onRemove(index)}
          title={isRtl ? "حذف البند" : "Remove line"}
          aria-label={isRtl ? `حذف البند ${index + 1}` : `Remove line ${index + 1}`}
          className="grid size-7 place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
        >
          <Trash2 className="size-3.5" />
        </button>
      </td>
    </tr>
  );
});

const EMPTY_UNIT_OPTIONS: UnitOption[] = [];

export function InvoiceLinesGrid({
  lines,
  focusLineKey,
  focusLineRequest = 0,
  isRtl,
  onUpdate,
  unitOptionsFor,
  onUnitChange,
  onRemove,
  onMove,
  onAppend,
  onRequestAdd,
  onExitForward,
  showProfit = false,
}: InvoiceLinesGridProps) {
  const cellRefs = React.useRef<Map<string, CellHandle>>(new Map());
  const gridRef = React.useRef<HTMLDivElement>(null);
  const handledFocusRequestRef = React.useRef(0);
  const [activeRow, setActiveRow] = React.useState<number | null>(null);
  const linesLengthRef = React.useRef(lines.length);
  linesLengthRef.current = lines.length;
  const callbacksRef = React.useRef({ onMove, onRemove, onRequestAdd, onExitForward });
  callbacksRef.current = { onMove, onRemove, onRequestAdd, onExitForward };

  const registerCell = React.useCallback(
    (row: number, field: "qty" | "price", el: HTMLInputElement | null) => {
      const key = `${row}:${field}`;
      if (el) cellRefs.current.set(key, { row, field, el });
      else cellRefs.current.delete(key);
    },
    [],
  );

  const focusCell = React.useCallback((row: number, field: "qty" | "price") => {
    const handle = cellRefs.current.get(`${row}:${field}`);
    if (!handle?.el) return;
    handle.el.focus();
    try {
      handle.el.select();
    } catch {
      /* بعض عناصر الإدخال لا تدعم التحديد */
    }
    setActiveRow(row);
  }, []);

  React.useEffect(() => {
    if (!focusLineKey || focusLineRequest <= handledFocusRequestRef.current) return;
    handledFocusRequestRef.current = focusLineRequest;
    const row = lines.findIndex((line) => line.key === focusLineKey);
    if (row < 0) return;
    requestAnimationFrame(() => {
      // يبدأ السطر الجديد من الوحدة إن كان للصنف أكثر من وحدة.
      if (focusLineRowStart(gridRef.current, row)) setActiveRow(row);
      else focusCell(row, "qty");
    });
  }, [focusLineKey, focusLineRequest, lines, focusCell]);

  /** Enter داخل خلية: التالي منطقيًا (كمية ← سعر ← السطر التالي أو بند جديد). */
  const handleAdvance = React.useCallback(
    (row: number, field: "qty" | "price", backwards: boolean) => {
      if (!backwards) {
        if (field === "qty") return focusCell(row, "price");
        if (field === "price") {
          if (row < linesLengthRef.current - 1) return focusCell(row + 1, "qty");
          if (callbacksRef.current.onExitForward) return callbacksRef.current.onExitForward();
          if (callbacksRef.current.onRequestAdd) return callbacksRef.current.onRequestAdd();
        }
      } else {
        if (field === "price") return focusCell(row, "qty");
        if (field === "qty" && row > 0) return focusCell(row - 1, "price");
      }
    },
    [focusCell],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>, row: number, field: "qty" | "price") => {
      const { key, altKey, shiftKey } = event;
      const totalRows = linesLengthRef.current;

      // الوحدة ← الكمية ← السعر، ورجوعًا بـ Shift+Enter أو الأسهم الأفقية.
      if (handleLineCellNavigation(event)) {
        const r = Number(event.currentTarget.getAttribute("data-line-row"));
        if (Number.isFinite(r)) setActiveRow(r);
        return;
      }

      if (key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        handleAdvance(row, field, shiftKey);
        return;
      }

      if (altKey && (key === "ArrowUp" || key === "ArrowDown")) {
        event.preventDefault();
        event.stopPropagation();
        const direction = key === "ArrowUp" ? -1 : 1;
        const next = row + direction;
        if (next < 0 || next >= totalRows) return;
        callbacksRef.current.onMove(row, direction);
        // التركيز يتبع الصف بعد إعادة الترتيب
        requestAnimationFrame(() => focusCell(next, field));
        return;
      }

      if ((key === "ArrowDown" || key === "ArrowUp") && !altKey) {
        event.preventDefault();
        event.stopPropagation();
        const next = key === "ArrowDown" ? row + 1 : row - 1;
        if (next >= 0 && next < totalRows) focusCell(next, field);
        return;
      }

      if (key === "Backspace" || key === "Delete") {
        const empty = (event.currentTarget.value ?? "").trim() === "";
        if (empty && totalRows > 0 && !event.currentTarget.selectionStart) {
          event.preventDefault();
          event.stopPropagation();
          callbacksRef.current.onRemove(row);
          const fallback = row > 0 ? row - 1 : 0;
          requestAnimationFrame(() => {
            if (totalRows > 1) focusCell(Math.min(fallback, totalRows - 2), field);
            else callbacksRef.current.onRequestAdd?.();
          });
        }
      }
    },
    [focusCell, handleAdvance],
  );

  const totals = React.useMemo(() => {
    let qty = 0;
    let amount = 0;
    let costedAmount = 0;
    let cost = 0;
    let uncosted = 0;
    const units = new Set<string>();
    for (const line of lines) {
      const lineQty = Number(line.quantity) || 0;
      const price = Number(line.unitPrice) || 0;
      qty += lineQty;
      amount += lineQty * price;
      const unitCost = lineUnitCost(line);
      if (unitCost == null) uncosted += 1;
      else {
        costedAmount += lineQty * price;
        cost += lineQty * unitCost;
      }
      units.add(line.uomLabel || line.product.default_unit_label || "");
    }
    return { qty, amount, units, profit: computeProfit(costedAmount, cost), uncosted };
  }, [lines]);

  if (lines.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/80 bg-surface/40">
        <button
          type="button"
          onClick={onRequestAdd}
          className="flex w-full flex-col items-center justify-center gap-1.5 rounded-xl px-4 py-10 text-center transition hover:bg-surface/70"
        >
          <span className="grid size-11 place-items-center rounded-2xl border border-border/70 bg-surface text-muted-foreground">
            <Package className="size-5" />
          </span>
          <span className="text-sm font-semibold text-foreground">
            {isRtl ? "لا توجد بنود بعد" : "No lines yet"}
          </span>
          <span className="max-w-xs text-[11px] leading-relaxed text-muted-foreground">
            {isRtl
              ? "ابدأ الكتابة في حقل البحث أعلاه — الأسهم ↑/↓ للتنقل، و Enter لإضافة البند."
              : "Start typing in the search field above — ↑/↓ to move, Enter to add."}
          </span>
        </button>
      </div>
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
        <table
          className={cn(
            "w-full border-collapse text-right text-xs",
            showProfit ? "min-w-[720px]" : "min-w-[620px]",
          )}
        >
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5 text-start">
                {isRtl ? "الصنف والبيان" : "Item & Details"}
              </th>
              <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "الوحدة" : "Unit"}</th>
              <th className="w-28 px-2 py-2.5 text-center">{isRtl ? "الكمية" : "Quantity"}</th>
              <th className="w-32 px-2 py-2.5 text-center">{isRtl ? "سعر البيع" : "Sale Price"}</th>
              <th className="w-32 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
              {showProfit && (
                <th className="w-28 px-2 py-2.5 text-center">
                  {isRtl ? "الربح / الهامش" : "Profit / Margin"}
                </th>
              )}
              <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {lines.map((line, index) => (
              <InvoiceLineRow
                key={line.key ?? `${line.product.id}-${index}`}
                line={line}
                index={index}
                active={activeRow === index}
                isRtl={isRtl}
                showProfit={showProfit}
                unitOptions={unitOptionsFor?.(line) ?? EMPTY_UNIT_OPTIONS}
                registerCell={registerCell}
                onFocusRow={setActiveRow}
                onUpdate={onUpdate}
                onUnitChange={onUnitChange}
                onRemove={onRemove}
                onCellKeyDown={handleKeyDown}
              />
            ))}
          </tbody>
          <tfoot className="sticky bottom-0 z-10 bg-muted">
            <tr className="border-t border-border/70 text-xs">
              <td />
              <td className="px-3 py-2 font-semibold text-muted-foreground">
                {isRtl
                  ? `إجمالي ${toSystemDigits(lines.length)} بند`
                  : `${toSystemDigits(lines.length)} line(s)`}
              </td>
              <td className="px-1 py-2 text-center text-[10px] font-semibold text-muted-foreground">
                {totals.units.size === 1 ? [...totals.units][0] : isRtl ? "مختلطة" : "mixed"}
              </td>
              <td className="px-2 py-2 text-center font-mono font-semibold text-foreground">
                {totals.units.size <= 1
                  ? toSystemDigits(String(Math.round(totals.qty * 1000) / 1000))
                  : "—"}
              </td>
              <td />
              <td className="px-3 py-2 text-end font-mono text-sm font-black text-foreground">
                {toSystemDigits(money(totals.amount))}
              </td>
              {showProfit && (
                <td className="px-2 py-2 text-center">
                  {totals.profit.revenue > 0 ? (
                    <span className="flex flex-col items-center leading-tight">
                      <span
                        className={cn(
                          "font-mono text-sm font-black tabular-nums",
                          PROFIT_TONE_TEXT[profitTone(totals.profit.marginPct)],
                        )}
                      >
                        {toSystemDigits(money(totals.profit.profit))}
                      </span>
                      <span
                        className={cn(
                          "font-mono text-[9px] font-semibold",
                          PROFIT_TONE_TEXT[profitTone(totals.profit.marginPct)],
                        )}
                      >
                        {toSystemDigits(formatPct(totals.profit.marginPct))}
                      </span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground/60">—</span>
                  )}
                </td>
              )}
              <td>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={onAppend}
                  title={isRtl ? "بند جديد (F2)" : "New line (F2)"}
                  aria-label={isRtl ? "بند جديد" : "New line"}
                  className="grid size-7 place-items-center rounded-lg text-primary transition hover:bg-primary/10"
                >
                  +
                </button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
