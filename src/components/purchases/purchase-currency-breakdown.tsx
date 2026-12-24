import { ArrowLeftRight } from "lucide-react";
import { money } from "@/lib/format";
import { toSystemDigits } from "@/lib/format-preferences";
import { cn } from "@/lib/utils";

export interface PurchaseCurrencyBreakdownProps {
  isRtl: boolean;
  baseCurrency: string;
  documentCurrency: string;
  documentRate: number;
  paymentCurrency: string;
  paymentRate: number;
  totalBase: number;
  paidOriginal: number;
  paidBase: number;
  remainingBase: number;
  className?: string;
}

/**
 * تفصيل الصرف لفاتورة الشراء أثناء الإدخال: كم يدفع بعملة الدفع، وما يقابله بالأساسي،
 * وكم يبقى آجلًا بعملة الدفع وبالأساسي. لا يظهر إلا إذا كانت هناك عملة أجنبية.
 */
export function PurchaseCurrencyBreakdown({
  isRtl,
  baseCurrency,
  documentCurrency,
  documentRate,
  paymentCurrency,
  paymentRate,
  totalBase,
  paidOriginal,
  paidBase,
  remainingBase,
  className,
}: PurchaseCurrencyBreakdownProps) {
  const base = baseCurrency.toUpperCase();
  const doc = documentCurrency.toUpperCase();
  const pay = paymentCurrency.toUpperCase();
  if (doc === base && pay === base) return null;
  const fmt = (n: number, c: string) => toSystemDigits(money(n, c));
  const rateText = (c: string, r: number) =>
    `1 ${c} = ${toSystemDigits(String(Math.round(r * 10000) / 10000))} ${base}`;
  const remainingPay =
    pay === base ? remainingBase : Math.round((remainingBase / paymentRate) * 100) / 100;
  const rows: Array<{ label: string; value: string; tone?: string }> = [
    ...(pay !== base
      ? [{ label: isRtl ? `سعر ${pay}` : `${pay} rate`, value: rateText(pay, paymentRate) }]
      : []),
    ...(doc !== base && doc !== pay
      ? [
          {
            label: isRtl ? `سعر ${doc} (المستند)` : `${doc} (document)`,
            value: rateText(doc, documentRate),
          },
        ]
      : []),
    { label: isRtl ? "الإجمالي بالأساسي" : "Total in base", value: fmt(totalBase, base) },
    {
      label: isRtl ? `المدفوع (${pay})` : `Paid (${pay})`,
      value: fmt(paidOriginal, pay),
      tone: "text-emerald-700 dark:text-emerald-300",
    },
    ...(pay !== base
      ? [
          {
            label: isRtl ? "المدفوع بعد الصرف" : "Paid after exchange",
            value: fmt(paidBase, base),
            tone: "text-emerald-700 dark:text-emerald-300",
          },
        ]
      : []),
    ...(remainingBase > 0
      ? [
          ...(pay !== base
            ? [
                {
                  label: isRtl ? `المتبقي آجل (${pay})` : `Credit due (${pay})`,
                  value: fmt(remainingPay, pay),
                  tone: "text-amber-700 dark:text-amber-300",
                },
              ]
            : []),
          {
            label: isRtl ? "المتبقي آجل بالأساسي" : "Credit due in base",
            value: fmt(remainingBase, base),
            tone: "text-amber-700 dark:text-amber-300",
          },
        ]
      : []),
  ];
  return (
    <div
      className={cn(
        "rounded-lg border border-primary/20 bg-primary/[0.04] px-2.5 py-2 text-[10px]",
        className,
      )}
      data-testid="purchase-currency-breakdown"
    >
      <div className="mb-1 flex items-center gap-1 font-bold text-primary">
        <ArrowLeftRight className="size-3" />
        {isRtl ? "تفصيل الصرف" : "Exchange breakdown"}
      </div>
      <dl className="space-y-0.5">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd
              className={cn("font-mono font-bold tabular-nums text-foreground", row.tone)}
              dir="ltr"
            >
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
