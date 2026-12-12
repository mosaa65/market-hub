-- Performance Aggregation RPCs & Covering Index
-- Replaces heavy client-side scans (.limit(20000)) on item_cost_layers and
-- provides fast server-side summary aggregates for dashboard / analytics.
-- Safe & idempotent: uses IF NOT EXISTS and CREATE OR REPLACE FUNCTION.

-- 1. Covering index for fast Index-Only aggregation of company cost layers
CREATE INDEX IF NOT EXISTS idx_item_cost_layers_company_agg
  ON public.item_cost_layers (owner_type, warehouse_id, product_id)
  INCLUDE (quantity, total_value);

-- 2. Aggregated weighted-average cost layers per product (optionally filtered by warehouse)
CREATE OR REPLACE FUNCTION public.get_company_cost_layer_totals(
  p_warehouse_id uuid DEFAULT NULL
)
RETURNS TABLE (
  product_id uuid,
  quantity numeric,
  total_value numeric
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    icl.product_id,
    COALESCE(SUM(icl.quantity), 0)::numeric AS quantity,
    COALESCE(SUM(icl.total_value), 0)::numeric AS total_value
  FROM public.item_cost_layers icl
  WHERE icl.owner_type = 'COMPANY'::public.owner_type
    AND (p_warehouse_id IS NULL OR icl.warehouse_id = p_warehouse_id)
  GROUP BY icl.product_id;
$$;

GRANT EXECUTE ON FUNCTION public.get_company_cost_layer_totals(uuid) TO authenticated, service_role;

-- 3. Lightweight dashboard inventory & catalog summary (1 single row instead of thousands)
CREATE OR REPLACE FUNCTION public.get_dashboard_inventory_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH inv_by_product AS (
    SELECT
      i.product_id,
      COALESCE(SUM(i.quantity), 0)::numeric AS qty
    FROM public.inventory i
    GROUP BY i.product_id
  ),
  cost_by_product AS (
    SELECT
      icl.product_id,
      CASE
        WHEN SUM(icl.quantity) > 0 THEN SUM(icl.total_value) / SUM(icl.quantity)
        ELSE NULL
      END AS avg_cost
    FROM public.item_cost_layers icl
    WHERE icl.owner_type = 'COMPANY'::public.owner_type
    GROUP BY icl.product_id
  )
  SELECT jsonb_build_object(
    'products_count', COUNT(*)::integer,
    'low_stock_count', COUNT(*) FILTER (
      WHERE COALESCE(inv.qty, 0) > 0
        AND COALESCE(p.min_stock, 0) > 0
        AND COALESCE(inv.qty, 0) <= p.min_stock
    )::integer,
    'out_of_stock_count', COUNT(*) FILTER (
      WHERE COALESCE(inv.qty, 0) <= 0
    )::integer,
    'total_inventory_value', ROUND(COALESCE(SUM(
      GREATEST(COALESCE(inv.qty, 0), 0) * COALESCE(c.avg_cost, p.cost_price, 0)
    ), 0), 2)
  )
  FROM public.products p
  LEFT JOIN inv_by_product inv ON inv.product_id = p.id
  LEFT JOIN cost_by_product c ON c.product_id = p.id
  WHERE p.is_active = true;
$$;

GRANT EXECUTE ON FUNCTION public.get_dashboard_inventory_summary() TO authenticated, service_role;
