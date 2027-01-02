/**
 * CustodyGrainLinesGrid — بنود سند استلام حبوب العميل (أمانة).
 *
 * نفس عمود البنود الموحّد في فاتورة المبيعات والمشتريات وتشغيلة الإنتاج
 * (`ProductionLinesGrid`): جدول هادئ على الشاشات المتوسطة وبطاقات مدمجة على
 * الجوال، وتنقّل لوحة مفاتيح واحد للنظام كله عبر `line-grid-navigation`:
 *
 *   الأكياس ← الوزن ← (السطر التالي) …  Enter للتالي، Shift+Enter للسابق،
 *   وبعد آخر خلية ينتقل التركيز إلى القسم التالي (onExitForward).
 *
 * لمسة المطحنة: سنبلة ذهبية بدل أيقونة دور الصنف، شارة «أمانة»، سعة الكيس،
 * ورصيد أمانة العميل بعد هذا
 * الاستلام لكل صنف — فلا سعر ولا إجمالي مالي هنا لأن الحبوب ليست بضاعتنا.
 */
import * as React from "react";
import { Lock, PackageCheck, Trash2, Wheat } from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";
import { QuantityInput } from "@/components/ui/quantity-input";
import { DocumentLinesEmptyState } from "@/components/documents/document-lines-empty-state";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";
import { CustodyBadge, CustodyClassBadge, CustodyGrainAvatar } from "./custody-grain-visual";
import { fmtGrainQty, fmtGrainWeight } from "./custody-grain-format";

export interface CustodyGrainGridLine {
  /** فهرس السطر في حالة الشاشة. */
  index: number;
  key: string;
  name: string;
  sku?: string | null;
  /** سعة الكيس بالكجم (إن كانت مسجّلة على الصنف). */
  packKg?: number | null;
  bags: string;
  kg: string;
  /** رصيد أمانة العميل الحالي من الصنف قبل هذا السند. */
  balanceBefore?: { bags: number; kg: number } | null;
  /** فئة الصنف (لشارة «ناتج طحن/ناتج ثانوي» في بنود النواتج). */
  itemClass?: string | null;
}

export interface CustodyGrainLinesGridProps {
  lines: CustodyGrainGridLine[];
  locked?: boolean;
  lockedReason?: string;
  /** عمود «رصيد العميل بعد الاستلام» (يُخفى في التعديل لأن الرصيد يشمل السند نفسه). */
  showBalanceAfter?: boolean;
  focusLineKey?: string | null;
  focusLineRequest?: number;
  onBagsChange: (index: number, bags: string) => void;
  onKgChange: (index: number, kg: string) => void;
  onRemove: (index: number) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
  /** شرائح أصناف سريعة تحت الحالة الفارغة. */
  emptyExtra?: React.ReactNode;
  /** «output»: نواتج الطحن المعبأة (أيقونة كيس خضراء وشارة الناتج) بنفس الشكل والسلوك. */
  variant?: "grain" | "output";
}

const num = (v: string) => Number(v) || 0;

const cellInputClass =
  "h-9 rounded-lg border-border/70 bg-surface px-2 text-center text-sm font-bold tabular-nums [text-align:center] [direction:ltr] focus:border-amber-500/60 focus:ring-2 focus:ring-amber-500/15";

