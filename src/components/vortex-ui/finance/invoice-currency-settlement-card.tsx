import { ArrowLeftRight, Coins } from "lucide-react";
import type { CurrencySettlement } from "@/lib/currency/purchase-currency";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

/**
 * بطاقة «العملة والصرف» في تفاصيل الفاتورة: عملة المستند وسعره، وكل دفعة بطريقتها
 * وعملتها ومبلغها الأصلي وما يقابله بالأساسي، والمتبقي الآجل بكل عملة دفع وبالأساسي.
 */
export function InvoiceCurrencySettlementCard({
  settlement,
  isRtl,
}: {
  settlement: CurrencySettlement;
  isRtl: boolean;
}) {
  const base = settlement.baseCurrency;
  const fmt = (n: number, c: string) => toSystemDigits(money(n, c));
  const rate = (c: string, r: number) =>
    `1 ${c} = ${toSystemDigits(String(Math.round(r * 10000) / 10000))} ${base}`;
  const s = settlement;

  const Row = ({ label, value, tone }: { label: string; value: string; tone?: string }) => (
    <div className="flex items-center justify-between gap-3 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn("font-mono font-bold tabular-nums text-foreground", tone)} dir="ltr">
        {value}
      </span>
    </div>
  );

  return (
    <div
      className="rounded-2xl border border-primary/20 bg-card p-4 space-y-3"
      data-testid="invoice-currency-settlement"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-xs font-bold text-foreground">
          <ArrowLeftRight className="size-4 text-primary" />
          {isRtl ? "العملة والصرف" : "Currency & exchange"}
        </span>
        <span className="rounded-full border border-border/70 bg-muted/40 px-2 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
          {isRtl ? "الأساسية" : "Base"} {base}
        </span>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl bg-muted/30 px-3 py-2">
          <Row label={isRtl ? "عملة الفاتورة" : "Invoice currency"} value={s.documentCurrency} />
          {s.isForeignDocument && (
            <>
              <Row
                label={isRtl ? "سعر الصرف" : "Rate"}
                value={rate(s.documentCurrency, s.documentRate)}
              />
              <Row
                label={isRtl ? `الإجمالي (${s.documentCurrency})` : `Total (${s.documentCurrency})`}
                value={fmt(s.totalDocument, s.documentCurrency)}
              />
            </>
          )}
          <Row
            label={isRtl ? "الإجمالي بالأساسي" : "Total in base"}
            value={fmt(s.totalBase, base)}
          />
          <Row
            label={isRtl ? "المدفوع بالأساسي بعد الصرف" : "Paid in base (after exchange)"}
            value={fmt(s.paidBase, base)}
            tone="text-emerald-700 dark:text-emerald-300"
          />
          {s.advanceAppliedBase > 0 && (
            <Row
              label={isRtl ? "رصيد مسبق مطبّق" : "Advance applied"}
              value={fmt(s.advanceAppliedBase, base)}
            />
          )}
          <Row
            label={isRtl ? "المتبقي آجل بالأساسي" : "Credit due in base"}
            value={fmt(s.remainingBase, base)}
            tone={s.remainingBase > 0 ? "text-amber-700 dark:text-amber-300" : undefined}
          />
          {s.isForeignDocument && (
            <Row
              label={
                isRtl ? `المتبقي آجل (${s.documentCurrency})` : `Credit due (${s.documentCurrency})`
              }
              value={fmt(s.remainingDocument, s.documentCurrency)}
              tone={s.remainingBase > 0 ? "text-amber-700 dark:text-amber-300" : undefined}
            />
          )}
        </div>

        <div className="space-y-2">
          {s.legs.length === 0 ? (
            <p className="rounded-xl bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              {isRtl
                ? "لا توجد دفعات نقدية — الفاتورة آجلة بالكامل."
                : "No cash payments — fully on credit."}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {s.legs.map((leg, i) => (
                <li
                  key={`${leg.currency}-${i}`}
                  className="rounded-xl bg-muted/30 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 font-semibold text-foreground">
                        <Coins className="size-3.5 text-primary" />
                        {leg.methodLabel}
                        <span className="rounded bg-primary/10 px-1.5 font-mono text-[10px] text-primary">
                          {leg.currency}
                        </span>
                      </span>
                      {leg.vesselName && (
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {leg.vesselName}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-end" dir="ltr">
                      <span className="block font-mono font-bold text-foreground">
                        {fmt(leg.originalAmount, leg.currency)}
                      </span>
                      {leg.isForeign && (
                        <span className="block font-mono text-[10px] text-muted-foreground">
                          ≈ {fmt(leg.baseAmount, base)} · {rate(leg.currency, leg.rate)}
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {s.remainingBase > 0 &&
            s.byCurrency
              .filter((row) => row.currency !== base && row.currency !== s.documentCurrency)
              .map((row) => (
                <div
                  key={`${row.currency}-${row.rate}`}
                  className="flex items-center justify-between rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs"
                >
                  <span className="text-amber-800 dark:text-amber-200">
                    {isRtl
                      ? `المتبقي آجل بعملة الدفع (${row.currency})`
                      : `Credit due in ${row.currency}`}
                  </span>
                  <span
                    className="font-mono font-bold text-amber-800 dark:text-amber-200"
                    dir="ltr"
                  >
                    {fmt(row.remainingInCurrency, row.currency)}
                  </span>
                </div>
              ))}
        </div>
      </div>
    </div>
  );
}
