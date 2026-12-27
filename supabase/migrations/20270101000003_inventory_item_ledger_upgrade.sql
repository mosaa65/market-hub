-- ============================================================================
-- 20270101000003_inventory_item_ledger_upgrade.sql
-- نطاق: تطوير تقرير كشف حركة صنف مخزني (Inventory Item Ledger)
-- ----------------------------------------------------------------------------
-- 1. فهارس مركبة لتسريع الاستعلامات الزمنية حسب الصنف والمستودع والترتيب الحتمي
--    (created_at, id) وتجنب المسح الكامل للجدول عند تجاوز 10,000+ حركة.
-- 2. دالة PostgreSQL بصلاحية المستدعي (SECURITY INVOKER) لاحتساب:
--    - رصيد أول المدة مباشرة داخل قاعدة البيانات دون جلب كل التاريخ للواجهة.
--    - الرصيد التراكمي باستخدام دوال النوافذ (Window Functions) عبر كل الصفحات.
--    - الإجماليات الكمية والمالية التاريخية الفعلية (بلا رجوع إلى products.cost_price).
--    - الربط بحركات طبقة التكلفة (item_cost_transactions) والقيود المحاسبية (journal_entries).
--    - مطابقة الرصيد مع جدول الأرصدة الحالي (public.inventory).
-- ============================================================================

BEGIN;

-- ── فهارس الأداء ────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS ix_stock_movements_company_product_created_id
  ON public.stock_movements (product_id, created_at, id)
  WHERE owner_type = 'COMPANY'::public.owner_type AND owner_id IS NULL;

CREATE INDEX IF NOT EXISTS ix_stock_movements_company_prod_wh_created_id
  ON public.stock_movements (product_id, warehouse_id, created_at, id)
  WHERE owner_type = 'COMPANY'::public.owner_type AND owner_id IS NULL;

CREATE INDEX IF NOT EXISTS ix_item_cost_tx_source_lookup
  ON public.item_cost_transactions (source_type, source_id, product_id, warehouse_id, created_at);

CREATE INDEX IF NOT EXISTS ix_journal_entries_source_lookup
  ON public.journal_entries (source_type, source_id);

-- ── دالة كشف حركة الصنف الاحترافية ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_inventory_item_ledger(
  p_product_id uuid,
  p_warehouse_id uuid DEFAULT NULL,
  p_start_at timestamptz DEFAULT NULL,
  p_end_at timestamptz DEFAULT NULL,
  p_movement_type text DEFAULT NULL,
  p_document_type text DEFAULT NULL,
  p_created_by uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0,
  p_export_all boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_opening_qty numeric := 0;
  v_opening_value numeric := NULL;
  v_reconciled_qty numeric := 0;
  v_reconciled_value numeric := NULL;
  v_product jsonb;
  v_summary jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 50), 1000));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_is_open_end boolean := (p_end_at IS NULL OR p_end_at >= now());
