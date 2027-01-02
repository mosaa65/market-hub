import { withCurrencySymbol } from "@/lib/format";
import type { ReactNode } from "react";
import { ArrowLeftRight, Package } from "lucide-react";

import { cn } from "@/lib/utils";
import { toSystemDigits } from "@/lib/format-preferences";

/**
 * InvoiceSettlementCard — بطاقة الإجماليات الموحدة أسفل لوحة الفاتورة (البيع والشراء).
 *
 * تجمع ما كان بطاقتين متكررتين (بطاقة الإجماليات + بطاقة «صافي الفاتورة») في بطاقة واحدة
 * بنفس هوية `PosTotalsCard`:
 *   • سطر علوي واحد: عدد البنود · إجمالي الكميات.
 *   • صفوف تظهر فقط عند وجود قيمة (الخصم، التكاليف، الربح…) — لا مجموع فرعي يكرر الصافي.
 *   • المدفوع، وتحته مباشرة سطر الصرف المختصر عند الدفع بعملة أخرى:
 *       ⇄ 1 SAR = 140 YER           ≈ 5,000.00 ر.ي
 *   • المتبقي/الباقي فقط عندما يكون أكبر من صفر.
 *   • الصافي رقمًا بارزًا، ثم شريط نسبة السداد مع النسبة — بلا شارة حالة ولا سطر مدفوع/متبقٍ مكرر.
 */

export type SettlementTone = "default" | "amber" | "sky" | "emerald" | "rose";

export interface SettlementRow {
  label: ReactNode;
  value: ReactNode;
  tone?: SettlementTone;
  className?: string;
}

export interface SettlementExchange {
  /** مثال: «1 SAR = 140.00 YER» */
  rate: string;
  /** المدفوع بعد الصرف بعملة المستند، مثال: «≈ 5,000.00 ر.ي» */
  converted: string;
}

export interface InvoiceSettlementCardProps {
  isRtl: boolean;
  lineCount: number;
  totalQuantity?: number;
  rows?: SettlementRow[];
  paidLabel: string;
  paidValue: ReactNode;
  exchange?: SettlementExchange | null;
  /** صفوف بعد المدفوع (الرصيد المخصوم، المتبقي، الباقي). */
  afterPaidRows?: SettlementRow[];
  totalLabel: string;
  total: ReactNode;
  /** تلميحات قصيرة تحت الصافي (المعادل بالأساسي، شامل التكاليف…). */
  totalHints?: Array<string | null | undefined | false>;
  /** نسبة السداد من 0 إلى 1. */
  paidRatio: number;
  showProgress?: boolean;
  className?: string;
}

const TONE: Record<SettlementTone, string> = {
  default: "",
  amber: "text-amber-700 dark:text-amber-300",
  sky: "text-sky-700 dark:text-sky-300",
  emerald: "text-emerald-700 dark:text-emerald-300",
  rose: "text-rose-700 dark:text-rose-300",
};

function Row({ row, strong }: { row: SettlementRow; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 py-1 text-xs",
        TONE[row.tone ?? "default"],
        row.className,
      )}
    >
      <span className={cn("min-w-0 truncate", row.tone ? "" : "text-muted-foreground")}>
        {row.label}
      </span>
      <span
        className={cn(
          "shrink-0 font-mono tabular-nums [unicode-bidi:isolate]",
          strong ? "font-semibold" : "font-medium",
        )}
      >
        {row.value}
      </span>
    </div>
  );
}

