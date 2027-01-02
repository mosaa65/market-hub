import { useCurrencies } from "@/hooks/use-currencies";
import { withCurrencySymbol } from "@/lib/format";

/**
 * مبدّل عملة عرض التقارير — يُستخدم في صفحات ميزان المراجعة/الميزانية/قائمة الدخل.
 * يعرض دائماً العملة الأساسية + خيارات العملات الأجنبية من الكتالوج.
 */
export function DisplayCurrencyToggle({
  displayCurrency,
  baseCurrency,
  onChange,
  isSameCurrency,
  rate,
  rateReady,
  isAr,
}: {
  displayCurrency: string;
  baseCurrency: string;
  onChange: (code: string) => void;
  isSameCurrency: boolean;
  rate: number;
  rateReady: boolean;
  isAr?: boolean;
}) {
  const { activeCurrencies } = useCurrencies();
  const options = activeCurrencies.filter((c) => c.code !== baseCurrency);

  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">{isAr ? "عرض بعملة:" : "Show in:"}</span>
      <select
        value={displayCurrency}
        onChange={(e) => onChange(e.target.value)}
        aria-label={isAr ? "عملة العرض" : "Display currency"}
        className="h-9 rounded-md border border-border bg-background px-2 text-xs font-medium"
      >
        <option value={baseCurrency}>{baseCurrency}</option>
        {options.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code}
          </option>
        ))}
      </select>
      {!isSameCurrency && (
        <span className="text-[11px] text-muted-foreground">
          {rateReady
            ? `1 ${displayCurrency} = ${withCurrencySymbol(rate.toLocaleString("en-US", { maximumFractionDigits: 6 }), baseCurrency)}`
            : isAr
              ? "جارٍ جلب السعر…"
              : "Loading rate…"}
        </span>
      )}
    </div>
  );
}
