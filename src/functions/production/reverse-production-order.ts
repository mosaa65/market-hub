/** Transport — عكس تشغيلة إنتاج عبر RPC قاعدة البيانات. */
import { supabase } from "@/integrations/supabase/client";

export const reverseProductionOrderFn = async (args: {
  data: { orderId: string; reason: string };
}) => {
  const { data, error } = await (supabase.rpc as any)("reverse_production_order", {
    p_order_id: args.data.orderId,
    p_reason: args.data.reason,
  });
  if (error) throw new Error(error.message);
  return { ok: true as const, orderId: data };
};
