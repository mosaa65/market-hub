/**
 * ProductionLinesGrid — جدول بنود تشغيلة الإنتاج (المواد المصروفة / النواتج المستلمة)
 * بنفس التصميم الموحّد لبنود فاتورة المبيعات والمشتريات والرصيد الافتتاحي والتسوية.
 *
 * الأعمدة: م · الصنف والبيان · الوحدة · الكمية · [الدفعة] · تكلفة الوحدة · الإجمالي · حذف
 * على الشاشات الصغيرة تتحول البنود إلى بطاقات مدمجة بنفس المعلومات.
 *
 * المفاتيح موحّدة عبر `line-grid-navigation`: الوحدة ← الكمية ← الدفعة، Enter للتالي،
 * Shift+Enter للسابق، وبعد آخر خلية ينتقل التركيز إلى القسم التالي (onExitForward).
 */
import * as React from "react";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import { GripVertical, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { ItemRoleBadge } from "@/components/item-role-badge";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";

export interface ProductionGridUnit {
  id: string;
  label: string;
  factor: number;
  isBase: boolean;
}

export interface ProductionGridBatchOption {
  id: string;
  label: string;
}

export interface ProductionGridLine {
  /** فهرس السطر في حالة الشاشة (قد يختلف عن ترتيب العرض). */
  index: number;
  key: string;
  name: string;
  sku: string | null;
  itemClass: string | null;
  itemNature: string | null;
  inventoryPolicy: string | null;
  quantity: string;
  uomId: string;
  units: ProductionGridUnit[];
  /** الرصيد المتاح بوحدة الأساس (للمواد المصروفة فقط). */
  available?: number | null;
  baseUnitLabel?: string;
  /** تكلفة الوحدة بالوحدة المختارة (متوسط مرجح تقديري). */
  unitCost?: number | null;
  /**
   * قيمة/سعر الوحدة القابل للتعديل (للنواتج): تُستخدم لتوزيع تكلفة التشغيلة
   * بالقيمة النسبية. القيمة النصية تُمرَّر كما هي حتى لا تقفز أثناء الكتابة.
   */
  priceValue?: string;
  /** إجمالي تقديري لنصيب هذا الناتج من تكلفة التشغيلة (للنواتج). */
  allocatedPreview?: number | null;
  /** شارة صغيرة إضافية (مثلاً: وزن العبوة). */
  hint?: string | null;
  /** تتبع بالدفعات. */
  batchMode?: "pick" | "create" | null;
  batchId?: string;
  batchOptions?: ProductionGridBatchOption[];
  batchNumber?: string;
  expiryDate?: string;
}

export interface ProductionLinesGridProps {
  kind: "material" | "output";
  lines: ProductionGridLine[];
  isRtl?: boolean;
  focusLineKey?: string | null;
  focusLineRequest?: number;
  showCost?: boolean;
  /**
   * جعل عمود «القيمة/السعر» قابلًا للكتابة (للنواتج): يرسم حقل إدخال مكان
   * تكلفة الوحدة المعروضة بالقراءة فقط. يحتاج onPriceChange.
   */
  priceEditable?: boolean;
  priceLabel?: string;
  onPriceChange?: (index: number, value: string) => void;
  onQuantityChange: (index: number, quantity: string) => void;
  onUnitChange: (index: number, uomId: string) => void;
  onBatchChange?: (index: number, batchId: string) => void;
  onBatchNumberChange?: (index: number, batchNumber: string) => void;
  onExpiryChange?: (index: number, expiry: string) => void;
  onRemove: (index: number) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
  emptyTitle?: string;
  emptyHint?: string;
}

const fmtQty = (value: number) => toSystemDigits(String(Math.round(value * 1000) / 1000));

function lineFactor(line: ProductionGridLine) {
  const unit = line.units.find((u) => u.id === line.uomId) ?? line.units.find((u) => u.isBase);
  return Number(unit?.factor ?? 1) || 1;
}

function unitLabelOf(line: ProductionGridLine) {
  const unit =
    line.units.find((u) => u.id === line.uomId) ??
    line.units.find((u) => u.isBase) ??
    line.units[0];
  return unit?.label ?? line.baseUnitLabel ?? "—";
}

function overStock(line: ProductionGridLine) {
  if (line.available == null) return false;
  const qty = Number(line.quantity) || 0;
  return qty * lineFactor(line) > Number(line.available) + 0.0005;
}

const cellInputClass =
  "h-8 rounded-lg border-border/70 bg-surface px-2 text-center [text-align:center] [direction:ltr]";
const selectClass =
  "h-8 w-full min-w-20 rounded-lg border border-border/70 bg-surface px-1 text-center text-[11px] font-semibold text-foreground outline-none transition focus:border-primary/60 focus:ring-2 focus:ring-primary/15";

function UnitCell({
  line,
  row,
  isRtl,
  onUnitChange,
  onKeyDown,
}: {
  line: ProductionGridLine;
  row: number;
  isRtl: boolean;
  onUnitChange: (index: number, uomId: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}) {
  const current = line.uomId || line.units.find((u) => u.isBase)?.id || line.units[0]?.id || "";
  if (line.units.length > 1) {
    return (
      <select
        value={current}
        onChange={(e) => onUnitChange(line.index, e.target.value)}
        onKeyDown={onKeyDown}
        {...lineCellProps(row, "unit")}
        aria-label={isRtl ? `وحدة البند ${row + 1}` : `Unit of line ${row + 1}`}
        className={selectClass}
      >
        {line.units.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unit.label}
            {unit.isBase ? "" : ` × ${toSystemDigits(String(unit.factor))}`}
          </option>
        ))}
      </select>
    );
  }
  return (
    <span className="inline-block rounded-md border border-border/60 bg-surface-2/60 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
      {unitLabelOf(line)}
    </span>
  );
}

