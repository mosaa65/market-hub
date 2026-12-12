import { supabase } from "@/integrations/supabase/client";

export interface CostLayerTotalRow {
  product_id: string;
  quantity: number | string;
  total_value: number | string;
}

/**
 * Fetches aggregated company cost-layer totals per product via PostgreSQL RPC
 * (`get_company_cost_layer_totals`), falling back cleanly to the raw table
 * query if migration 20261215000002_performance_aggregation_rpcs.sql has not
 * yet been applied.
 */
export async function fetchCompanyCostLayerTotals(
  warehouseId?: string | null,
): Promise<CostLayerTotalRow[]> {
  const rpcRes = await (supabase.rpc as any)("get_company_cost_layer_totals", {
    p_warehouse_id: warehouseId ?? null,
  });

  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    return rpcRes.data as CostLayerTotalRow[];
  }

  let query = (supabase.from("item_cost_layers" as never) as any)
    .select("product_id, quantity, total_value")
    .eq("owner_type", "COMPANY");

  if (warehouseId) {
    query = query.eq("warehouse_id", warehouseId);
  }

  const { data, error } = await query.limit(20000);
  if (error) throw error;
  return (data ?? []) as CostLayerTotalRow[];
}
