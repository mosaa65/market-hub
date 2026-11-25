/** Transport — حفظ إعدادات وحدات وباركود الصنف عبر RPC قاعدة البيانات. */
import { supabase } from "@/integrations/supabase/client";

export const saveProductUomSettingsFn = async (args: { data: any }) => {
  const { error } = await supabase.rpc("save_product_uom_settings", {
    _product_id: args.data.productId,
    _units: args.data.units,
    _barcodes: args.data.barcodes ?? [],
    _company_id: args.data.companyId ?? 1,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const };
};
