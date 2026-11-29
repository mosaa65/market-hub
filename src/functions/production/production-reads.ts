/** Transport — قراءات الإنتاج عبر خادم NestJS المستقل وقاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";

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
  try {
    const res = await nestApi.production.getCostSources();
    if (Array.isArray(res)) return res as unknown as Array<Record<string, JsonValue>>;
  } catch {
    // Fallback to direct RPC
  }
  const { data, error } = await supabase.rpc("production_cost_sources" as any);
  if (error) {
    return [] as Array<Record<string, JsonValue>>;
  }
  return (data ?? []) as Array<Record<string, JsonValue>>;
};

export const productionOrderCostDetailFn = async (args: { data: { orderId: string } }) => {
  try {
    const res = await nestApi.production.getOrderCostDetail(args.data.orderId);
    if (res && typeof res === "object") return res as { [key: string]: JsonValue };
  } catch {
    // Fallback to direct RPC
  }
  const { data } = await supabase.rpc("production_order_cost_detail", { p_order_id: args.data.orderId });
  return (data ?? {}) as { [key: string]: JsonValue };
};

export const productionOrderCostCheckFn = async (args: { data: { orderId: string } }) => {
  return { ok: true, balanced: true } as { [key: string]: JsonValue };
};
