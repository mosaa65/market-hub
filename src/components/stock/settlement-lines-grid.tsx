/**
 * SettlementLinesGrid — جدول بنود التسوية الجردية بنفس تنسيق بنود إنشاء الفاتورة والقيود الافتتاحية.
 *
 * الأعمدة: م · الصنف · رصيد النظام · الجرد الفعلي · الفرق · تكلفة الوحدة · قيمة الفرق · حذف
 * على الشاشات الصغيرة تتحول البنود إلى بطاقات مدمجة بنفس المعلومات.
 */
import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  CheckCircle2,
  GripVertical,
  Loader2,
  RotateCcw,
  Scale,
  Trash2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { formatUnitLabel } from "@/lib/unit-label";
import { QuantityInput } from "@/components/ui/quantity-input";
import { ItemRoleBadge } from "@/components/item-role-badge";
import type { StockableItem } from "@/lib/opening-balances";

export interface SettlementGridLine {
  productId: string;
  name: string;
  sku: string | null;
  actualQty: number | null;
}

export interface SettlementLinesGridProps {
  lines: SettlementGridLine[];
  isRtl: boolean;
  productById: Map<string, StockableItem>;
  /** رصيد النظام في المستودع المحدد؛ null أثناء التحميل. */
  ledgerOf: (productId: string) => number | null;
  unitCostOf: (productId: string) => number;
  focusProductId?: string | null;
  focusRequest?: number;
  onActualChange: (productId: string, value: number | null) => void;
  onRemove: (productId: string) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
}

type DiffState = "empty" | "match" | "short" | "surplus";

const EPS = 0.0001;

function diffState(diff: number | null): DiffState {
  if (diff === null) return "empty";
  if (Math.abs(diff) < EPS) return "match";
  return diff < 0 ? "short" : "surplus";
}

const DIFF_META: Record<DiffState, { ar: string; en: string; cls: string; icon: typeof Scale }> = {
  empty: {
    ar: "بانتظار الجرد",
    en: "Pending",
    cls: "border-border/70 bg-surface-2 text-muted-foreground",
    icon: Scale,
  },
  match: {
    ar: "مطابق",
    en: "Match",
    cls: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    icon: CheckCircle2,
  },
  short: {
    ar: "عجز",
    en: "Shortage",
    cls: "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    icon: TrendingDown,
  },
  surplus: {
    ar: "فائض",
    en: "Surplus",
    cls: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    icon: TrendingUp,
  },
};

function fmtQty(value: number): string {
  return toSystemDigits(String(Math.round(value * 1000) / 1000));
}

