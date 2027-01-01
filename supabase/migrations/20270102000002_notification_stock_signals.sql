-- مركز الإشعارات: إشارات المخزون المحسوبة في قاعدة البيانات.
--
-- كانت صفحة الإشعارات تجلب جدول inventory كاملًا بلا حد، و300 صنف فقط،
-- و500 حركة مخزون، ثم تحسب النواقص والركود في المتصفح. مع كثرة الأصناف
-- يصبح ذلك بطيئًا وناقصًا (الأصناف بعد أول 300 لا تُفحص أبدًا) ويعدّ
-- الخدمات والأصناف غير المتتبعة كـ«نفاد مخزون».
--
-- هذه الدالة تعيد صفًا واحدًا (jsonb) فيه:
--   counts   : الأعداد الحقيقية لكل نوع (سالب، نفاد، حد أمان، راكد، متتبَّع)
--   items    : أهم الأصناف لكل نوع بحد أقصى p_limit لكل نوع
--   stagnant : الأصناف الراكدة مرتبة بالأطول ركودًا بحد أقصى p_limit
-- الرصيد = مجموع inventory لملكية الشركة فقط (نفس منطق شاشة المخزون).
-- SECURITY INVOKER: تخضع لسياسات RLS الحالية للمستخدم.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_created
  ON public.stock_movements (product_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.get_notification_stock_signals(
  p_limit integer DEFAULT 150,
  p_stagnant_days integer DEFAULT 60
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH params AS (
    SELECT
      LEAST(GREATEST(COALESCE(p_limit, 150), 1), 500) AS lim,
      LEAST(GREATEST(COALESCE(p_stagnant_days, 60), 7), 365) AS idle_days
  ),
  tracked AS (
    SELECT p.id, p.name, p.name_ar, p.sku, p.min_stock, p.updated_at, p.created_at
    FROM public.products p
    WHERE p.is_active = true
      AND p.is_service = false
      AND p.item_nature = 'GOOD'::public.item_nature
      AND p.inventory_policy = 'TRACKED'::public.inventory_policy
  ),
  stock AS (
    SELECT i.product_id, SUM(i.quantity)::numeric AS qty, MAX(i.updated_at) AS inv_updated
    FROM public.inventory i
    WHERE i.owner_type = 'COMPANY'::public.owner_type
    GROUP BY i.product_id
  ),
  classified AS (
    SELECT
      t.id, t.name, t.name_ar, t.sku, t.min_stock, t.updated_at, t.created_at,
      COALESCE(s.qty, 0)::numeric AS qty,
      s.inv_updated,
      CASE
        WHEN COALESCE(s.qty, 0) < 0 THEN 'negative'
        WHEN COALESCE(s.qty, 0) = 0 THEN 'out'
        WHEN t.min_stock > 0 AND COALESCE(s.qty, 0) <= t.min_stock THEN 'low'
        ELSE NULL
      END AS kind
    FROM tracked t
    LEFT JOIN stock s ON s.product_id = t.id
  ),
  ranked AS (
    SELECT
      c.*,
      ROW_NUMBER() OVER (
        PARTITION BY c.kind
        ORDER BY
          CASE WHEN c.kind = 'negative' THEN c.qty END ASC NULLS LAST,
          CASE WHEN c.kind = 'low' THEN c.qty / NULLIF(c.min_stock, 0) END ASC NULLS LAST,
          c.min_stock DESC,
          COALESCE(c.inv_updated, c.updated_at, c.created_at) DESC
      ) AS rn
    FROM classified c
    WHERE c.kind IS NOT NULL
  ),
  stagnant_base AS (
    SELECT
      c.id, c.name, c.name_ar, c.sku, c.qty, c.min_stock,
      COALESCE(GREATEST(m.last_move, c.inv_updated), c.updated_at, c.created_at) AS last_activity
    FROM classified c
    LEFT JOIN LATERAL (
      SELECT sm.created_at AS last_move
      FROM public.stock_movements sm
      WHERE sm.product_id = c.id
      ORDER BY sm.created_at DESC
      LIMIT 1
    ) m ON true
    WHERE c.qty > 0
  ),
  stagnant AS (
    SELECT sb.*, (CURRENT_DATE - sb.last_activity::date) AS idle
    FROM stagnant_base sb, params
    WHERE sb.last_activity IS NOT NULL
      AND sb.last_activity < now() - make_interval(days => params.idle_days)
  )
  SELECT jsonb_build_object(
    'counts', jsonb_build_object(
      'negative', (SELECT COUNT(*) FROM classified WHERE kind = 'negative'),
      'out',      (SELECT COUNT(*) FROM classified WHERE kind = 'out'),
      'low',      (SELECT COUNT(*) FROM classified WHERE kind = 'low'),
      'stagnant', (SELECT COUNT(*) FROM stagnant),
      'tracked',  (SELECT COUNT(*) FROM tracked)
    ),
    'limit', (SELECT lim FROM params),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'name', r.name, 'name_ar', r.name_ar, 'sku', r.sku,
        'qty', r.qty, 'min_stock', r.min_stock, 'kind', r.kind,
        'last_activity', COALESCE(r.inv_updated, r.updated_at, r.created_at)
      ) ORDER BY r.kind, r.rn)
      FROM ranked r, params
      WHERE r.rn <= params.lim
    ), '[]'::jsonb),
    'stagnant', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'name_ar', s.name_ar, 'sku', s.sku,
        'qty', s.qty, 'min_stock', s.min_stock,
        'last_activity', s.last_activity, 'idle_days', s.idle
      ) ORDER BY s.idle DESC)
      FROM (
        SELECT * FROM stagnant ORDER BY idle DESC LIMIT (SELECT lim FROM params)
      ) s
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_notification_stock_signals(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_notification_stock_signals(integer, integer)
  TO authenticated, service_role;

COMMIT;