function BatchCell({
  line,
  row,
  isRtl,
  compact,
  onBatchChange,
  onBatchNumberChange,
  onExpiryChange,
  onKeyDown,
}: {
  line: ProductionGridLine;
  row: number;
  isRtl: boolean;
  compact?: boolean;
  onBatchChange?: (index: number, batchId: string) => void;
  onBatchNumberChange?: (index: number, batchNumber: string) => void;
  onExpiryChange?: (index: number, expiry: string) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}) {
  if (line.batchMode === "pick") {
    return (
      <select
        value={line.batchId ?? ""}
        onChange={(e) => onBatchChange?.(line.index, e.target.value)}
        onKeyDown={onKeyDown}
        {...lineCellProps(row, "amount")}
        aria-label={isRtl ? `دفعة البند ${row + 1}` : `Batch of line ${row + 1}`}
        className={selectClass}
      >
        <option value="">{isRtl ? "تلقائي حسب السياسة" : "Auto (policy)"}</option>
        {(line.batchOptions ?? []).map((batch) => (
          <option key={batch.id} value={batch.id}>
            {batch.label}
          </option>
        ))}
      </select>
    );
  }
  if (line.batchMode === "create") {
    return (
      <div className={cn("grid gap-1", compact ? "grid-cols-2" : "grid-cols-1")}>
        <input
          value={line.batchNumber ?? ""}
          onChange={(e) => onBatchNumberChange?.(line.index, e.target.value)}
          onKeyDown={onKeyDown}
          {...lineCellProps(row, "amount")}
          placeholder={isRtl ? "رقم الدفعة (تلقائي)" : "Batch no. (auto)"}
          aria-label={isRtl ? `رقم دفعة البند ${row + 1}` : `Batch number of line ${row + 1}`}
          className="h-8 w-full rounded-lg border border-border/70 bg-surface px-2 text-[11px] outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
        />
        <input
          type="date"
          value={line.expiryDate ?? ""}
          onChange={(e) => onExpiryChange?.(line.index, e.target.value)}
          onKeyDown={onKeyDown}
          {...lineCellProps(row, "amount")}
          aria-label={isRtl ? `تاريخ انتهاء البند ${row + 1}` : `Expiry of line ${row + 1}`}
          className="h-8 w-full rounded-lg border border-border/70 bg-surface px-2 text-[11px] outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/15"
        />
      </div>
    );
  }
  return <span className="text-[10px] text-muted-foreground/60">—</span>;
}