export function CustodyGrainLinesGrid({
  lines,
  locked = false,
  lockedReason,
  showBalanceAfter = true,
  focusLineKey,
  focusLineRequest = 0,
  onBagsChange,
  onKgChange,
  onRemove,
  onRequestAdd,
  onExitForward,
  emptyExtra,
  variant = "grain",
}: CustodyGrainLinesGridProps) {
  const output = variant === "output";
  const gridRef = React.useRef<HTMLDivElement>(null);
  const handledFocusRequestRef = React.useRef(0);
  const [activeRow, setActiveRow] = React.useState<number | null>(null);
  const callbacksRef = React.useRef({ onExitForward });
  callbacksRef.current = { onExitForward };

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
      event.preventDefault();
      event.stopPropagation();
      callbacksRef.current.onExitForward?.();
    }
  }, []);

  const totals = React.useMemo(
    () =>
      lines.reduce(
        (acc, line) => ({ bags: acc.bags + num(line.bags), kg: acc.kg + num(line.kg) }),
        { bags: 0, kg: 0 },
      ),
    [lines],
  );

  if (lines.length === 0) {
    return (
      <DocumentLinesEmptyState
        isRtl
        icon={output ? PackageCheck : Wheat}
        accentClassName={
          output
            ? "from-emerald-400/30 to-emerald-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
            : "from-amber-400/30 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300"
        }
        title={output ? "لم تُضف نواتج الطحن بعد" : "لم تُضف حبوب العميل بعد"}
        hint={
          output
            ? "ابحث بالأعلى عن الناتج (دقيق، نخالة…)، ثم أدخل عدد الأكياس والوزن المعبأ."
            : "ابحث بالأعلى عن صنف الحبوب، ثم أدخل عدد الأكياس والوزن من الميزان."
        }
        actionLabel={output ? "أضف ناتج طحن" : "أضف صنف حبوب"}
        shortcut="/"
        onRequestAdd={locked ? undefined : onRequestAdd}
        extra={emptyExtra}
        className={
          output
            ? "border-emerald-500/25 from-emerald-500/[0.04] to-transparent"
            : "border-amber-500/25 from-amber-500/[0.04] to-transparent"
        }
      />
    );
  }

  const afterBalance = (line: CustodyGrainGridLine) => {
    const before = line.balanceBefore;
    const bags = (before?.bags ?? 0) + num(line.bags);
    const kg = (before?.kg ?? 0) + num(line.kg);
    // رصيد سالب سابق = نواتج سُلّمت للعميل قبل طحنها؛ هذا الناتج يسدّها أولاً.
    const negativeBags = Math.max(0, -(before?.bags ?? 0));
    const negativeKg = Math.max(0, -(before?.kg ?? 0));
    return {
      bags,
      kg,
      hadBefore: Boolean(before && (before.bags > 0 || before.kg > 0)),
      coversNegative: negativeBags > 0.0005 || negativeKg > 0.0005,
      negativeBags,
      negativeKg,
    };
  };

  // إبراز الرصيد السالب فورياً: الاستلام اللاحق يجب أن يوضح العجز المتبقي
  // قبل أن يغطيه الاستلام الجديد، بدل عرضه كأنه رصيد صفري.
  const afterBalanceClass = (after: ReturnType<typeof afterBalance>) =>
    after.bags < -0.0005 || after.kg < -0.0005
      ? "text-rose-600 dark:text-rose-400"
      : "text-foreground";

  const bagsInput = (line: CustodyGrainGridLine, row: number, mobile = false) => (
    <QuantityInput
      decimals={0}
      min={0}
      groupThousands
      liveParseDelay={120}
      disabled={locked}
      value={line.bags === "" ? null : Number(line.bags)}
      onValueChange={(v) => onBagsChange(line.index, v == null ? "" : String(v))}
      onFocus={(e) => {
        setActiveRow(row);
        e.currentTarget.select();
      }}
      onKeyDown={handleKeyDown}
      {...lineCellProps(row, "qty")}
      placeholder={mobile ? "الأكياس" : "0"}
      unit={mobile ? undefined : "كيس"}
      className={cellInputClass}
      containerClassName="min-w-0 w-full [&_input]:h-9 [&_input]:text-center"
      aria-label={`عدد أكياس البند ${row + 1}`}
    />
  );

  const kgInput = (line: CustodyGrainGridLine, row: number, mobile = false) => (
    <QuantityInput
      decimals={3}
      min={0}
      groupThousands
      liveParseDelay={120}
      disabled={locked}
      value={line.kg === "" ? null : Number(line.kg)}
      onValueChange={(v) => onKgChange(line.index, v == null ? "" : String(v))}
      onFocus={(e) => {
        setActiveRow(row);
        e.currentTarget.select();
      }}
      onKeyDown={handleKeyDown}
      {...lineCellProps(row, "amount")}
      placeholder={mobile ? "الوزن" : "0"}
      unit="كجم"
      className={cellInputClass}
      containerClassName="min-w-0 w-full [&_input]:h-9 [&_input]:text-center"
      aria-label={`الوزن الصافي للبند ${row + 1} بالكيلوجرام`}
    />
  );

  const removeButton = (line: CustodyGrainGridLine, row: number) =>
    locked ? (
      <span
        className="grid size-7 place-items-center text-muted-foreground/50"
        title={lockedReason ?? "مقفل"}
      >
        <Lock className="size-3.5" />
      </span>
    ) : (
      <button
        type="button"
        tabIndex={-1}
        onClick={() => onRemove(line.index)}
        title="حذف البند"
        aria-label={`حذف البند ${row + 1}`}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
      >
        <Trash2 className="size-3.5" />
      </button>
    );

  const totalWeight = fmtGrainWeight(totals.kg);

  return (
    <div ref={gridRef} data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }}>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div className="relative hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-right text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11.5px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">م</th>
                <th className="px-3 py-2.5 text-start">
                  {output ? "صنف الناتج (يُضاف لأمانة العميل)" : "صنف الحبوب (أمانة العميل)"}
                </th>
                <th className="w-32 px-2 py-2.5 text-center">عدد الأكياس</th>
                <th className="w-40 px-2 py-2.5 text-center">الوزن الصافي</th>
                {showBalanceAfter && (
                  <th className="w-36 px-2 py-2.5 text-center">
                    {output ? "رصيد العميل بعد الطحن" : "رصيد العميل بعد الاستلام"}
                  </th>
                )}
                <th className="w-10 px-2 py-2.5 text-center" aria-label="إجراءات" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {lines.map((line, row) => {
                const after = afterBalance(line);
                const active = activeRow === row;
                return (
                  <tr
                    key={line.key}
                    onFocusCapture={() => setActiveRow(row)}
                    className={cn(
                      "group transition-colors animate-in fade-in-0 duration-200",
                      active
                        ? output
                          ? "bg-emerald-500/[0.06]"
                          : "bg-amber-500/[0.06]"
                        : "hover:bg-muted/30",
                    )}
                  >
                    <td className="relative px-2 py-2.5 text-center align-middle font-mono text-[11px] text-muted-foreground">
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-1.5 start-0 w-[3px] rounded-full transition-colors",
                          active
                            ? output
                              ? "bg-emerald-500"
                              : "bg-amber-500"
                            : output
                              ? "bg-transparent group-hover:bg-emerald-500/30"
                              : "bg-transparent group-hover:bg-amber-500/30",
                        )}
                      />
                      {toSystemDigits(row + 1)}
                    </td>

                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex items-center gap-2.5">
                        <CustodyGrainAvatar
                          active={active}
                          size="xs"
                          variant={output ? "product" : "grain"}
                        />
                        <div className="min-w-0">
                          <span className="block max-w-[34ch] truncate text-[13.5px] font-bold text-foreground">
                            {line.name}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                            {output ? (
                              <CustodyClassBadge itemClass={line.itemClass ?? "FINISHED_GOOD"} />
                            ) : (
                              <CustodyBadge />
                            )}
                            {line.sku && <span className="font-mono">{line.sku}</span>}
                            <span className="rounded border border-border/60 bg-surface-2 px-1 text-[10px] font-semibold text-foreground/80">
                              {Number(line.packKg ?? 0) > 0
                                ? `كيس ${fmtGrainQty(Number(line.packKg))} كجم`
                                : "وزن حر بالميزان"}
                            </span>
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="px-2 py-2.5 align-middle">{bagsInput(line, row)}</td>

                    <td className="px-2 py-2.5 align-middle">{kgInput(line, row)}</td>

                    {showBalanceAfter && (
                      <td className="px-2 py-2.5 text-center align-middle">
                        <span
                          className={cn(
                            "block font-mono text-[13px] font-bold tabular-nums",
                            afterBalanceClass(after),
                          )}
                        >
                          {fmtGrainQty(after.bags)}{" "}
                          <span className="text-[10px] font-semibold text-muted-foreground">
                            كيس
                          </span>
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          {fmtGrainQty(after.kg)} كجم
                          {after.hadBefore ? " · مع الرصيد السابق" : ""}
                        </span>
                        {after.coversNegative && (
                          <span
                            className="mt-0.5 block text-[10px] font-semibold text-amber-700 dark:text-amber-300"
                            title="نواتج سُلّمت للعميل بالسالب قبل الطحن — تُخصم من هذا الناتج تلقائياً"
                          >
                            يسدّ سالباً مسلَّماً: {fmtGrainQty(after.negativeKg)} كجم
                            {after.negativeBags > 0.0005
                              ? ` / ${fmtGrainQty(after.negativeBags)} كيس`
                              : ""}
                          </span>
                        )}
                      </td>
                    )}

                    <td className="px-2 py-2.5 text-center align-middle">
                      {removeButton(line, row)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Wheat className="size-3.5 text-amber-600 dark:text-amber-400" />
                    إجمالي {toSystemDigits(lines.length)} {lines.length === 1 ? "صنف" : "أصناف"}
                  </span>
                </td>
                <td className="px-2 py-2 text-center font-mono font-bold text-foreground">
                  {fmtGrainQty(totals.bags)}{" "}
                  <span className="text-[10px] font-semibold text-muted-foreground">كيس</span>
                </td>
                <td className="px-2 py-2 text-center font-mono text-sm font-black text-foreground">
                  {totalWeight.value}{" "}
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    {totalWeight.unit}
                  </span>
                </td>
                {showBalanceAfter && <td />}
                <td>
                  {onRequestAdd && !locked && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={onRequestAdd}
                      title="إضافة صنف آخر"
                      aria-label="إضافة صنف آخر"
                      className="grid size-7 place-items-center rounded-lg text-amber-600 transition hover:bg-amber-500/10 dark:text-amber-400"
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
          const after = afterBalance(line);
          return (
            <div
              key={line.key}
              className="relative overflow-hidden rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs"
            >
              <span aria-hidden className="absolute inset-y-0 start-0 w-[3px] bg-amber-500/70" />
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <CustodyGrainAvatar size="xs" variant={output ? "product" : "grain"} />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-bold text-foreground">
                      <span className="me-1 font-mono text-[11px] text-muted-foreground">
                        {toSystemDigits(row + 1)}.
                      </span>
                      {line.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      {output ? (
                        <CustodyClassBadge itemClass={line.itemClass ?? "FINISHED_GOOD"} />
                      ) : (
                        <CustodyBadge />
                      )}
                      <span>
                        {Number(line.packKg ?? 0) > 0
                          ? `كيس ${fmtGrainQty(Number(line.packKg))} كجم`
                          : "وزن حر"}
                      </span>
                    </div>
                  </div>
                </div>
                {removeButton(line, row)}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="block text-[10px] font-semibold text-muted-foreground">
                    عدد الأكياس
                  </span>
                  {bagsInput(line, row, true)}
                </label>
                <label className="space-y-0.5">
                  <span className="block text-[10px] font-semibold text-muted-foreground">
                    الوزن الصافي
                  </span>
                  {kgInput(line, row, true)}
                </label>
              </div>
              {showBalanceAfter && (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-amber-500/[0.06] px-2 py-1 text-[10.5px]">
                  <span className="text-muted-foreground">
                    {output ? "رصيد العميل بعد الطحن" : "رصيد العميل بعد الاستلام"}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    <span className={afterBalanceClass(after)}>
                      {fmtGrainQty(after.bags)} كيس · {fmtGrainQty(after.kg)} كجم
                    </span>
                  </span>
                </div>
              )}
              {showBalanceAfter && after.coversNegative && (
                <div className="mt-1 rounded-lg bg-amber-500/10 px-2 py-1 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
                  يسدّ سالباً مسلَّماً: {fmtGrainQty(after.negativeKg)} كجم
                  {after.negativeBags > 0.0005 ? ` / ${fmtGrainQty(after.negativeBags)} كيس` : ""}
                </div>
              )}
            </div>
          );
        })}
        <div className="flex items-center justify-between rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs">
          <span className="font-semibold text-muted-foreground">
            {toSystemDigits(lines.length)} {lines.length === 1 ? "صنف" : "أصناف"} ·{" "}
            {fmtGrainQty(totals.bags)} كيس
          </span>
          <span className="font-mono text-sm font-black text-foreground">
            {totalWeight.value} {totalWeight.unit}
          </span>
        </div>
      </div>
    </div>
  );
}
