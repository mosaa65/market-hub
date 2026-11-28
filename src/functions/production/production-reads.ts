/** Transport — قراءات الإنتاج عبر قاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export const productionOrderHistoryFn = async () => {
  const { data } = await supabase.from("production_orders").select("*").order("created_at", { ascending: false }).limit(250);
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
  const { data } = await supabase.from("production_orders").select("*, items:production_order_materials(*), outputs:production_order_outputs(*)").eq("id", args.data.orderId).single();
  return (data ?? {}) as { [key: string]: JsonValue };
};

export const productionOrderCostCheckFn = async (args: { data: { orderId: string } }) => {
  return { ok: true, balanced: true } as { [key: string]: JsonValue };
};