export function ProductionLinesGrid({
  kind,
  lines,
  isRtl = true,
  focusLineKey,
  focusLineRequest = 0,
  showCost = kind === "material",
  priceEditable = false,
  priceLabel,
  onPriceChange,
  onQuantityChange,
  onUnitChange,
  onBatchChange,
  onBatchNumberChange,
  onExpiryChange,
  onRemove,
  onRequestAdd,
  onExitForward,
  emptyTitle,
  emptyHint,
}: ProductionLinesGridProps) {
  const gridRef = React.useRef<HTMLDivElement>(null);
  const handledFocusRequestRef = React.useRef(0);
  const [activeRow, setActiveRow] = React.useState<number | null>(null);
  const callbacksRef = React.useRef({ onExitForward, onRemove, onRequestAdd });
  callbacksRef.current = { onExitForward, onRemove, onRequestAdd };
  const hasBatchColumn = lines.some((line) => line.batchMode);

  React.useEffect(() => {
    if (!focusLineKey || focusLineRequest <= handledFocusRequestRef.current) return;
    handledFocusRequestRef.current = focusLineRequest;
    const row = lines.findIndex((line) => line.key === focusLineKey);
    if (row < 0) return;
    requestAnimationFrame(() => {
      if (focusLineRowStart(gridRef.current, row)) setActiveRow(row);
    });
  }, [focusLineKey, focusLineRequest, lines]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (handleLineCellNavigation(event)) {
      const r = Number(event.currentTarget.getAttribute("data-line-row"));
      if (Number.isFinite(r)) setActiveRow(r);
      return;
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      // آخر خلية في الجدول: إلى القسم التالي.
      event.preventDefault();
      event.stopPropagation();
      callbacksRef.current.onExitForward?.();
    }
  }, []);

  const totals = React.useMemo(() => {
    let amount = 0;
    let qty = 0;
    const units = new Set<string>();
    for (const line of lines) {
      const q = Number(line.quantity) || 0;
      qty += q;
      amount += q * (Number(line.unitCost) || 0);
      units.add(unitLabelOf(line));
    }
    return { amount, qty, units };
  }, [lines]);

  if (lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl={isRtl}
        onRequestAdd={onRequestAdd}
        title={emptyTitle}
        hint={emptyHint}
        shortcut={null}
      />
    );
  }

  const stockChip = (line: ProductionGridLine) => {
    if (line.available == null) return null;
    const over = overStock(line);
    return (
      <span
        className={cn(
          "rounded border px-1 text-[9px] font-semibold tabular-nums",
          over
            ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "border-border/60 bg-surface-2 text-muted-foreground",
        )}
      >
        {over
          ? isRtl
            ? `يتجاوز المتاح ${fmtQty(Number(line.available))} ${line.baseUnitLabel ?? ""}`
            : `over stock ${fmtQty(Number(line.available))}`
          : isRtl
            ? `المتاح ${fmtQty(Number(line.available))} ${line.baseUnitLabel ?? ""}`
            : `stock ${fmtQty(Number(line.available))}`}
      </span>
    );
  };

  return (
    <div ref={gridRef} data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }}>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div className="relative hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-right text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">م</th>
                <th className="px-3 py-2.5 text-start">
                  {isRtl ? "الصنف والبيان" : "Item & Details"}
                </th>
                <th className="w-28 px-2 py-2.5 text-center">{isRtl ? "الوحدة" : "Unit"}</th>
                <th className="w-28 px-2 py-2.5 text-center">
                  {kind === "material"
                    ? isRtl
                      ? "الكمية المصروفة"
                      : "Issued qty"
                    : isRtl
                      ? "الكمية الناتجة"
                      : "Output qty"}
                </th>
                {hasBatchColumn && (
                  <th className="w-40 px-2 py-2.5 text-center">{isRtl ? "الدفعة" : "Batch"}</th>
                )}
                {showCost && (
                  <>
                    <th className="w-28 px-2 py-2.5 text-center">
                      {priceLabel ?? (isRtl ? "تكلفة الوحدة" : "Unit cost")}
                    </th>
                    <th className="w-28 px-3 py-2.5 text-end">{isRtl ? "الإجمالي" : "Total"}</th>
                  </>
                )}
                <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {lines.map((line, row) => {
                const lineTotal = (Number(line.quantity) || 0) * (Number(line.unitCost) || 0);
                return (
                  <tr
                    key={line.key}
                    onFocusCapture={() => setActiveRow(row)}
                    className={cn(
                      "group transition-colors",
                      activeRow === row ? "bg-primary/5" : "hover:bg-muted/30",
                    )}
                  >
                    <td className="px-2 py-2 text-center align-middle font-mono text-[11px] text-muted-foreground">
                      <div className="flex items-center justify-center gap-1">
                        <span className="opacity-0 transition group-hover:opacity-100">
                          <GripVertical className="size-3 text-muted-foreground/60" />
                        </span>
                        <span>{toSystemDigits(row + 1)}</span>
                      </div>
                    </td>

                    <td className="px-3 py-2 align-middle">
                      <span className="block max-w-[34ch] truncate text-[13px] font-semibold text-foreground">
                        {line.name}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                        <ItemRoleBadge
                          itemClass={line.itemClass}
                          itemNature={line.itemNature}
                          inventoryPolicy={line.inventoryPolicy}
                          isRtl={isRtl}
                        />
                        {line.sku && <span className="font-mono">{line.sku}</span>}
                        {stockChip(line)}
                        {line.hint && (
                          <span className="rounded border border-border/60 bg-surface-2 px-1 text-[9px] font-semibold text-foreground/80">
                            {line.hint}
                          </span>
                        )}
                      </span>
                    </td>

                    <td className="px-2 py-2 text-center align-middle">
                      <UnitCell
                        line={line}
                        row={row}
                        isRtl={isRtl}
                        onUnitChange={onUnitChange}
                        onKeyDown={handleKeyDown}
                      />
                    </td>

                    <td className="px-2 py-2 align-middle">
                      <div className="min-w-24">
                        <QuantityInput
                          decimals={3}
                          min={0}
                          value={line.quantity === "" ? null : Number(line.quantity)}
                          onValueChange={(v) =>
                            onQuantityChange(line.index, v == null ? "" : String(v))
                          }
                          onFocus={(e) => {
                            setActiveRow(row);
                            e.currentTarget.select();
                          }}
                          onKeyDown={handleKeyDown}
                          {...lineCellProps(row, "qty")}
                          placeholder="0"
                          className={cn(
                            cellInputClass,
                            overStock(line) && "border-amber-500/60 text-amber-700",
                          )}
                          containerClassName="[&_input]:h-8 [&_input]:text-center"
                          aria-label={
                            isRtl ? `كمية البند ${row + 1}` : `Quantity of line ${row + 1}`
                          }
                        />
                      </div>
                    </td>

                    {hasBatchColumn && (
                      <td className="px-2 py-2 text-center align-middle">
                        <BatchCell
                          line={line}
                          row={row}
                          isRtl={isRtl}
                          onBatchChange={onBatchChange}
                          onBatchNumberChange={onBatchNumberChange}
                          onExpiryChange={onExpiryChange}
                          onKeyDown={handleKeyDown}
                        />
                      </td>
                    )}

                    {showCost && (
                      <>
                        <td className="px-2 py-2 text-center align-middle">
                          {priceEditable ? (
                            <div className="min-w-24" title={priceLabel}>
                              <input
                                inputMode="decimal"
                                value={line.priceValue ?? ""}
                                onChange={(e) =>
                                  onPriceChange?.(
                                    line.index,
                                    e.target.value.replace(/[^0-9.]/g, ""),
                                  )
                                }
                                onKeyDown={handleKeyDown}
                                {...lineCellProps(row, "amount")}
                                placeholder={isRtl ? "توزيع بالقيمة" : "Value"}
                                aria-label={
                                  isRtl
                                    ? `سعر التوزيع للبند ${row + 1}`
                                    : `Allocation price line ${row + 1}`
                                }
                                className={cn(cellInputClass, "w-full")}
                              />
                              <span className="mt-0.5 block text-[9px] text-muted-foreground">
                                {line.priceValue === ""
                                  ? isRtl
                                    ? "تلقائي بالوزن"
                                    : "Auto by weight"
                                  : isRtl
                                    ? "للتو"
                                    : "value"}
                              </span>
                            </div>
                          ) : (
                            <>
                              <span className="font-mono text-xs font-semibold tabular-nums text-foreground/85">
                                {toSystemDigits(money(Number(line.unitCost) || 0))}
                              </span>
                              <span className="block text-[9px] text-muted-foreground">
                                {isRtl ? "متوسط مرجح" : "Weighted avg."}
                              </span>
                            </>
                          )}
                        </td>
                        <td className="px-3 py-2 text-end align-middle">
                          <span className="font-mono text-[13px] font-bold tabular-nums text-foreground">
                            {toSystemDigits(money(lineTotal))}
                          </span>
                          {line.allocatedPreview != null && (
                            <span className="block text-[9px] text-muted-foreground">
                              {isRtl
                                ? `نصيب تقديري ${money(Number(line.allocatedPreview))}`
                                : `est. ${money(Number(line.allocatedPreview))}`}
                            </span>
                          )}
                        </td>
                      </>
                    )}

                    <td className="px-2 py-2 text-center align-middle">
                      <button
                        type="button"
                        tabIndex={-1}
                        onClick={() => onRemove(line.index)}
                        title={isRtl ? "حذف البند" : "Remove line"}
                        aria-label={isRtl ? `حذف البند ${row + 1}` : `Remove line ${row + 1}`}
                        className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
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
                    ? `إجمالي ${toSystemDigits(lines.length)} بند`
                    : `${toSystemDigits(lines.length)} line(s)`}
                </td>
                <td className="px-1 py-2 text-center text-[10px] font-semibold text-muted-foreground">
                  {totals.units.size === 1 ? [...totals.units][0] : isRtl ? "مختلطة" : "mixed"}
                </td>
                <td className="px-2 py-2 text-center font-mono font-semibold text-foreground">
                  {totals.units.size <= 1 ? fmtQty(totals.qty) : "—"}
                </td>
                {hasBatchColumn && <td />}
                {showCost && (
                  <>
                    <td />
                    <td className="px-3 py-2 text-end font-mono text-sm font-black text-foreground">
                      {toSystemDigits(money(totals.amount))}
                    </td>
                  </>
                )}
                <td>
                  {onRequestAdd && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={onRequestAdd}
                      title={isRtl ? "بند جديد" : "New line"}
                      aria-label={isRtl ? "بند جديد" : "New line"}
                      className="grid size-7 place-items-center rounded-lg text-primary transition hover:bg-primary/10"
                    >
                      +
                    </button>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* بطاقات مدمجة — الجوال */}
      <div className="space-y-2 md:hidden">
        {lines.map((line, row) => {
          const lineTotal = (Number(line.quantity) || 0) * (Number(line.unitCost) || 0);
          return (
            <div
              key={line.key}
              className="rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-muted font-mono text-[10px] font-bold text-muted-foreground">
                    {toSystemDigits(row + 1)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-foreground">
                      {line.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                      <ItemRoleBadge
                        itemClass={line.itemClass}
                        itemNature={line.itemNature}
                        inventoryPolicy={line.inventoryPolicy}
                        isRtl={isRtl}
                      />
                      {line.sku && <span className="font-mono">{line.sku}</span>}
                      {stockChip(line)}
                      {line.hint && <span>{line.hint}</span>}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(line.index)}
                  aria-label={isRtl ? `حذف البند ${row + 1}` : `Remove line ${row + 1}`}
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>

              <div className="mt-2 grid grid-cols-[1fr_1.3fr_1fr] items-center gap-1.5">
                <div className="text-center">
                  <UnitCell
                    line={line}
                    row={row}
                    isRtl={isRtl}
                    onUnitChange={onUnitChange}
                    onKeyDown={handleKeyDown}
                  />
                </div>
                <QuantityInput
                  decimals={3}
                  min={0}
                  value={line.quantity === "" ? null : Number(line.quantity)}
                  onValueChange={(v) => onQuantityChange(line.index, v == null ? "" : String(v))}
                  onKeyDown={handleKeyDown}
                  {...lineCellProps(row, "qty")}
                  placeholder={isRtl ? "الكمية" : "Qty"}
                  className="h-8 rounded-lg border-primary/30 bg-surface px-1 text-center text-xs font-bold [direction:ltr]"
                  containerClassName="min-w-0 w-full [&_input]:h-8 [&_input]:text-center"
                  aria-label={isRtl ? `كمية البند ${row + 1}` : `Quantity of line ${row + 1}`}
                />
                <div className="rounded-lg bg-muted/25 px-1.5 py-1 text-center">
                  {showCost ? (
                    <>
                      <span className="block text-[9px] font-semibold text-muted-foreground">
                        {isRtl ? "الإجمالي" : "Total"}
                      </span>
                      <span className="font-mono text-xs font-black tabular-nums text-foreground">
                        {toSystemDigits(money(lineTotal))}
                      </span>
                    </>
                  ) : (
                    <span className="text-[10px] font-semibold text-muted-foreground">
                      {unitLabelOf(line)}
                    </span>
                  )}
                </div>
              </div>
              {line.batchMode && (
                <div className="mt-1.5">
                  <BatchCell
                    line={line}
                    row={row}
                    isRtl={isRtl}
                    compact
                    onBatchChange={onBatchChange}
                    onBatchNumberChange={onBatchNumberChange}
                    onExpiryChange={onExpiryChange}
                    onKeyDown={handleKeyDown}
                  />
                </div>
              )}
              {showCost && priceEditable && (
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    {priceLabel ?? (isRtl ? "سعر التوزيع" : "Allocation price")}
                  </span>
                  <input
                    inputMode="decimal"
                    value={line.priceValue ?? ""}
                    onChange={(e) =>
                      onPriceChange?.(line.index, e.target.value.replace(/[^0-9.]/g, ""))
                    }
                    onKeyDown={handleKeyDown}
                    {...lineCellProps(row, "amount")}
                    placeholder={isRtl ? "تلقائي بالوزن" : "Auto by weight"}
                    aria-label={
                      isRtl ? `سعر التوزيع للبند ${row + 1}` : `Allocation price line ${row + 1}`
                    }
                    className={cn(cellInputClass, "h-8 flex-1")}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
