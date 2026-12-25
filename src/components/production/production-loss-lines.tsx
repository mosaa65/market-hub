/**
 * بنود الفاقد الإنتاجي — بنفس أسلوب بنود التشغيلة.
 *
 * كل بند يُضاف من باحث الفاقد (فاقد وزني بالكيلوجرام، أو فاقد عددي من ناتج
 * التشغيلة مثل كيس تالف). داخل البند: تصنيف الفاقد بزرين واضحين (طبيعي / غير
 * طبيعي) بدل قائمة منسدلة، الكمية، وسبب الفاقد.
 */
import * as React from "react";
import { PackageX, Scale, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  handleLineVerticalNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";
import { ProductionToneAvatar } from "./production-section";

export interface ProductionLossLine {
  index: number;
  key: string;
  type: "NORMAL" | "ABNORMAL";
  /** فاقد عددي من ناتج (اسم الناتج) أو وزني (null). */
  productName?: string | null;
  quantity: string;
  unitLabel: string;
  /** وحدات الكتلة المتاحة للفاقد الوزني (تظهر قائمة صغيرة فقط عند تعددها). */
  massUnits?: { id: string; label: string }[];
  uomId?: string;
  reason: string;
  /** المكافئ بالكيلوجرام (للعرض). */
  kg?: number | null;
}

export interface ProductionLossLinesGridProps {
  lines: ProductionLossLine[];
  focusLineKey?: string | null;
  focusLineRequest?: number;
  onTypeChange: (line: ProductionLossLine, type: ProductionLossLine["type"]) => void;
  onQuantityChange: (line: ProductionLossLine, quantity: string) => void;
  onUnitChange: (line: ProductionLossLine, uomId: string) => void;
  onReasonChange: (line: ProductionLossLine, reason: string) => void;
  onRemove: (line: ProductionLossLine) => void;
  onExitForward?: () => void;
}

const fmtQty = (v: number) => toSystemDigits(String(Math.round(v * 1000) / 1000));

function TypeToggle({
  line,
  onTypeChange,
}: {
  line: ProductionLossLine;
  onTypeChange: ProductionLossLinesGridProps["onTypeChange"];
}) {
  return (
    <div
      role="radiogroup"
      aria-label="تصنيف الفاقد"
      className="grid h-8 grid-cols-2 rounded-lg border border-border/70 bg-surface-2/60 p-0.5 text-[10.5px] font-bold"
    >
      {(
        [
          [
            "NORMAL",
            "طبيعي",
            "bg-amber-500/15 text-amber-700 ring-amber-500/30 dark:text-amber-300",
          ],
          [
            "ABNORMAL",
            "غير طبيعي",
            "bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300",
          ],
        ] as const
      ).map(([value, label, activeClass]) => (
        <button
          key={value}
          type="button"
          role="radio"
          tabIndex={-1}
          aria-checked={line.type === value}
          onClick={() => onTypeChange(line, value)}
          title={
            value === "NORMAL" ? "يبقى ضمن تكلفة النواتج" : "يُفصل إلى حساب الفاقد والتلف (5921)"
          }
          className={cn(
            "cursor-pointer rounded-md px-1.5 transition",
            line.type === value
              ? cn("ring-1", activeClass)
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function ProductionLossLinesGrid({
  lines,
  focusLineKey,
  focusLineRequest = 0,
  onTypeChange,
  onQuantityChange,
  onUnitChange,
  onReasonChange,
  onRemove,
  onExitForward,
}: ProductionLossLinesGridProps) {
  const gridRef = React.useRef<HTMLDivElement>(null);
  const handledRef = React.useRef(0);
  const [activeRow, setActiveRow] = React.useState<number | null>(null);
  const exitRef = React.useRef(onExitForward);
  exitRef.current = onExitForward;

  React.useEffect(() => {
    if (!focusLineKey || focusLineRequest <= handledRef.current) return;
    handledRef.current = focusLineRequest;
    const row = lines.findIndex((l) => l.key === focusLineKey);
    if (row < 0) return;
    requestAnimationFrame(() => {
      if (focusLineRowStart(gridRef.current, row)) setActiveRow(row);
    });
  }, [focusLineKey, focusLineRequest, lines]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (handleLineVerticalNavigation(event) || handleLineCellNavigation(event)) {
      const r = Number(event.currentTarget.getAttribute("data-line-row"));
      if (Number.isFinite(r)) setActiveRow(r);
      return;
    }
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      exitRef.current?.();
    }
  }, []);

  if (lines.length === 0) return null;
  const totalKg = lines.reduce((s, l) => s + (Number(l.kg) || 0), 0);

  const nameCell = (line: ProductionLossLine) => (
    <div className="flex min-w-0 items-center gap-2.5">
      <ProductionToneAvatar tone="rose" size="xs" icon={line.productName ? PackageX : Scale} />
      <div className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-foreground">
          {line.productName ? `تالف من «${line.productName}»` : "فاقد وزني"}
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
          <span className="rounded border border-rose-500/25 bg-rose-500/10 px-1 text-[9px] font-semibold text-rose-700 dark:text-rose-300">
            {line.productName ? "فاقد عددي" : "فاقد بالوزن"}
          </span>
          {line.productName && Number(line.kg) > 0 && <span>≈ {fmtQty(Number(line.kg))} كجم</span>}
        </span>
      </div>
    </div>
  );

  const qtyCell = (line: ProductionLossLine, row: number) => (
    <div className="flex items-center gap-1">
      {line.massUnits && line.massUnits.length > 1 && !line.productName ? (
        <select
          value={line.uomId ?? ""}
          onChange={(e) => onUnitChange(line, e.target.value)}
          onKeyDown={handleKeyDown}
          {...lineCellProps(row, "unit")}
          aria-label="وحدة الفاقد"
          className="h-8 w-16 shrink-0 rounded-lg border border-border/70 bg-surface px-1 text-center text-[10.5px] font-semibold outline-none focus:border-rose-500/60"
        >
          {line.massUnits.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label}
            </option>
          ))}
        </select>
      ) : null}
      <QuantityInput
        decimals={3}
        min={0}
        value={line.quantity === "" ? null : Number(line.quantity)}
        onValueChange={(v) => onQuantityChange(line, v == null ? "" : String(v))}
        onFocus={(e) => {
          setActiveRow(row);
          e.currentTarget.select();
        }}
        onKeyDown={handleKeyDown}
        {...lineCellProps(row, "qty")}
        placeholder="0"
        aria-label="كمية الفاقد"
        className="h-8 rounded-lg border-border/70 bg-surface px-1 text-center text-xs font-bold [direction:ltr]"
        containerClassName="min-w-0 flex-1 [&_input]:h-8 [&_input]:text-center"
      />
      {!(line.massUnits && line.massUnits.length > 1 && !line.productName) && (
        <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
          {line.unitLabel}
        </span>
      )}
    </div>
  );

  const reasonCell = (line: ProductionLossLine, row: number) => {
    const needsReason = Number(line.quantity) > 0 && line.reason.trim().length < 3;
    return (
      <input
        value={line.reason}
        onChange={(e) => onReasonChange(line, e.target.value)}
        onFocus={() => setActiveRow(row)}
        onKeyDown={handleKeyDown}
        {...lineCellProps(row, "amount")}
        placeholder="سبب الفاقد (مطلوب)"
        aria-label="سبب الفاقد"
        aria-invalid={needsReason}
        className={cn(
          "h-8 w-full rounded-lg border bg-surface px-2 text-[11.5px] outline-none transition placeholder:text-muted-foreground/60 focus:ring-2 focus:ring-rose-500/15",
          needsReason ? "border-rose-500/50" : "border-border/70 focus:border-rose-500/60",
        )}
      />
    );
  };

  const removeButton = (line: ProductionLossLine, row: number) => (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => onRemove(line)}
      aria-label={`حذف الفاقد ${row + 1}`}
      title="حذف"
      className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
    >
      <Trash2 className="size-3.5" />
    </button>
  );

  return (
    <div ref={gridRef} data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }}>
      <div className="hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block">
        <table className="w-full table-fixed border-collapse text-right text-xs">
          <thead className="bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5 text-start">الفاقد</th>
              <th className="w-40 px-2 py-2.5 text-center">التصنيف</th>
              <th className="w-36 px-2 py-2.5 text-center">الكمية</th>
              <th className="w-[28%] px-2 py-2.5 text-center">السبب</th>
              <th className="w-10 px-2 py-2.5" aria-label="حذف" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {lines.map((line, row) => (
              <tr
                key={line.key}
                onFocusCapture={() => setActiveRow(row)}
                className={cn(
                  "transition-colors",
                  activeRow === row ? "bg-rose-500/[0.04]" : "hover:bg-muted/30",
                )}
              >
                <td className="px-2 py-2 text-center font-mono text-[11px] text-muted-foreground">
                  {toSystemDigits(row + 1)}
                </td>
                <td className="px-3 py-2">{nameCell(line)}</td>
                <td className="px-2 py-2">
                  <TypeToggle line={line} onTypeChange={onTypeChange} />
                </td>
                <td className="px-2 py-2">{qtyCell(line, row)}</td>
                <td className="px-2 py-2">{reasonCell(line, row)}</td>
                <td className="px-2 py-2 text-center">{removeButton(line, row)}</td>
              </tr>
            ))}
          </tbody>
          {totalKg > 0 && (
            <tfoot className="bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground">
                  إجمالي {toSystemDigits(lines.length)} فاقد
                </td>
                <td />
                <td className="px-2 py-2 text-center font-mono font-bold text-rose-700 dark:text-rose-300">
                  ≈ {fmtQty(totalKg)} كجم
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <div className="space-y-2 md:hidden">
        {lines.map((line, row) => (
          <div
            key={line.key}
            className="relative rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs"
          >
            <span
              aria-hidden
              className={cn(
                "absolute inset-y-2 start-0 w-[3px] rounded-full",
                line.type === "ABNORMAL" ? "bg-rose-500/80" : "bg-amber-500/80",
              )}
            />
            <div className="flex items-start justify-between gap-2">
              {nameCell(line)}
              {removeButton(line, row)}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <TypeToggle line={line} onTypeChange={onTypeChange} />
              {qtyCell(line, row)}
            </div>
            <div className="mt-1.5">{reasonCell(line, row)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
