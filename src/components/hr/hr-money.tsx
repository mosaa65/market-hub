import { Ltr } from "@/components/ltr-value";
import { useCompanyCurrency } from "@/hooks/use-company-currency";
import { getCurrencySymbol } from "@/lib/currencies";
import { toSystemDigits, formatAmountNumber } from "@/lib/format-preferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";
export interface HrMoneyProps {
  amount: number;
  negative?: boolean;
  currency?: string;
  className?: string;
  symbolClassName?: string;
}

/**
 * تنسيق المبالغ في واجهات الموارد البشرية:
 * - في الواجهة العربية (RTL): الرقم يميناً (مع عزل الإشارة السالبة LTR) ورمز العملة يساراً ("50,000 ر.ي" → ر.ي على الشمال).
 * - في الواجهة الإنجليزية (LTR): الرقم يساراً والرمز يميناً.
 */
export function HrMoney({
  amount,
  negative = false,
  currency,
  className,
  symbolClassName,
}: HrMoneyProps) {
  const { lang } = useI18n();
  const isRtl = lang === "ar";
  const { currencyCode: companyCode, currencySymbol } = useCompanyCurrency();

  const resolvedNegative = negative || amount < 0;
  const absValue = Math.abs(Number(amount) || 0);
  const formatted = toSystemDigits(formatAmountNumber(absValue));
  const resolvedSymbol = currency
    ? getCurrencySymbol(currency, isRtl ? "ar-YE" : "en")
    : currencySymbol ||
      getCurrencySymbol(companyCode || FALLBACK_BASE_CURRENCY, isRtl ? "ar-YE" : "en");

  return (
    <span
      dir={isRtl ? "rtl" : "ltr"}
      className={cn("inline-flex items-baseline gap-1 whitespace-nowrap", className)}
    >
      <Ltr className="tabular-nums">
        {resolvedNegative ? "−" : ""}
        {formatted}
      </Ltr>
      <span className={cn("text-[0.86em] font-semibold opacity-85", symbolClassName)}>
        {resolvedSymbol}
      </span>
    </span>
  );
}
