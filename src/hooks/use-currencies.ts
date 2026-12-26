import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { registerCurrencyDecimals } from "@/lib/number-format-settings";
import { nestApi } from "@/lib/api/nest-client";
import { FALLBACK_BASE_CURRENCY } from "@/lib/currency/base-currency";

export interface CurrencyRow {
  code: string;
  name_ar: string;
  name_en: string;
  symbol: string;
  decimal_places: number;
  is_active: boolean;
  is_system: boolean;
  sort_order: number;
  last_rate: number | null;
  last_rate_date: string | null;
}

export interface ExchangeRateRow {
  id: string;
  from_currency: string;
  to_currency: string;
  rate: number;
  effective_date: string;
  source: string | null;
  created_at: string;
  created_by?: string | null;
  created_by_name?: string | null;
}

const CURRENCIES_KEY = ["currency", "list"] as const;
const RATES_KEY = ["currency", "rates"] as const;

/** قائمة العملات + العملة الأساسية + آخر سعر صرف لكل عملة. */
export function useCurrencies(enabled = true) {
  const query = useQuery({
    queryKey: CURRENCIES_KEY,
    queryFn: async () => {
      const res = await nestApi.currency.listCurrencies();
      registerCurrencyDecimals(res.currencies ?? []);
      return {
        baseCurrency: res.baseCurrency,
        currencies: (res.currencies ?? []) as CurrencyRow[],
      };
    },
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const currencies = query.data?.currencies ?? [];
  return {
    currencies,
    activeCurrencies: currencies.filter((c) => c.is_active),
    baseCurrency: query.data?.baseCurrency ?? FALLBACK_BASE_CURRENCY,
    isLoading: query.isLoading,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}

/** تعديل بيانات عملة (الاسم/الرمز/الكسور/التفعيل). */
export function useUpdateCurrency() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      code: string;
      name_ar?: string;
      name_en?: string;
      symbol?: string;
      decimal_places?: number;
      is_active?: boolean;
    }) => nestApi.currency.updateCurrency(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CURRENCIES_KEY });
    },
  });
}

export function useCreateCurrency() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      code: string;
      name_ar: string;
      name_en: string;
      symbol: string;
      decimal_places: number;
    }) => nestApi.currency.createCurrency(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CURRENCIES_KEY });
    },
  });
}

export function useSetBaseCurrency() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => nestApi.currency.setBaseCurrency(code),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: CURRENCIES_KEY });
    },
  });
}

export function useCurrencyAudit(enabled = true) {
  const query = useQuery({
    queryKey: ["currency", "audit"],
    queryFn: async () => (await nestApi.currency.listCurrencyAudit(200)).audit ?? [],
    enabled,
    staleTime: 30 * 1000,
  });
  return {
    audit: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}

/** سجل أسعار الصرف التاريخي. */
export function useExchangeRates(
  filter?: { from?: string; to?: string; limit?: number },
  enabled = true,
) {
  const query = useQuery({
    queryKey: [...RATES_KEY, filter?.from ?? "", filter?.to ?? "", filter?.limit ?? 200],
    queryFn: async () => {
      const res = await nestApi.currency.listRates(filter);
      return (res.rates ?? []) as ExchangeRateRow[];
    },
    enabled,
    staleTime: 60 * 1000,
    retry: 1,
  });
  return {
    rates: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error as Error | null,
    refetch: query.refetch,
  };
}

/** إضافة سعر صرف جديد (Append-only). */
export function useCreateExchangeRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dto: {
      from_currency: string;
      to_currency: string;
      rate: number;
      effective_date: string;
      source?: string | null;
    }) => nestApi.currency.createRate(dto),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: RATES_KEY });
      void qc.invalidateQueries({ queryKey: CURRENCIES_KEY });
    },
  });
}
