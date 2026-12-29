-- ============================================================================
-- 20270101000007_treasury_register_ledger.sql
-- نطاق: سجل الخزينة من دفتر الأستاذ مع ترقيم صفحات وملخص على كامل البيانات.
-- ----------------------------------------------------------------------------
-- شاشة «الصناديق والخزينة» كانت تبني السجل في المتصفح من جداول السندات كلها
-- دفعة واحدة، ثم تحسب البطاقات من الصفوف المحمّلة. هذه الدوال تنقل العمل إلى
-- قاعدة البيانات:
--
--   * fn_treasury_register_lines   — سطور الأستاذ على حسابات الأوعية (صناديق،
--     بنوك، محافظ) بعد التصفية. لا رصيد جارٍ هنا: يحتاج مسح كامل التاريخ في
--     كل صفحة؛ الرصيد الرسمي لكل (وعاء، عملة) يأتي من Y11، والرصيد الجاري في
--     الكشف التفصيلي.
--   * fn_treasury_register_page    — صفحة واحدة (٥٠ افتراضياً) مرتبة، مع الطرف
--     المقابل والوعاء المقابل في التحويلات.
--   * fn_treasury_register_summary — إجماليات كامل السطور المطابقة للتصفية
--     (لا الصفحة المحمّلة): حسب العملة، والنوع، والوعاء.
--
-- المصدر هو المصدر الرسمي نفسه لأرصدة الأوعية (Y11): journal_lines للقيود
-- POSTED/REVERSED. debit/credit بالعملة الأساسية، original_* بعملة السطر.
-- الحساب المشترك بين أكثر من وعاء يُنسب لوعاء واحد (الافتراضي أولاً) فلا تُعدّ
-- سطوره مرتين، ويُعلَّم shared_account.
--
-- الأمان: SECURITY INVOKER — تُطبَّق سياسات RLS للمستخدم على كل الجداول.
-- ============================================================================

BEGIN;

CREATE INDEX IF NOT EXISTS ix_journal_lines_account_currency_entry
  ON public.journal_lines (account_id, currency_code, entry_id);

CREATE INDEX IF NOT EXISTS ix_journal_lines_entry_partner
  ON public.journal_lines (entry_id)
  WHERE partner_id IS NOT NULL;

