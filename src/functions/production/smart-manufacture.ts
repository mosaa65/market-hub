/** Transport — تصنيع ذكي وتحويل مخزون عبر RPC قاعدة البيانات. */
import { supabase } from "@/integrations/supabase/client";

export const smartManufactureFn = async (args: { data: any }) => {
  const { data, error } = await supabase.rpc("smart_manufacture", {
    _warehouse_id: args.data.warehouseId,
    _grain_item_id: args.data.grainItemId,
    _grain_qty: args.data.grainQty,
    _outputs: args.data.outputs,
    _notes: args.data.notes ?? "",
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, ref: data };
};

export const convertStockFn = async (args: { data: any }) => {
  const { data, error } = await supabase.rpc("convert_stock", {
    _warehouse_id: args.data.warehouseId,
    _source_item_id: args.data.sourceItemId,
    _source_qty: args.data.sourceQty,
    _target_item_id: args.data.outputs?.[0]?.item_id ?? args.data.sourceItemId,
    _target_qty: args.data.outputs?.[0]?.qty ?? args.data.sourceQty,
    _notes: args.data.notes ?? "",
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, ref: data };
};
