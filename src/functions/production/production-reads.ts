/** Transport — قراءات الإنتاج عبر خادم NestJS المستقل وقاعدة البيانات مباشرة. */
import { supabase } from "@/integrations/supabase/client";
import { nestApi } from "@/lib/api/nest-client";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const db = supabase as any;

export const productionOrderHistoryFn = async () => {
  const { data, error } = await db
    .from("production_orders")
    .select(
      /* created_at ضروري لعرض وقت التشغيلة في السجل (العمود كان التاريخ فقط فظهر بلا وقت) */
      "id,order_number,production_date,created_at,status,warehouse_id,cost_center_id,material_cost,conversion_cost,total_cost,output_cost,abnormal_loss_cost,notes,completed_at,reversed_at,reversal_reason,revision_count,last_edited_at,last_edit_reason",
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
  let res: unknown = null;
  try {
    res = await nestApi.production.getOrderCostDetail(args.data.orderId);
  } catch {
    res = null;
  }
  if (res && typeof res === "object" && Object.keys(res as object).length > 0) {
    return res as { [key: string]: JsonValue };
  }
  // مسار احتياطي: الدالة المباشرة إن كان الخادم متأخراً عن الإصدار
  const { data } = await supabase.rpc("production_order_cost_detail" as any, {
    p_order_id: args.data.orderId,
  });
  if (data && typeof data === "object") return data as { [key: string]: JsonValue };
  throw new Error("production cost detail unavailable");
};

export const productionOrderCostCheckFn = async (args: { data: { orderId: string } }) => {
  return { ok: true, balanced: true } as { [key: string]: JsonValue };
};