export function InvoiceSettlementCard({
  isRtl,
  lineCount,
  totalQuantity,
  rows = [],
  paidLabel,
  paidValue,
  exchange,
  afterPaidRows = [],
  totalLabel,
  total,
  totalHints = [],
  paidRatio,
  showProgress = true,
  className,
}: InvoiceSettlementCardProps) {
  const ratio = Number.isFinite(paidRatio) ? Math.min(1, Math.max(0, paidRatio)) : 0;
  const pct = Math.round(ratio * 100);
  const hints = totalHints.filter(Boolean) as string[];
  const qty = Math.round((totalQuantity ?? 0) * 1000) / 1000;

  return (
    <section
      className={cn(
        "rounded-2xl border border-primary/20 bg-primary/[0.055] px-3 py-2 text-card-foreground shadow-sm dark:border-primary/30 dark:bg-primary/[0.12]",
        className,
      )}
    >
      {/* عدد البنود · الكميات — سطر واحد */}
      <div className="flex items-center gap-1.5 border-b border-primary/15 pb-1.5 text-[11px] text-muted-foreground dark:border-primary/25">
        <Package className="size-3.5 shrink-0 text-primary/70" />
        <span>
          <strong className="font-mono font-bold text-foreground">
            {toSystemDigits(lineCount)}
          </strong>{" "}
          {isRtl ? "بند" : lineCount === 1 ? "line" : "lines"}
        </span>
        {totalQuantity !== undefined && (
          <>
            <span className="size-1 rounded-full bg-muted-foreground/40" aria-hidden />
            <span>
              <strong className="font-mono font-bold text-foreground">
                {toSystemDigits(String(qty))}
              </strong>{" "}
              {isRtl ? "كمية" : "qty"}
            </span>
          </>
        )}
      </div>

      <div className="divide-y divide-primary/10 dark:divide-primary/20">
        {rows.map((row, index) => (
          <Row key={`r-${index}`} row={row} />
        ))}
        <div>
          <Row row={{ label: paidLabel, value: paidValue }} strong />
          {exchange ? (
            <div
              className="-mt-0.5 flex items-center justify-between gap-2 pb-1 text-[10.5px]"
              title={isRtl ? "تفاصيل الصرف" : "Exchange details"}
            >
              <span className="inline-flex min-w-0 items-center gap-1 text-primary">
                <ArrowLeftRight className="size-3 shrink-0" />
                <span dir="ltr" className="truncate font-mono font-semibold">
                  {toSystemDigits(exchange.rate)}
                </span>
              </span>
              <span className="shrink-0 font-mono font-semibold text-muted-foreground [unicode-bidi:isolate]">
                {toSystemDigits(exchange.converted)}
              </span>
            </div>
          ) : null}
        </div>
        {afterPaidRows.map((row, index) => (
          <Row key={`a-${index}`} row={row} strong />
        ))}
      </div>

      {/* الصافي + شريط نسبة السداد */}
      <div className="mt-0.5 border-t border-primary/20 pt-1.5 dark:border-primary/30">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-foreground">{totalLabel}</span>
          <span className="shrink-0 font-mono text-xl font-black leading-tight tabular-nums text-primary [unicode-bidi:isolate]">
            {total}
          </span>
        </div>
        {hints.length > 0 && (
          <p className="truncate text-end text-[10px] font-medium text-muted-foreground">
            {hints.map((h) => toSystemDigits(h)).join(" · ")}
          </p>
        )}
        {showProgress && (
          <div className="mt-1.5 flex items-center gap-2" aria-hidden>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-primary/10 dark:bg-primary/20">
              <div
                className="h-full rounded-full bg-gradient-to-l from-emerald-500 to-emerald-400 transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span
              className={cn(
                "w-9 shrink-0 text-end font-mono text-[10px] font-bold tabular-nums",
                pct >= 100 ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
              )}
            >
              {toSystemDigits(`${pct}%`)}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

/** زر الإصدار الموحد للبيع والشراء: نفس الألوان، ونفس تغيّر اللون عند المرور والتركيز. */
export function settlementSubmitClass(state: { hasCredit: boolean; balanced: boolean }): string {
  return cn(
    "inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-bold shadow-md transition-all duration-150",
    "hover:-translate-y-px hover:shadow-lg active:translate-y-0 active:scale-[0.99]",
    "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-offset-2 focus-visible:ring-offset-card",
    "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
    // لون واحد موحّد للمبيعات والمشتريات (آجل أو نقدي) — لا برتقالي؛ حالة الآجل يوضحها سطر المتبقي.
    state.hasCredit || state.balanced
      ? "bg-primary text-primary-foreground shadow-primary/20 hover:bg-primary/90 hover:shadow-primary/30 focus-visible:ring-primary/40"
      : "bg-foreground text-background hover:bg-foreground/85 focus-visible:ring-primary/40",
  );
}

/**
 * سطر سعر الصرف المختصر بين عملة الدفع وعملة المستند، دائمًا بالاتجاه الذي يعطي رقمًا ≥ 1
 * (1 SAR = 140 YER بدل 1 YER = 0.0071 SAR). `payToDoc` = قيمة وحدة الدفع بعملة المستند.
 */
export function formatExchangeLabel(
  paymentCurrency: string,
  documentCurrency: string,
  payToDoc: number,
): string | null {
  const factor = Number(payToDoc);
  if (!Number.isFinite(factor) || factor <= 0 || paymentCurrency === documentCurrency) return null;
  const fmt = (n: number) =>
    (Math.round(n * 10000) / 10000).toLocaleString("en-US", { maximumFractionDigits: 4 });
  return factor >= 1
    ? `1 ${paymentCurrency} = ${withCurrencySymbol(fmt(factor), documentCurrency)}`
    : `1 ${documentCurrency} = ${withCurrencySymbol(fmt(1 / factor), paymentCurrency)}`;
}
