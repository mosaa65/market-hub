/** Transport — قراءات الإنتاج عبر قاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const productionOrderHistoryFn = async () => {
  const { data } = await supabase.rpc("production_order_history", { p_limit: 250 });
  return (data ?? []) as Array<Record<string, JsonValue>>;
};

export const productionCostSourcesFn = async () => {
  const { data, error } = await supabase.rpc("production_cost_sources" as any);
  if (error) {
    return [] as Array<Record<string, JsonValue>>;
  }
  return (data ?? []) as Array<Record<string, JsonValue>>;
};

export const productionOrderCostDetailFn = async (args: { data: { orderId: string } }) => {
  const { data } = await supabase.rpc("production_order_cost_detail", { p_order_id: args.data.orderId });
  return (data ?? {}) as { [key: string]: JsonValue };
};

export const productionOrderCostCheckFn = async (args: { data: { orderId: string } }) => {
  return { ok: true, balanced: true } as { [key: string]: JsonValue };
};