-- ── تصنيف مصدر القيد إلى عائلة عرض/تصفية واحدة (يطابق الواجهة) ────────────────
CREATE OR REPLACE FUNCTION public.fn_treasury_source_group(p_source text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  -- تعبير واحد بلا FROM حتى يُدمج (inline) في الاستعلام ولا يُستدعى لكل سطر.
  SELECT CASE
    WHEN lower(coalesce(p_source, '')) = '' THEN 'other'
    WHEN lower(coalesce(p_source, '')) LIKE 'opening%' OR lower(coalesce(p_source, '')) = 'it_opening' THEN 'opening'
    WHEN lower(coalesce(p_source, '')) = 'treasury_transfer' THEN 'transfer'
    WHEN lower(coalesce(p_source, '')) LIKE 'customer\_%' OR lower(coalesce(p_source, '')) LIKE 'cheque\_%' THEN 'customer'
    WHEN lower(coalesce(p_source, '')) LIKE 'supplier\_%' THEN 'supplier'
    WHEN lower(coalesce(p_source, '')) LIKE 'sale%' OR lower(coalesce(p_source, '')) = 'cashier_session' THEN 'sales'
    WHEN lower(coalesce(p_source, '')) LIKE 'purchase%' THEN 'purchases'
    WHEN lower(coalesce(p_source, '')) LIKE 'expense%' THEN 'expense'
    WHEN lower(coalesce(p_source, '')) LIKE 'hr\_%' OR lower(coalesce(p_source, '')) LIKE 'payroll%' OR lower(coalesce(p_source, '')) LIKE 'salary%' THEN 'payroll'
    WHEN lower(coalesce(p_source, '')) = 'owner_drawing' THEN 'drawing'
    WHEN lower(coalesce(p_source, '')) LIKE 'milling\_%' OR lower(coalesce(p_source, '')) LIKE 'intake\_%' THEN 'milling'
    WHEN lower(coalesce(p_source, '')) LIKE 'production\_%' OR lower(coalesce(p_source, '')) = 'smart_manufacture' THEN 'production'
    WHEN lower(coalesce(p_source, '')) = 'fx_revaluation' THEN 'fx'
    ELSE 'other'
  END
$$;

-- ── السطور المصفّاة (أساس الصفحة والملخص) ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_treasury_register_lines(
  p_vessel_ids uuid[] DEFAULT NULL,
  p_vessel_types text[] DEFAULT NULL,
  p_currency_codes text[] DEFAULT NULL,
  p_direction text DEFAULT NULL,
  p_source_groups text[] DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_sort text DEFAULT NULL,
  p_limit integer DEFAULT NULL,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  line_id uuid,
  entry_id uuid,
  entry_number text,
  entry_date date,
  created_at timestamptz,
  entry_status text,
  source_type text,
  source_group text,
  source_id uuid,
  memo text,
  line_memo text,
  account_id uuid,
  account_code text,
  vessel_id uuid,
  vessel_type text,
  vessel_kind text,
  vessel_name text,
  shared_account boolean,
  currency_code text,
  exchange_rate numeric,
  original_debit numeric,
  original_credit numeric,
  debit numeric,
  credit numeric
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_q text := NULLIF(btrim(coalesce(p_search, '')), '');
  v_q_num numeric := CASE
    WHEN btrim(coalesce(p_search, '')) ~ '^[0-9]+(\.[0-9]+)?$' THEN btrim(p_search)::numeric
  END;
  v_ccy text[] := (SELECT array_agg(upper(btrim(c))) FROM unnest(p_currency_codes) c WHERE btrim(c) <> '');
  v_types text[] := (SELECT array_agg(lower(btrim(t))) FROM unnest(p_vessel_types) t WHERE btrim(t) <> '');
  v_groups text[] := (SELECT array_agg(lower(btrim(g))) FROM unnest(p_source_groups) g WHERE btrim(g) <> '');
  v_dir text := lower(NULLIF(btrim(coalesce(p_direction, '')), ''));
  v_ids uuid[] := CASE WHEN cardinality(p_vessel_ids) > 0 THEN p_vessel_ids END;
  v_accounts uuid[];
  v_sort text := lower(coalesce(NULLIF(btrim(p_sort), ''), 'date_desc'));
BEGIN
  IF v_dir = 'all' THEN v_dir := NULL; END IF;

  -- حسابات الأوعية المطلوبة أولاً، ثم تُقرأ سطورها بفهرس الحساب.
  WITH v AS (
    SELECT c.id AS vessel_id, 'cashbox'::text AS vessel_type, 'CASH'::text AS vessel_kind,
           c.name_ar AS vessel_name, c.branch_id, c.is_default, c.account_id
      FROM public.cashboxes c
     WHERE c.account_id IS NOT NULL
    UNION ALL
    SELECT b.id,
           CASE WHEN upper(b.kind) = 'WALLET' THEN 'wallet' ELSE 'bank' END,
           upper(b.kind), b.name_ar, b.branch_id, b.is_default, b.account_id
      FROM public.company_bank_accounts b
     WHERE b.account_id IS NOT NULL
  ),
  owners AS (
    -- مالك واحد لكل حساب (الافتراضي، ثم الصندوق، ثم الاسم) — لا تكرار للسطور.
    SELECT DISTINCT ON (v.account_id)
           v.account_id, v.vessel_id, v.vessel_type, v.vessel_kind, v.vessel_name, v.branch_id,
           count(*) OVER (PARTITION BY v.account_id) > 1 AS shared_account
      FROM v
     ORDER BY v.account_id, v.is_default DESC, (v.vessel_type = 'cashbox') DESC, v.vessel_name, v.vessel_id
  ),
  scope AS (
    SELECT o.account_id, a.code::text AS account_code, o.vessel_id, o.vessel_type,
           o.vessel_kind, o.vessel_name, o.shared_account
      FROM owners o
      JOIN public.accounts a ON a.id = o.account_id
     WHERE (v_ids IS NULL
            OR o.account_id IN (SELECT v.account_id FROM v WHERE v.vessel_id = ANY (v_ids)))
       AND (v_types IS NULL OR o.vessel_type = ANY (v_types))
       AND (p_branch_id IS NULL OR o.branch_id IS NULL OR o.branch_id = p_branch_id)
  )
  SELECT array_agg(scope.account_id) INTO v_accounts FROM scope;
  IF v_accounts IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH v AS (
    SELECT c.id AS vessel_id, 'cashbox'::text AS vessel_type, 'CASH'::text AS vessel_kind,
           c.name_ar AS vessel_name, c.branch_id, c.is_default, c.account_id
      FROM public.cashboxes c
     WHERE c.account_id IS NOT NULL
    UNION ALL
    SELECT b.id,
           CASE WHEN upper(b.kind) = 'WALLET' THEN 'wallet' ELSE 'bank' END,
           upper(b.kind), b.name_ar, b.branch_id, b.is_default, b.account_id
      FROM public.company_bank_accounts b
     WHERE b.account_id IS NOT NULL
  ),
  owners AS (
    -- مالك واحد لكل حساب (الافتراضي، ثم الصندوق، ثم الاسم) — لا تكرار للسطور.
    SELECT DISTINCT ON (v.account_id)
           v.account_id, v.vessel_id, v.vessel_type, v.vessel_kind, v.vessel_name, v.branch_id,
           count(*) OVER (PARTITION BY v.account_id) > 1 AS shared_account
      FROM v
     ORDER BY v.account_id, v.is_default DESC, (v.vessel_type = 'cashbox') DESC, v.vessel_name, v.vessel_id
  ),
  scope AS (
    SELECT o.account_id, a.code::text AS account_code, o.vessel_id, o.vessel_type,
           o.vessel_kind, o.vessel_name, o.shared_account
      FROM owners o
      JOIN public.accounts a ON a.id = o.account_id
     WHERE (v_ids IS NULL
            OR o.account_id IN (SELECT v.account_id FROM v WHERE v.vessel_id = ANY (v_ids)))
       AND (v_types IS NULL OR o.vessel_type = ANY (v_types))
       AND (p_branch_id IS NULL OR o.branch_id IS NULL OR o.branch_id = p_branch_id)
  ),
  base AS (
    SELECT
      jl.id AS line_id,
      je.id AS entry_id,
      je.entry_number::text AS entry_number,
      je.entry_date,
      je.created_at,
      je.status::text AS entry_status,
      je.source_type::text AS source_type,
      public.fn_treasury_source_group(je.source_type) AS source_group,
      je.source_id,
      je.memo::text AS memo,
      jl.memo::text AS line_memo,
      s.account_id,
      s.account_code,
      s.vessel_id,
      s.vessel_type,
      s.vessel_kind,
      s.vessel_name,
      s.shared_account,
      upper(btrim(jl.currency_code::text)) AS currency_code,
      jl.exchange_rate::numeric AS exchange_rate,
      jl.original_debit::numeric AS original_debit,
      jl.original_credit::numeric AS original_credit,
      jl.debit::numeric AS debit,
      jl.credit::numeric AS credit
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id
    JOIN scope s ON s.account_id = jl.account_id
    WHERE jl.account_id = ANY (v_accounts)
      AND je.status IN ('POSTED', 'REVERSED')
      AND (v_ccy IS NULL OR upper(btrim(jl.currency_code::text)) = ANY (v_ccy))
  )
  SELECT b.*
    FROM base b
   WHERE (p_from IS NULL OR b.entry_date >= p_from)
     AND (p_to IS NULL OR b.entry_date <= p_to)
     AND (v_dir IS NULL
          OR (v_dir = 'in' AND b.debit > 0)
          OR (v_dir = 'out' AND b.credit > 0))
     AND (v_groups IS NULL OR b.source_group = ANY (v_groups))
     AND (
       v_q IS NULL
       OR b.entry_number ILIKE '%' || v_q || '%'
       OR b.memo ILIKE '%' || v_q || '%'
       OR coalesce(b.line_memo, '') ILIKE '%' || v_q || '%'
       OR b.vessel_name ILIKE '%' || v_q || '%'
       OR b.currency_code ILIKE v_q
       OR (v_q_num IS NOT NULL AND v_q_num IN (b.original_debit, b.original_credit, b.debit, b.credit))
       OR EXISTS (
         SELECT 1
           FROM public.journal_lines pl
           LEFT JOIN public.customers cu
             ON lower(pl.partner_type) = 'customer' AND cu.id = pl.partner_id
           LEFT JOIN public.suppliers su
             ON lower(pl.partner_type) = 'supplier' AND su.id = pl.partner_id
           LEFT JOIN public.hr_employees em
             ON lower(pl.partner_type) = 'employee' AND em.id = pl.partner_id
          WHERE pl.entry_id = b.entry_id
            AND pl.partner_id IS NOT NULL
            AND coalesce(cu.name, su.name, em.full_name_ar, '') ILIKE '%' || v_q || '%'
       )
     )
   ORDER BY
     CASE WHEN v_sort = 'amount_desc' THEN GREATEST(b.debit, b.credit) END DESC NULLS LAST,
     CASE WHEN v_sort = 'amount_asc' THEN GREATEST(b.debit, b.credit) END ASC NULLS LAST,
     CASE WHEN v_sort = 'date_asc' THEN b.entry_date END ASC NULLS LAST,
     CASE WHEN v_sort = 'date_asc' THEN b.created_at END ASC NULLS LAST,
     CASE WHEN v_sort = 'date_asc' THEN b.line_id END ASC NULLS LAST,
     CASE WHEN v_sort <> 'none' THEN b.entry_date END DESC NULLS LAST,
     CASE WHEN v_sort <> 'none' THEN b.created_at END DESC NULLS LAST,
     CASE WHEN v_sort <> 'none' THEN b.line_id END DESC NULLS LAST
   LIMIT p_limit
   OFFSET GREATEST(0, coalesce(p_offset, 0));
END;
$$;

-- ── صفحة من السجل ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_treasury_register_page(
  p_vessel_ids uuid[] DEFAULT NULL,
  p_vessel_types text[] DEFAULT NULL,
  p_currency_codes text[] DEFAULT NULL,
  p_direction text DEFAULT NULL,
  p_source_groups text[] DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_sort text DEFAULT 'date_desc',
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 50), 500));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_sort text := lower(COALESCE(NULLIF(btrim(p_sort), ''), 'date_desc'));
  v_rows jsonb;
  v_fetched integer;
