/**
 * CustodyDeliveryLinesGrid — بنود سند تسليم حبوب ونواتج العميل.
 *
 * نفس عمود البنود الموحّد في الاستلام والفواتير: جدول هادئ على الشاشات المتوسطة،
 * وبطاقات مدمجة على الجوال، وتنقّل لوحة مفاتيح واحد عبر `line-grid-navigation`
 * (الأكياس ← الوزن ← السطر التالي، Enter / Shift+Enter، ثم القسم التالي).
 *
 * لمسة التسليم: سنبلة ذهبية للحبوب الخام وكيس أخضر لنواتج الطحن، الرصيد المتاح
 * قبل التسليم والمتبقي بعده لكل صنف، زر أيقوني «تسليم كامل الرصيد»، وتنبيه أحمر
 * هادئ عند تجاوز الرصيد.
 */
import * as React from "react";
import { Cog, Lock, PackageCheck, Trash2, Truck, Wheat } from "lucide-react";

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
import { CustodyClassBadge, CustodyGrainAvatar } from "./custody-grain-visual";
import { fmtGrainQty, fmtGrainWeight, isRawGrainClass } from "./custody-grain-format";

export interface CustodyDeliveryGridLine {
  index: number;
  key: string;
  name: string;
  sku?: string | null;
  itemClass?: string | null;
  bags: string;
  kg: string;
  /** رصيد العميل المتاح من الصنف قبل هذا التسليم (null = لا رصيد معروف). */
  available: { bags: number; kg: number } | null;
  overBags?: boolean;
  overKg?: boolean;
}

export interface CustodyDeliveryLinesGridProps {
  lines: CustodyDeliveryGridLine[];
  locked?: boolean;
  lockedReason?: string;
  focusLineKey?: string | null;
  focusLineRequest?: number;
  onBagsChange: (index: number, bags: string) => void;
  onKgChange: (index: number, kg: string) => void;
  onDeliverAll: (index: number) => void;
  onRemove: (index: number) => void;
  onRequestAdd?: () => void;
  onExitForward?: () => void;
  emptyTitle?: string;
  emptyHint?: string;
  emptyExtra?: React.ReactNode;
  /** «milling»: بنود الحبوب المأخوذة من رصيد العميل للطحن (نفس الشكل بنصوص الطحن). */
  mode?: "delivery" | "milling";
}

const COPY = {
  delivery: {
    emptyTitle: "لم تُحدَّد أصناف للتسليم بعد",
    emptyHint: "ابحث بالأعلى في أرصدة العميل، أو اختر من الأصناف المتاحة، ثم أدخل الكمية المسلّمة.",
    add: "أضف صنفاً للتسليم",
    available: "المتاح للتسليم",
    bags: "الأكياس المسلّمة",
    kg: "الوزن المسلّم",
    after: "المتبقي بعد التسليم",
    settled: "خالص — سُلّم كامل الرصيد",
    all: "تسليم كامل الرصيد المتاح لهذا الصنف",
    allAria: "تسليم كامل رصيد البند",
    bagsAria: "عدد الأكياس المسلّمة للبند",
    kgAria: "الوزن المسلّم للبند",
  },
  milling: {
    emptyTitle: "لم تُضف حبوب للطحن بعد",
    emptyHint: "ابحث بالأعلى في حبوب العميل المتاحة، ثم أدخل عدد الأكياس والوزن المطحون.",
    add: "أضف حبوباً للطحن",
    available: "المتاح للطحن",
    bags: "الأكياس المطحونة",
    kg: "الوزن المطحون",
    after: "المتبقي بعد الطحن",
    settled: "طُحن كامل الرصيد",
    all: "طحن كامل الرصيد المتاح لهذا الصنف",
    allAria: "طحن كامل رصيد البند",
    bagsAria: "عدد الأكياس المطحونة للبند",
    kgAria: "الوزن المطحون للبند",
  },
} as const;

const num = (v: string) => Number(v) || 0;

const cellInputClass =
  "h-9 rounded-lg border-border/70 bg-surface px-2 text-center text-sm font-bold tabular-nums [text-align:center] [direction:ltr] focus:border-emerald-500/60 focus:ring-2 focus:ring-emerald-500/15";
const overInputClass =
  "border-rose-500/60 bg-rose-500/[0.06] text-rose-700 focus:border-rose-500 focus:ring-rose-500/15 dark:text-rose-300";