function signedQty(value: number): string {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${fmtQty(Math.abs(value))}`;
}

interface RowModel {
  line: SettlementGridLine;
  index: number;
  product?: StockableItem;
  ledger: number | null;
  diff: number | null;
  state: DiffState;
  unitCost: number;
  value: number;
  unitLabel: string;
}

function DiffBadge({ state, isRtl }: { state: DiffState; isRtl: boolean }) {
  const meta = DIFF_META[state];
  const Icon = meta.icon;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-bold",
        meta.cls,
      )}
    >
      <Icon className="size-2.5" />
      {isRtl ? meta.ar : meta.en}
    </span>
  );
}

const diffTone = (state: DiffState) =>
  state === "short"
    ? "text-rose-700 dark:text-rose-400"
    : state === "surplus"
      ? "text-emerald-700 dark:text-emerald-400"
      : state === "match"
        ? "text-sky-700 dark:text-sky-400"
        : "text-muted-foreground/60";

interface TableRowProps {
  row: RowModel;
  active: boolean;
  isRtl: boolean;
  registerCell: (row: number, el: HTMLInputElement | null) => void;
  onFocusRow: (index: number) => void;
  onActualChange: (productId: string, value: number | null) => void;
  onRemove: (productId: string) => void;
  onCellKeyDown: (event: KeyboardEvent<HTMLInputElement>, row: number) => void;
}

const SettlementTableRow = memo(function SettlementTableRow({
  row,
  active,
  isRtl,
  registerCell,
  onFocusRow,
  onActualChange,
  onRemove,
  onCellKeyDown,
}: TableRowProps) {
  const { line, index, product, ledger, diff, state, unitCost, value, unitLabel } = row;
  const qtyRef = useCallback(
    (el: HTMLInputElement | null) => registerCell(index, el),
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
            <GripVertical className="size-3 text-muted-foreground/60" />
          </span>
          <span>{toSystemDigits(index + 1)}</span>
        </div>
      </td>

      {/* الصنف */}
      <td className="px-3 py-2 align-middle">
        <div className="flex items-center gap-2">
          <span className="max-w-[30ch] truncate text-[13px] font-semibold text-foreground">
            {line.name}
          </span>
          <DiffBadge state={state} isRtl={isRtl} />
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
          {product && (
            <ItemRoleBadge
              itemClass={product.item_class}
              itemNature={product.item_nature}
              inventoryPolicy={product.inventory_policy}
              isRtl={isRtl}
            />
          )}
          {line.sku && <span className="font-mono">{line.sku}</span>}
          {unitLabel && (
            <span className="rounded border border-border/60 bg-surface-2 px-1 text-[9px] font-semibold text-foreground/80">
              {unitLabel}
            </span>
          )}
        </div>
      </td>

      {/* رصيد النظام */}
      <td className="px-2 py-2 text-center align-middle">
        <span className="inline-flex h-8 min-w-20 items-center justify-center rounded-lg border border-border/60 bg-muted/40 px-2 font-mono text-xs font-bold tabular-nums text-foreground">
          {ledger === null ? (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          ) : (
            fmtQty(ledger)
          )}
        </span>
      </td>

      {/* الجرد الفعلي */}
      <td className="px-2 py-2 text-center align-middle">
        <div className="flex min-w-32 items-center gap-1">
          <button
            type="button"
            tabIndex={-1}
            disabled={ledger === null}
            title={isRtl ? "مطابقة رصيد النظام" : "Match system balance"}
            aria-label={isRtl ? "مطابقة رصيد النظام" : "Match system balance"}
            onClick={() => ledger !== null && onActualChange(line.productId, ledger)}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border/70 bg-surface text-muted-foreground transition hover:border-primary/40 hover:text-primary disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <QuantityInput
            ref={qtyRef}
            decimals={3}
            min={0}
            value={line.actualQty}
            onValueChange={(v) => onActualChange(line.productId, v)}
            onFocus={(e) => {
              onFocusRow(index);
              e.currentTarget.select();
            }}
            onKeyDown={(e) => onCellKeyDown(e, index)}
            placeholder="0"
            className="h-8 rounded-lg border-primary/30 bg-surface px-2 text-center font-bold [text-align:center] [direction:ltr]"
            containerClassName="flex-1 [&_input]:h-8 [&_input]:text-center"
            aria-label={
              isRtl ? `الجرد الفعلي للبند ${index + 1}` : `Counted qty of line ${index + 1}`
            }
          />
        </div>
      </td>

      {/* الفرق */}
      <td className="px-2 py-2 text-center align-middle">
        <span className={cn("font-mono text-[13px] font-black tabular-nums", diffTone(state))}>
          {diff === null ? "—" : signedQty(diff)}
        </span>
      </td>

      {/* تكلفة الوحدة */}
      <td className="px-2 py-2 text-center align-middle">
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground/85">
          {toSystemDigits(money(unitCost))}
        </span>
        <span className="block text-[9px] text-muted-foreground">
          {isRtl ? "متوسط مرجح" : "Weighted avg."}
        </span>
      </td>

      {/* قيمة الفرق */}
      <td className="px-3 py-2 text-end align-middle">
        <span className={cn("block font-mono text-[13px] font-bold tabular-nums", diffTone(state))}>
          {diff === null || state === "match" ? "—" : toSystemDigits(money(Math.abs(value)))}
        </span>
        <span className="block text-[9px] text-muted-foreground">
          {state === "short"
            ? isRtl
              ? "مدين 5921"
              : "Dr 5921"
            : state === "surplus"
              ? isRtl
                ? "دائن 5911"
                : "Cr 5911"
              : ""}
        </span>
      </td>

      <td className="px-2 py-2 text-center align-middle">
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onRemove(line.productId)}
          title={isRtl ? "حذف البند (Alt+Delete)" : "Remove line (Alt+Delete)"}
          aria-label={isRtl ? `حذف البند ${index + 1}` : `Remove line ${index + 1}`}
          className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
        >
          <Trash2 className="size-3.5" />
        </button>
      </td>
    </tr>
  );
});

function SettlementMobileCard({
  row,
  isRtl,
  onActualChange,
  onRemove,
}: {
  row: RowModel;
  isRtl: boolean;
  onActualChange: (productId: string, value: number | null) => void;
  onRemove: (productId: string) => void;
}) {
  const { line, index, ledger, diff, state, unitCost, value, unitLabel } = row;
  return (
    <div className="rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-md bg-muted font-mono text-[10px] font-bold text-muted-foreground">
            {toSystemDigits(index + 1)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-foreground">{line.name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
              <DiffBadge state={state} isRtl={isRtl} />
              {line.sku && <span className="font-mono">{line.sku}</span>}
              {unitLabel && <span>{unitLabel}</span>}
              <span>· {toSystemDigits(money(unitCost))}</span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onRemove(line.productId)}
          aria-label={isRtl ? `حذف البند ${index + 1}` : `Remove line ${index + 1}`}
          className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <div className="mt-2 grid grid-cols-[1fr_1.4fr_1fr] items-center gap-1.5">
        <div className="rounded-lg bg-muted/45 px-1.5 py-1 text-center">
          <span className="block text-[9px] font-semibold text-muted-foreground">
            {isRtl ? "النظام" : "System"}
          </span>
          <span className="font-mono text-xs font-bold tabular-nums text-foreground">
            {ledger === null ? "…" : fmtQty(ledger)}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={ledger === null}
            onClick={() => ledger !== null && onActualChange(line.productId, ledger)}
            aria-label={isRtl ? "مطابقة رصيد النظام" : "Match system balance"}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border border-border/70 bg-surface text-muted-foreground transition hover:text-primary disabled:opacity-40"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <QuantityInput
            decimals={3}
            min={0}
            value={line.actualQty}
            onValueChange={(v) => onActualChange(line.productId, v)}
            placeholder={isRtl ? "الفعلي" : "Actual"}
            className="h-8 rounded-lg border-primary/30 bg-surface px-1 text-center text-xs font-bold [direction:ltr]"
            containerClassName="min-w-0 flex-1 [&_input]:h-8 [&_input]:text-center"
            aria-label={
              isRtl ? `الجرد الفعلي للبند ${index + 1}` : `Counted qty of line ${index + 1}`
            }
          />
        </div>
        <div className="rounded-lg bg-muted/25 px-1.5 py-1 text-center">
          <span className="block text-[9px] font-semibold text-muted-foreground">
            {isRtl ? "الفرق" : "Diff"}
          </span>
          <span className={cn("font-mono text-xs font-black tabular-nums", diffTone(state))}>
            {diff === null ? "—" : signedQty(diff)}
          </span>
        </div>
      </div>
      {diff !== null && state !== "match" && (
        <div className="mt-1.5 flex items-center justify-between text-[10px]">
          <span className="text-muted-foreground">{isRtl ? "قيمة الفرق" : "Difference value"}</span>
          <span className={cn("font-mono font-bold tabular-nums", diffTone(state))}>
            {toSystemDigits(money(Math.abs(value)))}
          </span>
        </div>
      )}
    </div>
  );
}

export function SettlementLinesGrid({
  lines,
  isRtl,
  productById,
  ledgerOf,
  unitCostOf,
  focusProductId,
  focusRequest = 0,
  onActualChange,
  onRemove,
  onRequestAdd,
  onExitForward,
}: SettlementLinesGridProps) {
  const cellRefs = useRef<Map<number, HTMLInputElement>>(new Map());
  const handledFocusRef = useRef(0);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const callbacksRef = useRef({ onRemove, onRequestAdd, onExitForward });
  callbacksRef.current = { onRemove, onRequestAdd, onExitForward };

  const registerCell = useCallback((row: number, el: HTMLInputElement | null) => {
    if (el) cellRefs.current.set(row, el);
    else cellRefs.current.delete(row);
  }, []);

  const focusCell = useCallback((row: number) => {
    const el = cellRefs.current.get(row);
    if (!el) return;
    el.focus();
    try {
      el.select();
    } catch {
      /* ignore */
    }
    setActiveRow(row);
  }, []);

  useEffect(() => {
    if (!focusProductId || focusRequest <= handledFocusRef.current) return;
    handledFocusRef.current = focusRequest;
    const row = lines.findIndex((l) => l.productId === focusProductId);
    if (row < 0) return;
    requestAnimationFrame(() => focusCell(row));
  }, [focusProductId, focusRequest, lines, focusCell]);

  const handleCellKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>, row: number) => {
      const len = linesRef.current.length;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (row < len - 1) focusCell(row + 1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (row > 0) focusCell(row - 1);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) {
          if (row > 0) focusCell(row - 1);
        } else if (row < len - 1) {
          focusCell(row + 1);
        } else {
          callbacksRef.current.onRequestAdd?.();
        }
        return;
      }
      if (event.altKey && event.key === "Delete") {
        event.preventDefault();
        const target = linesRef.current[row];
        if (!target) return;
        callbacksRef.current.onRemove(target.productId);
        const next = Math.min(row, len - 2);
        if (next >= 0) window.setTimeout(() => focusCell(next), 40);
        else callbacksRef.current.onRequestAdd?.();
      }
    },
    [focusCell],
  );

  if (lines.length === 0) {
    return (
      <div className="flex h-full min-h-[300px] flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-surface/40 p-8 text-center">
        <div className="mb-3 grid size-12 place-items-center rounded-2xl border border-border/70 bg-surface-2 text-muted-foreground">
          <Scale className="size-6" />
        </div>
        <h3 className="text-sm font-bold text-foreground">
          {isRtl ? "سلة الجرد فارغة" : "Count basket is empty"}
        </h3>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          {isRtl
            ? "ابحث عن الصنف أعلاه وأضفه، ثم أدخل الكمية الفعلية على الرف — يُحسب الفرق تلقائياً مقابل رصيد النظام."
            : "Search an item above, then enter the shelf count — the difference is computed against the system balance."}
        </p>
        {onRequestAdd && (
          <button
            type="button"
            onClick={onRequestAdd}
            className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20"
          >
            {isRtl ? "ابدأ البحث والإضافة (F2)" : "Search & add (F2)"}
          </button>
        )}
      </div>
    );
  }

  const rows: RowModel[] = lines.map((line, index) => {
    const product = productById.get(line.productId);
    const ledger = ledgerOf(line.productId);
    const diff = line.actualQty === null || ledger === null ? null : line.actualQty - ledger;
    const unitCost = unitCostOf(line.productId);
    return {
      line,
      index,
      product,
      ledger,
      diff,
      state: diffState(diff),
      unitCost,
      value: diff === null ? 0 : diff * unitCost,
      unitLabel: product
        ? formatUnitLabel(
            isRtl ? product.unit?.name_ar || product.unit?.name : product.unit?.name,
            product.unit?.short_name,
          )
        : "",
    };
  });

  let counted = 0;
  let surplusValue = 0;
  let shortValue = 0;
  for (const r of rows) {
    if (r.diff === null) continue;
    counted += 1;
    if (r.state === "surplus") surplusValue += r.value;
    if (r.state === "short") shortValue += Math.abs(r.value);
  }

  return (
    <>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div
        data-form-nav-skip
        className="relative hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-start text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">{isRtl ? "م" : "#"}</th>
                <th className="px-3 py-2.5 text-start">{isRtl ? "الصنف" : "Item"}</th>
                <th className="w-24 px-2 py-2.5 text-center">{isRtl ? "رصيد النظام" : "System"}</th>
                <th className="w-40 px-2 py-2.5 text-center">
                  {isRtl ? "الجرد الفعلي" : "Counted"}
                </th>
                <th className="w-20 px-2 py-2.5 text-center">{isRtl ? "الفرق" : "Diff"}</th>
                <th className="w-24 px-2 py-2.5 text-center">
                  {isRtl ? "تكلفة الوحدة" : "Unit cost"}
                </th>
                <th className="w-28 px-3 py-2.5 text-end">{isRtl ? "قيمة الفرق" : "Diff value"}</th>
                <th className="w-10 px-2 py-2.5 text-center" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {rows.map((row) => (
                <SettlementTableRow
                  key={row.line.productId}
                  row={row}
                  active={activeRow === row.index}
                  isRtl={isRtl}
                  registerCell={registerCell}
                  onFocusRow={setActiveRow}
                  onActualChange={onActualChange}
                  onRemove={onRemove}
                  onCellKeyDown={handleCellKeyDown}
                />
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground">
                  {isRtl
                    ? `${toSystemDigits(lines.length)} بند · ${toSystemDigits(counted)} مُجرد`
                    : `${lines.length} line(s) · ${counted} counted`}
                </td>
                <td />
                <td />
                <td />
                <td className="px-2 py-2 text-center font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                  {surplusValue > 0 ? `+${toSystemDigits(money(surplusValue))}` : ""}
                </td>
                <td className="px-3 py-2 text-end font-mono font-bold text-rose-700 dark:text-rose-400">
                  {shortValue > 0 ? `−${toSystemDigits(money(shortValue))}` : ""}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* بطاقات مدمجة — الجوال */}
      <div className="space-y-2 md:hidden">
        {rows.map((row) => (
          <SettlementMobileCard
            key={row.line.productId}
            row={row}
            isRtl={isRtl}
            onActualChange={onActualChange}
            onRemove={onRemove}
          />
        ))}
      </div>
    </>
  );
}