BEGIN
  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'product_id is required for inventory item ledger';
  END IF;

  -- بيانات الصنف ووحدة الأساس
  SELECT jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'name_ar', COALESCE(NULLIF(p.name_ar, ''), p.name),
    'sku', p.sku,
    'base_uom_id', COALESCE(p.base_uom_id, p.unit_id),
    'base_uom_name', u.name,
    'base_uom_name_ar', COALESCE(NULLIF(u.name_ar, ''), u.name, u.short_name)
  )
  INTO v_product
  FROM public.products p
  LEFT JOIN public.units u ON u.id = COALESCE(p.base_uom_id, p.unit_id)
  WHERE p.id = p_product_id;

  -- رصيد أول المدة الكمي من الأثر الفعلي الموقّع لجميع الحركات السابقة لبداية الفترة
  IF p_start_at IS NULL THEN
    v_opening_value := 0;
  ELSE
    SELECT COALESCE(SUM(sm.quantity), 0)
    INTO v_opening_qty
    FROM public.stock_movements sm
    WHERE sm.product_id = p_product_id
      AND sm.owner_type = 'COMPANY'::public.owner_type
      AND sm.owner_id IS NULL
      AND (p_warehouse_id IS NULL OR sm.warehouse_id = p_warehouse_id)
      AND sm.created_at < p_start_at;

    -- قيمة أول المدة من آخر حركة تكلفة فعلية قبل بداية الفترة (إن توفرت)
    SELECT SUM(last_tx.value_after)
    INTO v_opening_value
    FROM (
      SELECT DISTINCT ON (ict.warehouse_id)
        ict.warehouse_id,
        ict.value_after
      FROM public.item_cost_transactions ict
      WHERE ict.product_id = p_product_id
        AND ict.owner_type = 'COMPANY'::public.owner_type
        AND ict.owner_id IS NULL
        AND (p_warehouse_id IS NULL OR ict.warehouse_id = p_warehouse_id)
        AND ict.created_at < p_start_at
      ORDER BY ict.warehouse_id, ict.created_at DESC, ict.id DESC
    ) last_tx;
  END IF;

  -- الرصيد الفعلي الحالي من جدول الأرصدة للمطابقة
  SELECT COALESCE(SUM(inv.quantity), 0)
  INTO v_reconciled_qty
  FROM public.inventory inv
  WHERE inv.product_id = p_product_id
    AND inv.owner_type = 'COMPANY'::public.owner_type
    AND inv.owner_id IS NULL
    AND (p_warehouse_id IS NULL OR inv.warehouse_id = p_warehouse_id);

  -- القيمة الدفترية الحالية من طبقات التكلفة للمطابقة
  SELECT SUM(cl.total_value)
  INTO v_reconciled_value
  FROM public.item_cost_layers cl
  WHERE cl.product_id = p_product_id
    AND cl.owner_type = 'COMPANY'::public.owner_type
    AND cl.owner_id IS NULL
    AND (p_warehouse_id IS NULL OR cl.warehouse_id = p_warehouse_id);

  -- الحساب التراكمي والمؤشرات والصفوف في مسار موحد
  WITH ordered_stream AS (
    SELECT
      sm.id,
      sm.product_id,
      sm.warehouse_id,
      sm.movement_type::text AS movement_type,
      sm.movement_kind::text AS movement_kind,
      sm.quantity AS signed_quantity,
      CASE WHEN sm.quantity >= 0 THEN sm.quantity ELSE 0 END AS inbound_quantity,
      CASE WHEN sm.quantity < 0 THEN ABS(sm.quantity) ELSE 0 END AS outbound_quantity,
      v_opening_qty + SUM(sm.quantity) OVER (
        ORDER BY sm.created_at ASC, sm.id ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      ) AS running_balance,
      sm.unit_cost,
      sm.total_cost,
      sm.reference,
      sm.reference_type,
      sm.reference_id,
      sm.source_type,
      sm.source_id,
      sm.production_order_id,
      sm.adjustment_reason,
      sm.uom_id,
      sm.entered_quantity,
      sm.uom_conversion_factor,
      sm.created_by,
      sm.note,
      sm.created_at,
      w.name AS warehouse_name,
      COALESCE(NULLIF(w.name_ar, ''), w.name) AS warehouse_name_ar,
      pr.full_name AS created_by_name,
      mu.name AS uom_name,
      COALESCE(NULLIF(mu.name_ar, ''), mu.name, mu.short_name) AS uom_name_ar,
      mu.short_name AS uom_short_name,
      ctx.id AS cost_tx_id,
      ctx.method::text AS valuation_method,
      ctx.unit_cost AS ctx_unit_cost,
      ctx.value AS ctx_value,
      ctx.value_after AS ctx_value_after,
      je.id AS journal_entry_id,
      je.entry_number AS journal_entry_number,
      je.entry_date AS journal_entry_date,
      je.status AS journal_entry_status,
      je.total_debit AS journal_total_debit,
      je.total_credit AS journal_total_credit
    FROM public.stock_movements sm
    LEFT JOIN public.warehouses w ON w.id = sm.warehouse_id
    LEFT JOIN public.profiles pr ON pr.id = sm.created_by
    LEFT JOIN public.units mu ON mu.id = sm.uom_id
    LEFT JOIN LATERAL (
      SELECT ict.id, ict.method, ict.unit_cost, ict.value, ict.value_after
      FROM public.item_cost_transactions ict
      WHERE ict.product_id = sm.product_id
        AND ict.warehouse_id = sm.warehouse_id
        AND ict.owner_type = 'COMPANY'::public.owner_type
        AND ict.owner_id IS NULL
        AND ict.source_type IS NOT DISTINCT FROM sm.source_type
        AND ict.source_id IS NOT DISTINCT FROM sm.source_id
        AND ict.created_at >= sm.created_at - interval '5 seconds'
        AND ict.created_at <= sm.created_at + interval '5 seconds'
      ORDER BY ABS(EXTRACT(EPOCH FROM (ict.created_at - sm.created_at))) ASC, ict.id ASC
      LIMIT 1
    ) ctx ON true
    LEFT JOIN LATERAL (
      SELECT j.id, j.entry_number, j.entry_date, j.status, j.total_debit, j.total_credit
      FROM public.journal_entries j
      WHERE sm.source_type IS NOT NULL
        AND sm.source_id IS NOT NULL
        AND j.source_type = sm.source_type
        AND j.source_id = sm.source_id
      ORDER BY j.created_at DESC
      LIMIT 1
    ) je ON true
    WHERE sm.product_id = p_product_id
      AND sm.owner_type = 'COMPANY'::public.owner_type
      AND sm.owner_id IS NULL
      AND (p_warehouse_id IS NULL OR sm.warehouse_id = p_warehouse_id)
      AND (p_start_at IS NULL OR sm.created_at >= p_start_at)
      AND (p_end_at IS NULL OR sm.created_at <= p_end_at)
  ),
  filtered_stream AS (
    SELECT *
    FROM ordered_stream s
    WHERE (p_movement_type IS NULL OR p_movement_type = '' OR s.movement_type = p_movement_type)
      AND (p_document_type IS NULL OR p_document_type = '' OR s.source_type = p_document_type)
      AND (p_created_by IS NULL OR s.created_by = p_created_by)
  ),
  agg AS (
    SELECT
      COUNT(*)::bigint AS total_count,
      COALESCE(SUM(inbound_quantity), 0) AS total_inbound,
      COALESCE(SUM(outbound_quantity), 0) AS total_outbound,
      COALESCE(SUM(inbound_quantity - outbound_quantity), 0) AS net_movement,
      SUM(CASE WHEN inbound_quantity > 0 THEN COALESCE(ABS(total_cost), ABS(ctx_value)) END) AS total_inbound_value,
      SUM(CASE WHEN outbound_quantity > 0 THEN COALESCE(ABS(total_cost), ABS(ctx_value)) END) AS total_outbound_value,
      COUNT(*) FILTER (WHERE COALESCE(total_cost, ctx_value) IS NULL)::bigint AS uncosted_count
    FROM filtered_stream
  ),
  page_rows AS (
    SELECT *
    FROM filtered_stream
    ORDER BY created_at ASC, id ASC
    LIMIT CASE WHEN p_export_all THEN NULL ELSE v_limit END
    OFFSET CASE WHEN p_export_all THEN 0 ELSE v_offset END
  )
  SELECT
    a.total_count,
    jsonb_build_object(
      'openingBalance', v_opening_qty,
      'totalInbound', a.total_inbound,
      'totalOutbound', a.total_outbound,
      'netMovement', a.net_movement,
      'closingBalance', v_opening_qty + a.net_movement,
      'openingInventoryValue', v_opening_value,
      'totalInboundValue', a.total_inbound_value,
      'totalOutboundValue', a.total_outbound_value,
      'closingInventoryValue',
        CASE
          WHEN v_opening_value IS NOT NULL AND a.uncosted_count = 0
            THEN v_opening_value + COALESCE(a.total_inbound_value, 0) - COALESCE(a.total_outbound_value, 0)
          ELSE NULL
        END,
      'uncostedMovementsCount', a.uncosted_count,
      'reconciledInventoryQty', v_reconciled_qty,
      'reconciledInventoryValue', v_reconciled_value,
      'isOpenEnd', v_is_open_end,
      'totalRowCount', a.total_count
    ),
    COALESCE(
      (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at ASC, r.id ASC) FROM page_rows r),
      '[]'::jsonb
    )
  INTO v_total_count, v_summary, v_rows
  FROM agg a;

  RETURN jsonb_build_object(
    'product', v_product,
    'summary', v_summary,
    'totalRowCount', v_total_count,
    'rows', v_rows
  );
END;
$$;

COMMENT ON FUNCTION public.fn_inventory_item_ledger IS
  'كشف حركة صنف مخزني احترافي بالرصيد التراكمي داخل PostgreSQL مع دعم الترقيم والتكلفة التاريخية والربط المحاسبي (SECURITY INVOKER).';

REVOKE ALL ON FUNCTION public.fn_inventory_item_ledger(uuid, uuid, timestamptz, timestamptz, text, text, uuid, integer, integer, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_inventory_item_ledger(uuid, uuid, timestamptz, timestamptz, text, text, uuid, integer, integer, boolean) TO authenticated;

COMMIT;
