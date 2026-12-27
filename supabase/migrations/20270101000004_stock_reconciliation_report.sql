-- ============================================================================
-- 20270101000004_stock_reconciliation_report.sql
-- نطاق: تطوير تقرير التسويات والجرد المخزني (Stock Reconciliation Report)
-- ----------------------------------------------------------------------------
-- 1. فهارس أداء إضافية على مستندات التسوية الجردية وبنودها لتسريع التصفية
--    والربط الزمني والتجميعي دون مسح كامل للجدول عند تجاوز 1,000 مستند.
-- 2. دالة PostgreSQL بصلاحية المستدعي (SECURITY INVOKER) لاحتساب ملخص عمليات
--    الجرد والتسويات المخزنية بدقة numeric الأصلية مع المطابقة ضد حركات المخزون
--    (stock_movements) وطبقات التكلفة (item_cost_transactions) وقيود اليومية
--    (journal_entries) — مع احترام سياسات RLS وعدم استخدام products.cost_price.
-- ============================================================================

BEGIN;

-- ── فهارس الأداء (متوافقة وآمنة دون تعديل أي بيانات تاريخية) ────────────────
CREATE INDEX IF NOT EXISTS ix_stock_adjustments_effective_date_id
  ON public.stock_adjustments (effective_date, id);

CREATE INDEX IF NOT EXISTS ix_stock_adjustments_warehouse_date_id
  ON public.stock_adjustments (warehouse_id, effective_date, id);

CREATE INDEX IF NOT EXISTS ix_stock_adjustments_created_by_date
  ON public.stock_adjustments (created_by, effective_date);

CREATE INDEX IF NOT EXISTS ix_stock_adjustment_items_adj_product
  ON public.stock_adjustment_items (adjustment_id, product_id);

CREATE INDEX IF NOT EXISTS ix_stock_movements_adjustment_source
  ON public.stock_movements (source_id, product_id)
  WHERE source_type = 'stock_adjustment' AND source_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_journal_entries_adjustment_source
  ON public.journal_entries (source_id, status)
  WHERE source_type = 'stock_adjustment' AND source_id IS NOT NULL;

-- ── دالة تجميع وتصفية تقرير التسويات والجرد المخزني ──────────────────────────
CREATE OR REPLACE FUNCTION public.fn_stock_reconciliation_report(
  p_start_date date DEFAULT NULL,
  p_end_date date DEFAULT NULL,
  p_warehouse_id uuid DEFAULT NULL,
  p_product_id uuid DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_created_by uuid DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_variance_type text DEFAULT NULL,
  p_currency_code text DEFAULT NULL,
  p_search text DEFAULT NULL,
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
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 50), 1000));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_variance text := lower(NULLIF(btrim(COALESCE(p_variance_type, '')), ''));
  v_currency text := upper(NULLIF(btrim(COALESCE(p_currency_code, '')), ''));
  v_result jsonb;
