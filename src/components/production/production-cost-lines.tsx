/**
 * بنود التكاليف المباشرة لتشغيلة الإنتاج — بنفس أسلوب بنود المواد والنواتج.
 *
 * البند يُختار من الباحث الموحّد (بند التكلفة أو مصروف مسجّل مسبقاً) ويظهر هنا
 * بنداً ثابتاً: لا قائمة لتغيير البند داخل السطر. داخل السطر فقط المبلغ وطريقة
 * السداد والبيان. أجور العمالة المباشرة تبقى محسوبة تلقائياً (وحدات × أجر).
 *
 * المفاتيح: Enter من المبلغ إلى البيان ثم إلى السطر التالي، وبعد آخر سطر ينتقل
 * التركيز إلى القسم التالي (onExitForward).
 */
import * as React from "react";
import {
  Coins,
  Fuel,
  HardHat,
  Package2,
  Receipt,
  Trash2,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/components/milling/milling-ui";
import { toSystemDigits } from "@/lib/format-preferences";
import { AmountInput } from "@/components/ui/amount-input";
import { DynamicPaymentSelector } from "@/components/ui/payment-method/dynamic-payment-selector";
import type { PaymentSettlementSelection } from "@/lib/payments/treasury-types";
import {
  focusLineRowStart,
  handleLineCellNavigation,
  handleLineVerticalNavigation,
  lineCellProps,
  LINE_GRID_ATTRIBUTE,
} from "@/lib/keyboard/line-grid-navigation";
import { ProductionToneAvatar } from "./production-section";

/** أيقونة بند التكلفة حسب حسابه: 5251 عمالة، 5252 وقود، 5253 تعبئة غير مخزنية. */
export function costIconFor(code?: string | null): LucideIcon {
  if (code === "5251") return HardHat;
  if (code === "5252") return Fuel;
  if (code === "5253") return Package2;
  return Coins;
}

export interface ProductionCostLine {
  index: number;
  key: string;
  /** direct: تكلفة تُسدَّد الآن، expense: مصروف مسجّل مسبقاً يُحمَّل على التشغيلة. */
  kind: "direct" | "expense";
  name: string;
  code?: string | null;
  amount: string;
  paymentMethod?: string;
  settlement?: PaymentSettlementSelection;
  note: string;
  /** مرجع المصروف المسجل (للبند expense). */
  reference?: string | null;
  /** أجور العمالة التلقائية. */
  autoLabor?: boolean;
  /** معادلة الاحتساب التلقائي (مثلاً: 12 وحدة × 100). */
  autoHint?: string | null;
  /** يُعرض زر إعادة الاحتساب عندما يكون السطر سطر أجور عُدّل يدوياً. */
  canRecalc?: boolean;
}

export interface ProductionCostLinesGridProps {
  lines: ProductionCostLine[];
  currency: string;
  focusLineKey?: string | null;
  focusLineRequest?: number;
  onAmountChange: (line: ProductionCostLine, amount: string) => void;
  onPaymentChange: (line: ProductionCostLine, method: string) => void;
  onSettlementChange: (line: ProductionCostLine, settlement: PaymentSettlementSelection) => void;
  onNoteChange: (line: ProductionCostLine, note: string) => void;
  onRecalc?: (line: ProductionCostLine) => void;
  onRemove: (line: ProductionCostLine) => void;
  onExitForward?: () => void;
}

const amountClass =
  "h-8 rounded-lg border-border/70 bg-surface px-2 text-center text-xs font-black text-sky-700 dark:text-sky-300 [direction:ltr]";
const noteClass =
  "h-8 w-full rounded-lg border border-border/70 bg-surface px-2 text-[11.5px] text-foreground outline-none transition placeholder:text-muted-foreground/60 focus:border-sky-500/60 focus:ring-2 focus:ring-sky-500/15";

function NameCell({
  line,
  onRecalc,
}: {
  line: ProductionCostLine;
  onRecalc?: (line: ProductionCostLine) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <ProductionToneAvatar
        tone="sky"
        size="xs"
        icon={line.kind === "expense" ? Receipt : costIconFor(line.code)}
      />
      <div className="min-w-0">
        <span className="block truncate text-[13px] font-semibold text-foreground">
          {line.name}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
          {line.code && <span className="font-mono">{toSystemDigits(line.code)}</span>}
          {line.kind === "expense" ? (
            <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1 text-[9px] font-semibold text-sky-700 dark:text-sky-300">
              مصروف مسجّل{line.reference ? ` · ${line.reference}` : ""}
            </span>
          ) : null}
          {line.autoHint ? (
            line.autoLabor ? (
              <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1 text-[9px] font-bold text-primary">
                <Wand2 className="size-2.5" /> تلقائي · {line.autoHint}
              </span>
            ) : line.canRecalc && onRecalc ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onRecalc(line)}
                title="إعادة الاحتساب التلقائي"
                className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-muted px-1 text-[9px] font-bold text-muted-foreground ring-1 ring-border hover:text-primary"
              >
                <Wand2 className="size-2.5" /> يدوي · {line.autoHint}
              </button>
            ) : null
          ) : null}
        </span>
      </div>
    </div>
  );
}

