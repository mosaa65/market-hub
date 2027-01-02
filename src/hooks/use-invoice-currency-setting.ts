import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * مفتاح «عملة الفاتورة» الاختياري (company_settings.invoice_currency_enabled).
 *
 * false = السلوك الافتراضي: عملة المستند هي العملة الأساسية، والحقل المتاح
 *         للاختيار هو «عملة الدفع» فقط.
 * true  = يظهر حقل «عملة الفاتورة» مستقلًّا عن «عملة الدفع» في المبيعات
 *         والمشتريات، وتُدخل أسعار البنود والخصم بعملة الفاتورة.
 */
export function useInvoiceCurrencySetting() {
  return useQuery({
    queryKey: ["company-settings", "invoice-currency-enabled"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("company_settings")
        .select("invoice_currency_enabled")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return Boolean(data?.invoice_currency_enabled);
    },
    staleTime: 30_000,
  });
}