BEGIN
  -- الترتيب والقصّ داخل دالة السطور (Top-N) فلا تُجمع كل السطور في الذاكرة.
  WITH page AS (
    SELECT f.*, (f.ordinality + v_offset)::integer AS ord
      FROM public.fn_treasury_register_lines(
        p_vessel_ids, p_vessel_types, p_currency_codes, p_direction,
        p_source_groups, p_from, p_to, p_branch_id, p_search,
        v_sort, v_limit + 1, v_offset) WITH ORDINALITY AS f
  )
  SELECT
    COALESCE(jsonb_agg(
      (to_jsonb(pg) - 'ordinality') || jsonb_build_object(
        'party_name', party.party_name,
        'party_type', party.party_type,
        'counter_vessel_name', counter.vessel_name,
        'counter_vessel_type', counter.vessel_type
      ) ORDER BY pg.ord
    ) FILTER (WHERE pg.ord <= v_offset + v_limit), '[]'::jsonb),
    count(*)
    INTO v_rows, v_fetched
    FROM page pg
    LEFT JOIN LATERAL (
      SELECT coalesce(cu.name, su.name, em.full_name_ar) AS party_name,
             lower(pl.partner_type) AS party_type
        FROM public.journal_lines pl
        LEFT JOIN public.customers cu
          ON lower(pl.partner_type) = 'customer' AND cu.id = pl.partner_id
        LEFT JOIN public.suppliers su
          ON lower(pl.partner_type) = 'supplier' AND su.id = pl.partner_id
        LEFT JOIN public.hr_employees em
          ON lower(pl.partner_type) = 'employee' AND em.id = pl.partner_id
       WHERE pl.entry_id = pg.entry_id
         AND pl.partner_id IS NOT NULL
         AND coalesce(cu.name, su.name, em.full_name_ar) IS NOT NULL
       ORDER BY (pl.id = pg.line_id) DESC, pl.id
       LIMIT 1
    ) party ON true
    LEFT JOIN LATERAL (
      -- الوعاء المقابل في التحويلات: سطر آخر بالقيد نفسه على حساب وعاء مختلف.
      SELECT x.vessel_name, x.vessel_type
        FROM public.journal_lines ol
        JOIN LATERAL (
          SELECT c.name_ar AS vessel_name, 'cashbox'::text AS vessel_type
            FROM public.cashboxes c WHERE c.account_id = ol.account_id
          UNION ALL
          SELECT b.name_ar, CASE WHEN upper(b.kind) = 'WALLET' THEN 'wallet' ELSE 'bank' END
            FROM public.company_bank_accounts b WHERE b.account_id = ol.account_id
          LIMIT 1
        ) x ON true
       WHERE pg.source_group = 'transfer'
         AND ol.entry_id = pg.entry_id
         AND ol.account_id <> pg.account_id
         AND ((pg.debit > 0 AND ol.credit > 0) OR (pg.credit > 0 AND ol.debit > 0))
       LIMIT 1
    ) counter ON true;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'has_more', v_fetched > v_limit,
    'offset', v_offset,
    'limit', v_limit
  );