export function CustodyDeliveryLinesGrid({
  lines,
  locked = false,
  lockedReason,
  focusLineKey,
  focusLineRequest = 0,
  onBagsChange,
  onKgChange,
  onDeliverAll,
  onRemove,
  onRequestAdd,
  onExitForward,
  emptyTitle,
  emptyHint,
  emptyExtra,
  mode = "delivery",
}: CustodyDeliveryLinesGridProps) {
  const copy = COPY[mode];
  const milling = mode === "milling";
  const ModeIcon = milling ? Cog : Truck;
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
        icon={milling ? Wheat : Truck}
        accentClassName={
          milling
            ? "from-amber-400/30 to-amber-500/5 text-amber-600 ring-amber-500/25 dark:text-amber-300"
            : "from-emerald-400/30 to-emerald-500/5 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
        }
        title={emptyTitle ?? copy.emptyTitle}
        hint={emptyHint ?? copy.emptyHint}
        actionLabel={copy.add}
        shortcut="/"
        onRequestAdd={locked ? undefined : onRequestAdd}
        extra={emptyExtra}
        className={
          milling
            ? "border-amber-500/25 from-amber-500/[0.04] to-transparent"
            : "border-emerald-500/25 from-emerald-500/[0.04] to-transparent"
        }
      />
    );
  }

  const remaining = (line: CustodyDeliveryGridLine) => ({
    bags: (line.available?.bags ?? 0) - num(line.bags),
    kg: (line.available?.kg ?? 0) - num(line.kg),
  });

  const bagsInput = (line: CustodyDeliveryGridLine, row: number, mobile = false) => (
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
      className={cn(cellInputClass, line.overBags && overInputClass)}
      containerClassName="min-w-0 w-full [&_input]:h-9 [&_input]:text-center"
      aria-label={`${copy.bagsAria} ${row + 1}`}
      aria-invalid={line.overBags || undefined}
    />
  );

  const kgInput = (line: CustodyDeliveryGridLine, row: number, mobile = false) => (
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
      className={cn(cellInputClass, line.overKg && overInputClass)}
      containerClassName="min-w-0 w-full [&_input]:h-9 [&_input]:text-center"
      aria-label={`${copy.kgAria} ${row + 1} بالكيلوجرام`}
      aria-invalid={line.overKg || undefined}
    />
  );

  const actions = (line: CustodyDeliveryGridLine, row: number) =>
    locked ? (
      <span
        className="grid size-7 place-items-center text-muted-foreground/50"
        title={lockedReason ?? "مقفل"}
      >
        <Lock className="size-3.5" />
      </span>
    ) : (
      <div className="flex items-center justify-center gap-0.5">
        {line.available && (line.available.bags > 0 || line.available.kg > 0) && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onDeliverAll(line.index)}
            title={copy.all}
            aria-label={`${copy.allAria} ${row + 1}`}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-emerald-600 transition hover:bg-emerald-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 dark:text-emerald-400"
          >
            <PackageCheck className="size-3.5" />
          </button>
        )}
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
      </div>
    );

  const remainingCell = (line: CustodyDeliveryGridLine) => {
    const rem = remaining(line);
    const settled = Math.abs(rem.bags) < 0.0005 && Math.abs(rem.kg) < 0.0005;
    const negative = rem.bags < -0.0005 || rem.kg < -0.0005;
    return (
      <>
        <span
          className={cn(
            "block font-mono text-[13px] font-bold tabular-nums",
            negative
              ? "text-rose-600 dark:text-rose-400"
              : settled
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-foreground",
          )}
        >
          {fmtGrainQty(rem.kg)}{" "}
          <span className="text-[10px] font-semibold text-muted-foreground">كجم</span>
        </span>
        <span className="block text-[10px] text-muted-foreground">
          {settled ? copy.settled : `${fmtGrainQty(rem.bags)} كيس`}
        </span>
      </>
    );
  };

  const totalWeight = fmtGrainWeight(totals.kg);

  return (
    <div ref={gridRef} data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }}>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div className="relative hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-right text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border/70 text-[11.5px] font-semibold text-muted-foreground">
                <th className="w-10 px-2 py-2.5 text-center">م</th>
                <th className="px-3 py-2.5 text-start">الصنف (رصيد العميل)</th>
                <th className="w-28 px-2 py-2.5 text-center">{copy.available}</th>
                <th className="w-28 px-2 py-2.5 text-center">{copy.bags}</th>
                <th className="w-36 px-2 py-2.5 text-center">{copy.kg}</th>
                <th className="w-32 px-2 py-2.5 text-center">{copy.after}</th>
                <th className="w-16 px-2 py-2.5 text-center" aria-label="إجراءات" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {lines.map((line, row) => {
                const active = activeRow === row;
                const over = line.overBags || line.overKg;
                const raw = isRawGrainClass(line.itemClass);
                return (
                  <tr
                    key={line.key}
                    onFocusCapture={() => setActiveRow(row)}
                    className={cn(
                      "group transition-colors animate-in fade-in-0 duration-200",
                      over
                        ? "bg-rose-500/[0.04]"
                        : active
                          ? "bg-emerald-500/[0.06]"
                          : "hover:bg-muted/30",
                    )}
                  >
                    <td className="relative px-2 py-2.5 text-center align-middle font-mono text-[11px] text-muted-foreground">
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-1.5 start-0 w-[3px] rounded-full transition-colors",
                          over
                            ? "bg-rose-500"
                            : active
                              ? "bg-emerald-500"
                              : "bg-transparent group-hover:bg-emerald-500/30",
                        )}
                      />
                      {toSystemDigits(row + 1)}
                    </td>

                    <td className="px-3 py-2.5 align-middle">
                      <div className="flex items-center gap-2.5">
                        <CustodyGrainAvatar
                          active={active}
                          size="xs"
                          variant={raw ? "grain" : "product"}
                        />
                        <div className="min-w-0">
                          <span className="block max-w-[30ch] truncate text-[13.5px] font-bold text-foreground">
                            {line.name}
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                            <CustodyClassBadge itemClass={line.itemClass} />
                            {line.sku && <span className="font-mono">{line.sku}</span>}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="px-2 py-2.5 text-center align-middle">
                      <span className="block font-mono text-[13px] font-bold tabular-nums text-foreground">
                        {fmtGrainQty(line.available?.kg ?? 0)}{" "}
                        <span className="text-[10px] font-semibold text-muted-foreground">كجم</span>
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {fmtGrainQty(line.available?.bags ?? 0)} كيس
                      </span>
                    </td>

                    <td className="px-2 py-2.5 align-middle">{bagsInput(line, row)}</td>
                    <td className="px-2 py-2.5 align-middle">{kgInput(line, row)}</td>
                    <td className="px-2 py-2.5 text-center align-middle">{remainingCell(line)}</td>
                    <td className="px-1 py-2.5 text-center align-middle">{actions(line, row)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-muted">
              <tr className="border-t border-border/70 text-xs">
                <td />
                <td className="px-3 py-2 font-semibold text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <ModeIcon
                      className={cn(
                        "size-3.5",
                        milling
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400",
                      )}
                    />
                    إجمالي {toSystemDigits(lines.length)} {lines.length === 1 ? "صنف" : "أصناف"}
                  </span>
                </td>
                <td />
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
                <td />
                <td className="text-center">
                  {onRequestAdd && !locked && (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={onRequestAdd}
                      title="إضافة صنف آخر"
                      aria-label="إضافة صنف آخر"
                      className="inline-grid size-7 place-items-center rounded-lg text-emerald-600 transition hover:bg-emerald-500/10 dark:text-emerald-400"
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
          const over = line.overBags || line.overKg;
          const raw = isRawGrainClass(line.itemClass);
          return (
            <div
              key={line.key}
              className={cn(
                "relative overflow-hidden rounded-xl border bg-surface p-2.5 shadow-xs",
                over ? "border-rose-500/40" : "border-border/70",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "absolute inset-y-0 start-0 w-[3px]",
                  over ? "bg-rose-500" : raw ? "bg-amber-500/70" : "bg-emerald-500/70",
                )}
              />
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  <CustodyGrainAvatar size="xs" variant={raw ? "grain" : "product"} />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-bold text-foreground">
                      <span className="me-1 font-mono text-[11px] text-muted-foreground">
                        {toSystemDigits(row + 1)}.
                      </span>
                      {line.name}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                      <CustodyClassBadge itemClass={line.itemClass} />
                      <span>
                        المتاح {fmtGrainQty(line.available?.bags ?? 0)} كيس ·{" "}
                        {fmtGrainQty(line.available?.kg ?? 0)} كجم
                      </span>
                    </div>
                  </div>
                </div>
                {actions(line, row)}
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="block text-[10px] font-semibold text-muted-foreground">
                    {copy.bags}
                  </span>
                  {bagsInput(line, row, true)}
                </label>
                <label className="space-y-0.5">
                  <span className="block text-[10px] font-semibold text-muted-foreground">
                    {copy.kg}
                  </span>
                  {kgInput(line, row, true)}
                </label>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-emerald-500/[0.06] px-2 py-1 text-[10.5px]">
                <span className="text-muted-foreground">{copy.after}</span>
                <span className="text-end">{remainingCell(line)}</span>
              </div>
            </div>
          );
        })}
        <div className="flex items-center justify-between rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 text-xs">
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