BEGIN
  WITH filtered_adj AS (
    SELECT
      sa.id,
      sa.document_number,
      sa.warehouse_id,
      COALESCE(NULLIF(w.name_ar, ''), w.name) AS warehouse_name,
      sa.effective_date,
      sa.reason,
      sa.note,
      sa.total_value,
      sa.created_by,
      COALESCE(NULLIF(pr.full_name, ''), '') AS created_by_name,
      sa.created_at,
      sa.idempotency_key
    FROM public.stock_adjustments sa
    LEFT JOIN public.warehouses w ON w.id = sa.warehouse_id
    LEFT JOIN public.profiles pr ON pr.id = sa.created_by
    WHERE (p_start_date IS NULL OR sa.effective_date >= p_start_date)
      AND (p_end_date IS NULL OR sa.effective_date <= p_end_date)
      AND (p_warehouse_id IS NULL OR sa.warehouse_id = p_warehouse_id)
      AND (p_created_by IS NULL OR sa.created_by = p_created_by)
      AND (v_reason IS NULL OR sa.reason ILIKE '%' || v_reason || '%')
      AND (
        v_search IS NULL
        OR sa.document_number ILIKE '%' || v_search || '%'
        OR sa.reason ILIKE '%' || v_search || '%'
        OR COALESCE(sa.note, '') ILIKE '%' || v_search || '%'
        OR COALESCE(w.name_ar, w.name, '') ILIKE '%' || v_search || '%'
        OR EXISTS (
          SELECT 1
          FROM public.stock_adjustment_items ssi
          JOIN public.products sp ON sp.id = ssi.product_id
          WHERE ssi.adjustment_id = sa.id
            AND (
              COALESCE(sp.name_ar, '') ILIKE '%' || v_search || '%'
              OR COALESCE(sp.name, '') ILIKE '%' || v_search || '%'
              OR COALESCE(sp.sku, '') ILIKE '%' || v_search || '%'
              OR COALESCE(sp.barcode, '') ILIKE '%' || v_search || '%'
            )
        )
      )
      AND (
        (p_product_id IS NULL AND p_category_id IS NULL)
        OR EXISTS (
          SELECT 1
          FROM public.stock_adjustment_items si_f
          JOIN public.products p_f ON p_f.id = si_f.product_id
          WHERE si_f.adjustment_id = sa.id
            AND (p_product_id IS NULL OR si_f.product_id = p_product_id)
            AND (p_category_id IS NULL OR p_f.category_id = p_category_id)
        )
      )
  ),
  item_agg AS (
    SELECT
      sai.adjustment_id,
      COUNT(*)::integer AS item_count,
      COUNT(*) FILTER (WHERE sai.quantity < 0)::integer AS shortage_count,
      COUNT(*) FILTER (WHERE sai.quantity > 0)::integer AS surplus_count,
      COUNT(*) FILTER (WHERE sai.quantity = 0)::integer AS matched_count,
      COUNT(*) FILTER (WHERE sai.counted_qty IS NULL)::integer AS legacy_line_count,
      COUNT(DISTINCT COALESCE(p.base_uom_id, p.unit_id))::integer AS distinct_uom_count,
      COALESCE(SUM(ABS(sai.quantity)) FILTER (WHERE sai.quantity < 0), 0)::numeric(28,9) AS total_shortage_qty,
      COALESCE(SUM(sai.quantity) FILTER (WHERE sai.quantity > 0), 0)::numeric(28,9) AS total_surplus_qty,
      COALESCE(SUM(sai.quantity), 0)::numeric(28,9) AS net_qty_variance,
      COALESCE(SUM(ABS(sai.total_cost)) FILTER (WHERE sai.quantity < 0), 0)::numeric(28,9) AS total_shortage_value,
      COALESCE(SUM(ABS(sai.total_cost)) FILTER (WHERE sai.quantity > 0), 0)::numeric(28,9) AS total_surplus_value,
      (
        COALESCE(SUM(ABS(sai.total_cost)) FILTER (WHERE sai.quantity > 0), 0)
        - COALESCE(SUM(ABS(sai.total_cost)) FILTER (WHERE sai.quantity < 0), 0)
      )::numeric(28,9) AS net_value_variance,
      COALESCE(SUM(ABS(sai.total_cost)), 0)::numeric(28,9) AS gross_value
    FROM public.stock_adjustment_items sai
    JOIN filtered_adj fa ON fa.id = sai.adjustment_id
    JOIN public.products p ON p.id = sai.product_id
    WHERE (p_product_id IS NULL OR sai.product_id = p_product_id)
      AND (p_category_id IS NULL OR p.category_id = p_category_id)
    GROUP BY sai.adjustment_id
  ),
  mv_agg AS (
    SELECT
      sm.source_id AS adjustment_id,
      COUNT(*)::integer AS movement_count,
      COUNT(DISTINCT sm.product_id)::integer AS movement_product_count,
      GREATEST(0, COUNT(*) - COUNT(DISTINCT sm.product_id))::integer AS duplicate_movement_count,
      COALESCE(SUM(ABS(sm.total_cost)), 0)::numeric(28,9) AS movement_gross_value
    FROM public.stock_movements sm
    JOIN filtered_adj fa ON fa.id = sm.source_id
    WHERE sm.source_type = 'stock_adjustment'
    GROUP BY sm.source_id
  ),
  cost_agg AS (
    SELECT
      ict.source_id AS adjustment_id,
      COUNT(*)::integer AS cost_tx_count,
      COALESCE(SUM(ABS(ict.value)), 0)::numeric(28,9) AS cost_gross_value,
      array_agg(DISTINCT ict.method::text) AS costing_methods
    FROM public.item_cost_transactions ict
    JOIN filtered_adj fa ON fa.id = ict.source_id
    WHERE ict.source_type = 'stock_adjustment'
    GROUP BY ict.source_id
  ),
  je_agg AS (
    SELECT
      je.source_id AS adjustment_id,
      COUNT(*)::integer AS journal_count,
      COUNT(*) FILTER (WHERE je.status = 'POSTED')::integer AS posted_journal_count,
      COUNT(*) FILTER (WHERE je.status = 'REVERSED')::integer AS reversed_journal_count,
      COUNT(*) FILTER (WHERE je.status = 'DRAFT')::integer AS draft_journal_count,
      COALESCE(SUM(je.total_debit) FILTER (WHERE je.status <> 'REVERSED'), 0)::numeric(18,2) AS journal_debit,
      COALESCE(SUM(je.total_credit) FILTER (WHERE je.status <> 'REVERSED'), 0)::numeric(18,2) AS journal_credit,
      MAX(je.currency_code)::text AS currency_code,
      MAX(je.exchange_rate)::numeric(24,10) AS exchange_rate,
      MAX(je.entry_number)::text AS primary_entry_number,
      MAX(je.status)::text AS primary_entry_status
    FROM public.journal_entries je
    JOIN filtered_adj fa ON fa.id = je.source_id
    WHERE je.source_type = 'stock_adjustment'
    GROUP BY je.source_id
  ),
  combined AS (
    SELECT
      fa.id,
      fa.document_number,
      fa.warehouse_id,
      fa.warehouse_name,
      fa.effective_date,
      fa.reason,
      fa.note,
      fa.total_value,
      fa.created_by,
      fa.created_by_name,
      fa.created_at,
      (fa.idempotency_key IS NOT NULL) AS has_idempotency_key,
      COALESCE(ia.item_count, 0) AS item_count,
      COALESCE(ia.shortage_count, 0) AS shortage_count,
      COALESCE(ia.surplus_count, 0) AS surplus_count,
      COALESCE(ia.matched_count, 0) AS matched_count,
      COALESCE(ia.legacy_line_count, 0) AS legacy_line_count,
      COALESCE(ia.distinct_uom_count, 0) AS distinct_uom_count,
      COALESCE(ia.total_shortage_qty, 0)::text AS total_shortage_qty,
      COALESCE(ia.total_surplus_qty, 0)::text AS total_surplus_qty,
      COALESCE(ia.net_qty_variance, 0)::text AS net_qty_variance,
      COALESCE(ia.total_shortage_value, 0)::text AS total_shortage_value,
      COALESCE(ia.total_surplus_value, 0)::text AS total_surplus_value,
      COALESCE(ia.net_value_variance, 0)::text AS net_value_variance,
      COALESCE(ia.gross_value, 0)::text AS gross_value,
      COALESCE(ma.movement_count, 0) AS movement_count,
      COALESCE(ma.duplicate_movement_count, 0) AS duplicate_movement_count,
      COALESCE(ma.movement_gross_value, 0)::text AS movement_gross_value,
      COALESCE(ca.cost_tx_count, 0) AS cost_tx_count,
      COALESCE(ca.cost_gross_value, 0)::text AS cost_gross_value,
      COALESCE(ca.costing_methods, ARRAY['MOVING_AVERAGE']::text[]) AS costing_methods,
      COALESCE(ja.journal_count, 0) AS journal_count,
      COALESCE(ja.posted_journal_count, 0) AS posted_journal_count,
      COALESCE(ja.reversed_journal_count, 0) AS reversed_journal_count,
      COALESCE(ja.draft_journal_count, 0) AS draft_journal_count,
      COALESCE(ja.journal_debit, 0)::text AS journal_debit,
      COALESCE(ja.journal_credit, 0)::text AS journal_credit,
      COALESCE(ja.currency_code, 'YER') AS currency_code,
      COALESCE(ja.exchange_rate, 1)::text AS exchange_rate,
      ja.primary_entry_number,
      ja.primary_entry_status,
      CASE
        WHEN COALESCE(ja.journal_count, 0) > 0 AND COALESCE(ja.posted_journal_count, 0) = 0 AND COALESCE(ja.reversed_journal_count, 0) = COALESCE(ja.journal_count, 0)
          THEN 'REVERSED'
        ELSE 'POSTED'
      END AS status
    FROM filtered_adj fa
    LEFT JOIN item_agg ia ON ia.adjustment_id = fa.id
    LEFT JOIN mv_agg ma ON ma.adjustment_id = fa.id
    LEFT JOIN cost_agg ca ON ca.adjustment_id = fa.id
    LEFT JOIN je_agg ja ON ja.adjustment_id = fa.id
    WHERE (v_currency IS NULL OR COALESCE(ja.currency_code, 'YER') = v_currency)
      AND (
        v_variance IS NULL OR v_variance = 'all'
        OR (v_variance = 'shortage' AND COALESCE(ia.shortage_count, 0) > 0)
        OR (v_variance = 'surplus' AND COALESCE(ia.surplus_count, 0) > 0)
        OR (v_variance = 'matched' AND COALESCE(ia.matched_count, 0) > 0)
      )
  ),
  summary AS (
    SELECT
      COUNT(*)::integer AS total_documents,
      COUNT(*) FILTER (WHERE status = 'POSTED')::integer AS posted_documents,
      COUNT(*) FILTER (WHERE status = 'REVERSED')::integer AS reversed_documents,
      COALESCE(SUM(item_count), 0)::integer AS total_items,
      COALESCE(SUM(shortage_count), 0)::integer AS shortage_items,
      COALESCE(SUM(surplus_count), 0)::integer AS surplus_items,
      COALESCE(SUM(matched_count), 0)::integer AS matched_items,
      COALESCE(SUM(total_shortage_qty::numeric), 0)::text AS total_shortage_qty,
      COALESCE(SUM(total_surplus_qty::numeric), 0)::text AS total_surplus_qty,
      COALESCE(SUM(net_qty_variance::numeric), 0)::text AS net_qty_variance,
      COALESCE(SUM(total_shortage_value::numeric), 0)::text AS total_shortage_value,
      COALESCE(SUM(total_surplus_value::numeric), 0)::text AS total_surplus_value,
      COALESCE(SUM(net_value_variance::numeric), 0)::text AS net_value_variance,
      COALESCE(SUM(journal_debit::numeric), 0)::text AS total_journal_debit,
      COALESCE(SUM(journal_credit::numeric), 0)::text AS total_journal_credit
    FROM combined
  ),
  paged AS (
    SELECT *
    FROM combined
    ORDER BY effective_date DESC, created_at DESC, id DESC
    LIMIT CASE WHEN p_export_all THEN NULL ELSE v_limit END
    OFFSET CASE WHEN p_export_all THEN 0 ELSE v_offset END
  )
  SELECT jsonb_build_object(
    'summary', (SELECT to_jsonb(s) FROM summary s),
    'rows', COALESCE((SELECT jsonb_agg(to_jsonb(p)) FROM paged p), '[]'::jsonb),
    'total_count', (SELECT total_documents FROM summary)
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_stock_reconciliation_report(
  date, date, uuid, uuid, uuid, uuid, text, text, text, text, integer, integer, boolean
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.fn_stock_reconciliation_report(
  date, date, uuid, uuid, uuid, uuid, text, text, text, text, integer, integer, boolean
) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_stock_reconciliation_report IS
  'SECURITY INVOKER RPC for Stock Reconciliation Report aggregating stock_adjustments, stock_adjustment_items, stock_movements, item_cost_transactions, and journal_entries with exact numeric precision.';

COMMIT;

NOTIFY pgrst, 'reload schema';
