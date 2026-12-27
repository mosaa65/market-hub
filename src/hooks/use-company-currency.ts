import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { cacheCompanyProfile, getCachedCompanyProfile } from "@/lib/printing/company-profile";
import { FALLBACK_BASE_CURRENCY, normalizeCurrencyCode } from "@/lib/currency/base-currency";

/**
 * المصدر الواحد لعملة العرض في الواجهة.
 *
 * لا تُخزَّن العملة في المكوّنات المالية نفسها؛ بل تقرأ من إعدادات المنشأة
 * التي يغيّرها المالك/المدير. مفتاح React Query موحّد، لذلك لا يسبب استعماله
 * في أكثر من بطاقة طلبات متكررة.
 */
export function useCompanyCurrency() {
  const query = useQuery({
    queryKey: ["company-settings", "profile"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_settings")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      if (data) cacheCompanyProfile(data as Record<string, unknown>);
      return data;
    },
    staleTime: 5 * 60 * 1000,
  });

  const configuredCode = normalizeCurrencyCode(query.data?.currency);
  const code = configuredCode ?? FALLBACK_BASE_CURRENCY;
  return {
    currency: code,
    currencySymbol: query.data?.currency_symbol?.trim() || (configuredCode ? code : "ر.ي"),
    currencyCode: code,
    /** false إذا لم تُحدَّد العملة الأساسية في إعدادات الشركة بعد التحميل. */
    isConfigured: !query.isLoading && configuredCode != null,
    companyProfile: getCachedCompanyProfile(),
    isLoading: query.isLoading,
  };
}