END;
$$;

-- ── ملخص كامل السطور المطابقة ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_treasury_register_summary(
  p_vessel_ids uuid[] DEFAULT NULL,
  p_vessel_types text[] DEFAULT NULL,
  p_currency_codes text[] DEFAULT NULL,
  p_direction text DEFAULT NULL,
  p_source_groups text[] DEFAULT NULL,
  p_from date DEFAULT NULL,
  p_to date DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH f AS MATERIALIZED (
    SELECT *
      FROM public.fn_treasury_register_lines(
        p_vessel_ids, p_vessel_types, p_currency_codes, p_direction,
        p_source_groups, p_from, p_to, p_branch_id, p_search, 'none', NULL, 0)
  ),
  t AS (
    SELECT count(*) AS n,
           count(*) FILTER (WHERE f.debit > 0) AS n_in,
           count(*) FILTER (WHERE f.credit > 0) AS n_out,
           round(coalesce(sum(f.debit), 0), 2) AS inflow_base,
           round(coalesce(sum(f.credit), 0), 2) AS outflow_base,
           min(f.entry_date) AS first_date,
           max(f.entry_date) AS last_date,
           max(f.created_at) AS last_at
      FROM f
  )
  SELECT jsonb_build_object(
    'count', t.n,
    'inflow_count', t.n_in,
    'outflow_count', t.n_out,
    'inflow_base', t.inflow_base,
    'outflow_base', t.outflow_base,
    'first_date', t.first_date,
    'last_date', t.last_date,
    'last_at', t.last_at,
    'by_currency', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'currency_code', g.currency_code,
               'count', g.n,
               'inflow', g.inflow,
               'outflow', g.outflow,
               'inflow_base', g.inflow_base,
               'outflow_base', g.outflow_base
             ) ORDER BY g.inflow_base + g.outflow_base DESC, g.currency_code)
        FROM (
          SELECT f.currency_code, count(*) AS n,
                 round(sum(f.original_debit), 2) AS inflow,
                 round(sum(f.original_credit), 2) AS outflow,
                 round(sum(f.debit), 2) AS inflow_base,
                 round(sum(f.credit), 2) AS outflow_base
            FROM f GROUP BY f.currency_code
        ) g
    ), '[]'::jsonb),
    'by_group', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'group', g.source_group,
               'count', g.n,
               'inflow_base', g.inflow_base,
               'outflow_base', g.outflow_base
             ) ORDER BY g.n DESC, g.source_group)
        FROM (
          SELECT f.source_group, count(*) AS n,
                 round(sum(f.debit), 2) AS inflow_base,
                 round(sum(f.credit), 2) AS outflow_base
            FROM f GROUP BY f.source_group
        ) g
    ), '[]'::jsonb),
    'by_vessel', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'vessel_id', g.vessel_id,
               'vessel_type', g.vessel_type,
               'count', g.n,
               'inflow_base', g.inflow_base,
               'outflow_base', g.outflow_base,
               'last_at', g.last_at
             ) ORDER BY g.n DESC)
        FROM (
          SELECT f.vessel_id, f.vessel_type, count(*) AS n,
                 round(sum(f.debit), 2) AS inflow_base,
                 round(sum(f.credit), 2) AS outflow_base,
                 max(f.created_at) AS last_at
            FROM f GROUP BY f.vessel_id, f.vessel_type
        ) g
    ), '[]'::jsonb)
  )
  FROM t
$$;

REVOKE ALL ON FUNCTION public.fn_treasury_register_lines(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_treasury_register_page(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_treasury_register_summary(uuid[], text[], text[], text, text[], date, date, uuid, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_lines(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_page(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_summary(uuid[], text[], text[], text, text[], date, date, uuid, text) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text) TO service_role;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_lines(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) TO service_role;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_page(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer) TO service_role;
    GRANT EXECUTE ON FUNCTION public.fn_treasury_register_summary(uuid[], text[], text[], text, text[], date, date, uuid, text) TO service_role;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_treasury_register_page(uuid[], text[], text[], text, text[], date, date, uuid, text, text, integer, integer)
  IS 'سجل الخزينة من الأستاذ: صفحة مرتبة مع الطرف المقابل والوعاء المقابل (شاشة /treasury).';
COMMENT ON FUNCTION public.fn_treasury_register_summary(uuid[], text[], text[], text, text[], date, date, uuid, text)
  IS 'ملخص سجل الخزينة على كامل السطور المطابقة للتصفية: العملات والأنواع والأوعية.';

NOTIFY pgrst, 'reload schema';

COMMIT;
