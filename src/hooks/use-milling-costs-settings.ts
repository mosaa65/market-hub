import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/**
 * إعدادات المنشأة لميزة تكاليف الطحن:
 * - milling_costs_enabled: عند الإيقاف تُخفى بطاقة التكاليف ولا يُرحّل وقود/أجور.
 * - milling_fuel_rate_per_bag: معدل استهلاك تلقائي اختياري (لتر لكل كيس مطحون).
 */
export function useMillingCostsSettings() {
  return useQuery({
    queryKey: ["company-settings", "milling-costs"],
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("company_settings")
        .select("milling_costs_enabled, milling_fuel_rate_per_bag")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return {
        enabled: data?.milling_costs_enabled !== false,
        fuelRatePerBag: Number(data?.milling_fuel_rate_per_bag ?? 0),
      };
    },
    staleTime: 30_000,
  });
}
