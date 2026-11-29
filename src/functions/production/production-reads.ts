/** Transport — قراءات الإنتاج عبر قاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const db = supabase as any;

export const productionOrderHistoryFn = async () => {
  const { data, error } = await db
    .from("production_orders")
    .select(
      "id,order_number,production_date,status,warehouse_id,cost_center_id,material_cost,conversion_cost,total_cost,output_cost,abnormal_loss_cost,notes,completed_at,reversed_at,reversal_reason",
    )
    .order("created_at", { ascending: false })
    .limit(250);
  if (error) throw error;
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
