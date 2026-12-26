import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { nestApi } from "@/lib/api/nest-client";
import { useCurrencies } from "@/hooks/use-currencies";
import { convertBaseToDisplay } from "@/lib/currency/display-currency";
import { todayKey } from "@/lib/time/business-date";
import { displayBaseCurrency } from "@/lib/currency/base-currency";

/**
 * عرض التقارير بعملة العرض (Presentation Currency).
 *
 * التقارير تُجمَّع بالأساسي دائماً؛ وعند اختيار عملة عرض أجنبية يُجلب السعر
 * الفعّال اليوم ويُحوَّل المبلغ للعرض فقط (base / rate) دون تغيير البيانات.
 */
export function useDisplayCurrency() {
  const { baseCurrency } = useCurrencies();
  const [displayCurrency, setDisplayCurrencyState] = useState<string>("");

  const base = displayBaseCurrency(baseCurrency);
  const target = (displayCurrency || base).toUpperCase();
  const isSameCurrency = target === base;

  const rateQuery = useQuery({
    queryKey: ["currency", "effective-rate", target, base],
    queryFn: async () => {
      const res = await nestApi.currency.getEffectiveRate(target, base, todayKey());
      return res.rate;
    },
    enabled: !isSameCurrency,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const rate = isSameCurrency ? 1 : (rateQuery.data ?? NaN);
  const rateReady = isSameCurrency || Number.isFinite(rate);

  const convert = useMemo(() => {
    return (baseAmount: number): number => {
      if (isSameCurrency) return baseAmount;
      if (!Number.isFinite(rate) || rate <= 0) return NaN;
      return convertBaseToDisplay(baseAmount, rate, false);
    };
  }, [isSameCurrency, rate]);

  const setDisplayCurrency = (code: string) => {
    const c = (code || "").trim().toUpperCase();
    setDisplayCurrencyState(c === base ? "" : c);
  };

  return {
    baseCurrency: base,
    displayCurrency: target,
    setDisplayCurrency,
    isSameCurrency,
    rate,
    rateReady,
    rateError: rateQuery.error as Error | null,
    convert,
  };
}
