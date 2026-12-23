import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { PartyFilterSource } from "@/components/ui/filter-option-presets";

/**
 * قائمة خفيفة بالعملاء أو الموردين لفلتر «حسب العميل / المورد» في شاشات
 * المستندات. تُجلب مرة وتُخزَّن 5 دقائق، ولا تحمل إلا ما تعرضه القائمة.
 */
export function usePartyFilterOptions(kind: "customer" | "supplier", enabled = true) {
  return useQuery<PartyFilterSource[]>({
    queryKey: ["filter-parties", kind],
    queryFn: async () => {
      const table = kind === "customer" ? "customers" : "suppliers";
      const { data, error } = await supabase
        .from(table)
        .select("id,name,phone,is_system")
        .order("name", { ascending: true })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as PartyFilterSource[];
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}
