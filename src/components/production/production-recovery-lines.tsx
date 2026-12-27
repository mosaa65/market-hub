/**
 * RecoveryLines — أكياس/عبوات المنشأة المستردة من تشغيلة الإنتاج.
 *
 * عند طحن 100 كيس حبوب وإعادة تعبئة المطحون بعبوات جديدة، تعود شوالات الحبوب
 * إلى مخزون المنشأة. كل سطر هنا يدخل المخزون بقيمة ثابتة (كمية × قيمة الوحدة)
 * وتُخصم القيمة نفسها من تكلفة المواد الخام، فلا تتحملها النواتج مرتين.
 */
import * as React from "react";
import { Recycle, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatAmountNumber, toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { AmountInput } from "@/components/ui/amount-input";
import {
  handleLineCellNavigation,
  handleLineVerticalNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";
import { ProductionToneAvatar } from "./production-section";

export interface RecoveryLine {
  index: number;
  key: string;
  name: string;
  sku?: string | null;
  quantity: string;
  unitValue: string;
  unitLabel: string;
  /** الحبوب التي خرجت منها الشوالات؛ "" = كل الحبوب بنسبة الوزن. */
  sourceProductId?: string;
}

export interface RecoverySourceOption {
  id: string;
  name: string;
}

const fmt = (n: number) => toSystemDigits(formatAmountNumber(n));

export function RecoveryLines({
  lines,
  currency,
  onQuantityChange,
  onValueChange,
  onRemove,
  onExitForward,
  sourceOptions = [],
  onSourceChange,
}: {
  lines: RecoveryLine[];
  currency: string;
  /** عند طحن أكثر من صنف حبوب: يختار المستخدم مصدر الشوالات حتى يُخصم من حبوبها وحدها. */
  sourceOptions?: RecoverySourceOption[];
  onSourceChange?: (index: number, sourceProductId: string) => void;
  onQuantityChange: (index: number, quantity: string) => void;
  onValueChange: (index: number, unitValue: string) => void;
  onRemove: (index: number) => void;
  onExitForward?: () => void;
}) {
  const [activeRow, setActiveRow] = React.useState<number | null>(null);
  const exitRef = React.useRef(onExitForward);
  exitRef.current = onExitForward;

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (handleLineVerticalNavigation(event) || handleLineCellNavigation(event)) return;
    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      exitRef.current?.();
    }
  }, []);

  if (lines.length === 0) return null;

  return (
    <div data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }} className="space-y-1.5">
      {lines.map((line, row) => {
        const total = (Number(line.quantity) || 0) * (Number(line.unitValue) || 0);
        return (
          <div
            key={line.key}
            onFocusCapture={() => setActiveRow(row)}
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-2xl border bg-surface px-3 py-2 shadow-2xs transition-colors sm:grid-cols-[minmax(0,1fr)_7.5rem_8rem_6.5rem_2rem]",
              activeRow === row
                ? "border-violet-500/35 bg-violet-500/[0.04]"
                : "border-border/70 hover:border-violet-500/25",
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <ProductionToneAvatar tone="violet" size="xs" icon={Recycle} />
              <div className="min-w-0">
                <span className="block truncate text-[13px] font-semibold text-foreground">
                  {line.name}
                </span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <span className="rounded border border-violet-500/25 bg-violet-500/10 px-1 text-[9px] font-semibold text-violet-700 dark:text-violet-300">
                    مسترد للمخزون
                  </span>
                  {line.sku ? <span className="truncate font-mono">{line.sku}</span> : null}
                </span>
                {sourceOptions.length > 1 && onSourceChange ? (
                  <label className="mt-1 flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span className="shrink-0 font-semibold">من حبوب:</span>
                    <select
                      value={line.sourceProductId ?? ""}
                      onChange={(e) => onSourceChange(line.index, e.target.value)}
                      aria-label="الحبوب التي خرجت منها الشوالات"
                      className="h-6 min-w-0 max-w-[14rem] cursor-pointer truncate rounded-md border border-border/70 bg-surface px-1.5 text-[10.5px] font-semibold text-foreground outline-none transition focus:border-violet-500/50 focus:ring-2 focus:ring-violet-500/15"
                    >
                      <option value="">كل الحبوب (بنسبة الوزن)</option>
                      {sourceOptions.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              tabIndex={-1}
              onClick={() => onRemove(line.index)}
              aria-label={`حذف السطر ${row + 1}`}
              title="حذف"
              className="grid size-7 cursor-pointer place-items-center justify-self-end rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 sm:order-last"
            >
              <Trash2 className="size-3.5" />
            </button>

            <div className="col-span-2 grid grid-cols-[1fr_1fr_auto] items-center gap-2 sm:col-span-3 sm:grid-cols-[7.5rem_8rem_6.5rem]">
              <label className="flex items-center gap-1">
                <QuantityInput
                  decimals={3}
                  min={0}
                  value={line.quantity === "" ? null : Number(line.quantity)}
                  onValueChange={(v) => onQuantityChange(line.index, v == null ? "" : String(v))}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={handleKeyDown}
                  {...lineCellProps(row, "qty")}
                  placeholder="0"
                  aria-label="الكمية المستردة"
                  className="h-8 rounded-lg border-border/70 bg-surface px-1 text-center text-xs font-bold [direction:ltr]"
                  containerClassName="min-w-0 flex-1 [&_input]:h-8 [&_input]:text-center"
                />
                <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">
                  {line.unitLabel}
                </span>
              </label>
              <AmountInput
                min={0}
                showInWords={false}
                currencySymbol=""
                value={line.unitValue === "" ? null : Number(line.unitValue)}
                onValueChange={(v) => onValueChange(line.index, v == null ? "" : String(v))}
                onKeyDown={handleKeyDown}
                {...lineCellProps(row, "price")}
                placeholder="قيمة الوحدة"
                aria-label="قيمة الوحدة المستردة"
                className="h-8 rounded-lg border-border/70 bg-surface px-1 text-center text-xs font-bold"
              />
              <span className="text-end font-mono text-xs font-bold tabular-nums text-violet-700 dark:text-violet-300">
                {fmt(total)} <span className="text-[9.5px] text-muted-foreground">{currency}</span>
              </span>
            </div>
          </div>
        );
      })}
      <p className="px-1 text-[10.5px] leading-4 text-muted-foreground">
        تدخل الأكياس المستردة مخزون التعبئة بقيمتها، وتُخصم القيمة نفسها من تكلفة الحبوب التي خرجت
        منها، فتنخفض تكلفة المنتجات التي تتحمل تلك الحبوب — لا تُخصم من صنف بعينه ولا من التعبئة.
        {lines.length > 1 ? ` (${toSystemDigits(lines.length)} أصناف)` : ""}
      </p>
    </div>
  );
}