export function ProductionCostLinesGrid({
  lines,
  currency,
  focusLineKey,
  focusLineRequest = 0,
  onAmountChange,
  onPaymentChange,
  onSettlementChange,
  onNoteChange,
  onRecalc,
  onRemove,
  onExitForward,
}: ProductionCostLinesGridProps) {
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
  const total = lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);

  const amountField = (line: ProductionCostLine, row: number) =>
    line.kind === "expense" ? (
      <span className="block text-center font-mono text-xs font-black tabular-nums text-sky-700 dark:text-sky-300">
        {fmtNum(Number(line.amount) || 0)}
      </span>
    ) : (
      <AmountInput
        value={line.amount === "" ? null : Number(line.amount)}
        onValueChange={(v) => onAmountChange(line, v == null ? "" : String(v))}
        min={0}
        currencySymbol=""
        showInWords={false}
        hideClear
        placeholder="0"
        onFocus={(e) => {
          setActiveRow(row);
          e.currentTarget.select();
        }}
        onKeyDown={handleKeyDown}
        {...lineCellProps(row, "qty")}
        aria-label={`مبلغ ${line.name}`}
        className={amountClass}
      />
    );

  const paymentField = (line: ProductionCostLine) =>
    line.kind === "expense" ? (
      <span className="block truncate text-center text-[10.5px] text-muted-foreground">
        مسدّد عند تسجيله
      </span>
    ) : (
      <DynamicPaymentSelector
        context="expenses"
        value={line.paymentMethod ?? "cash"}
        onChange={(method) => onPaymentChange(line, method)}
        settlement={line.settlement ?? { method: "cash", paymentMethodId: "cash" }}
        onSettlementChange={(s) => onSettlementChange(line, s)}
        includeCredit
        hideTriggerAccountCode
        className="min-w-0"
        triggerClassName="h-9 gap-1.5 rounded-lg border-border/70 bg-surface px-1.5 text-[11px] [&_[aria-hidden=true].size-7]:size-6"
      />
    );

  const noteField = (line: ProductionCostLine, row: number) => (
    <input
      value={line.note}
      onChange={(e) => onNoteChange(line, e.target.value)}
      onFocus={() => setActiveRow(row)}
      onKeyDown={handleKeyDown}
      {...lineCellProps(row, "amount")}
      placeholder="بيان (اختياري)"
      aria-label={`بيان ${line.name}`}
      className={noteClass}
    />
  );

  const removeButton = (line: ProductionCostLine, row: number) => (
    <button
      type="button"
      tabIndex={-1}
      onClick={() => onRemove(line)}
      title="حذف البند"
      aria-label={`حذف البند ${row + 1}`}
      className="grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground/70 transition hover:bg-rose-500/10 hover:text-rose-500"
    >
      <Trash2 className="size-3.5" />
    </button>
  );

  return (
    <div ref={gridRef} data-form-nav-skip {...{ [LINE_GRID_ATTRIBUTE]: "" }}>
      {/* الجدول — الشاشات المتوسطة فأكبر */}
      <div className="hidden overflow-hidden rounded-2xl border border-border/80 bg-surface shadow-xs md:block">
        <table className="w-full table-fixed border-collapse text-right text-xs">
          <thead className="bg-muted">
            <tr className="border-b border-border/70 text-[11px] font-semibold text-muted-foreground">
              <th className="w-10 px-2 py-2.5 text-center">م</th>
              <th className="px-3 py-2.5 text-start">بند التكلفة</th>
              <th className="w-32 px-2 py-2.5 text-center">المبلغ</th>
              <th className="w-52 px-2 py-2.5 text-center">طريقة السداد</th>
              <th className="w-[22%] px-2 py-2.5 text-center">البيان</th>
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
                  activeRow === row ? "bg-sky-500/[0.05]" : "hover:bg-muted/30",
                )}
              >
                <td className="px-2 py-2 text-center font-mono text-[11px] text-muted-foreground">
                  {toSystemDigits(row + 1)}
                </td>
                <td className="px-3 py-2">
                  <NameCell line={line} onRecalc={onRecalc} />
                </td>
                <td className="px-2 py-2">{amountField(line, row)}</td>
                <td className="px-2 py-2">{paymentField(line)}</td>
                <td className="px-2 py-2">{noteField(line, row)}</td>
                <td className="px-2 py-2 text-center">{removeButton(line, row)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted">
            <tr className="border-t border-border/70 text-xs">
              <td />
              <td className="px-3 py-2 font-semibold text-muted-foreground">
                إجمالي {toSystemDigits(lines.length)} بند
              </td>
              <td className="px-2 py-2 text-center font-mono text-sm font-black text-foreground">
                {fmtNum(total)}
              </td>
              <td className="px-2 py-2 text-center text-[10px] text-muted-foreground">
                {currency}
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      {/* بطاقات مدمجة — الجوال */}
      <div className="space-y-2 md:hidden">
        {lines.map((line, row) => (
          <div
            key={line.key}
            className="relative rounded-xl border border-border/70 bg-surface p-2.5 shadow-xs"
          >
            <span
              aria-hidden
              className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-sky-500/70"
            />
            <div className="flex items-start justify-between gap-2">
              <NameCell line={line} onRecalc={onRecalc} />
              {removeButton(line, row)}
            </div>
            <div className="mt-2 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-1.5">
              {amountField(line, row)}
              {paymentField(line)}
            </div>
            <div className="mt-1.5">{noteField(line, row)}</div>
          </div>
        ))}
        <div className="flex items-center justify-between rounded-xl border border-sky-500/20 bg-sky-500/[0.05] px-3 py-2 text-xs">
          <span className="font-semibold text-muted-foreground">
            {toSystemDigits(lines.length)} بند
          </span>
          <span className="font-mono font-black text-foreground">
            {fmtNum(total)} {currency}
          </span>
        </div>
      </div>
    </div>
  );
}
