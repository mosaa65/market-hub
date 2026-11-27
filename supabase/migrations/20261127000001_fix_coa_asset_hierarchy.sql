-- ============================================================================
-- 20261127000001_fix_coa_asset_hierarchy.sql
--
-- تصحيح انطواء شجرة الحسابات لحسابات الأصول والحسابات الفرعية غير المرتبطة:
--   1. ربط حساب 1221 (أوراق قبض) وحساب 1231 (إيرادات مستحقة القبض) بالأب 1200
--      (المدينون والذمم المدينة التجارية).
--   2. ربط أي حسابات فرعية يتيمة بالحساب الأب المناظر وفق معيار كود الدليل.
--   3. إعادة تعريف دالة get_chart_of_accounts_tree لضمان إرجاع شجرة كاملة ومتسقة.
-- ============================================================================

BEGIN;

-- 1. ربط حسابات الأصول المدينة غير المربوطة
UPDATE public.accounts child
   SET parent_id = parent.id
  FROM public.accounts parent
 WHERE parent.code = '1200'
   AND child.code IN ('1221', '1231')
   AND (child.parent_id IS NULL OR child.parent_id IS DISTINCT FROM parent.id);

-- 2. معالجة الحسابات الفرعية التابعة لرؤوس المجموعات
UPDATE public.accounts child
   SET parent_id = parent.id
  FROM public.accounts parent
 WHERE child.parent_id IS NULL
   AND child.code NOT IN ('1000', '2000', '3000', '4000', '5000')
   AND (
     (child.code LIKE '11%' AND child.code <> '1100' AND parent.code = '1100') OR
     (child.code LIKE '12%' AND child.code <> '1200' AND parent.code = '1200') OR
     (child.code LIKE '13%' AND child.code <> '1300' AND parent.code = '1300') OR
     (child.code LIKE '14%' AND child.code <> '1400' AND parent.code = '1400') OR
     (child.code LIKE '15%' AND child.code <> '1500' AND parent.code = '1500') OR
     (child.code LIKE '21%' AND child.code <> '2100' AND parent.code = '2100') OR
     (child.code LIKE '22%' AND child.code <> '2200' AND parent.code = '2200') OR
     (child.code LIKE '23%' AND child.code <> '2300' AND parent.code = '2300') OR
     (child.code LIKE '31%' AND child.code <> '3100' AND parent.code = '3100') OR
     (child.code LIKE '39%' AND child.code <> '3900' AND parent.code = '3900') OR
     (child.code LIKE '41%' AND child.code <> '4100' AND parent.code = '4100') OR
     (child.code LIKE '49%' AND child.code <> '4900' AND parent.code = '4900') OR
     (child.code LIKE '51%' AND child.code <> '5100' AND parent.code = '5100') OR
     (child.code LIKE '52%' AND child.code <> '5200' AND parent.code = '5200') OR
     (child.code LIKE '53%' AND child.code <> '5300' AND parent.code = '5300') OR
     (child.code LIKE '54%' AND child.code <> '5400' AND parent.code = '5400') OR
     (child.code LIKE '56%' AND child.code <> '5600' AND parent.code = '5600') OR
     (child.code LIKE '59%' AND child.code <> '5900' AND parent.code = '5900')
   );

-- 3. تحديث دالة get_chart_of_accounts_tree()
CREATE OR REPLACE FUNCTION public.get_chart_of_accounts_tree()
RETURNS TABLE(
  id uuid,
  code character varying,
  name_ar text,
  account_type public.account_type,
  parent_id uuid,
  parent_code character varying,
  level integer,
  is_postable boolean,
  is_system boolean,
  is_active boolean,
  notes text,
  total_debit numeric,
  total_credit numeric,
  current_balance numeric,
  children_count bigint
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS 3886
  WITH RECURSIVE coa_tree AS (
    SELECT
      a.id,
      a.code,
      a.name_ar,
      a.account_type,
      a.parent_id,
      CAST(NULL AS varchar(20)) AS parent_code,
      1 AS level,
      a.is_postable,
      a.is_system,
      a.is_active,
      a.notes,
      ARRAY[a.code::text] AS path
    FROM public.accounts a
    WHERE a.parent_id IS NULL

    UNION ALL

    SELECT
      c.id,
      c.code,
      c.name_ar,
      c.account_type,
      c.parent_id,
      p.code AS parent_code,
      p.level + 1 AS level,
      c.is_postable,
      c.is_system,
      c.is_active,
      c.notes,
      p.path || c.code::text AS path
    FROM public.accounts c
    JOIN coa_tree p ON c.parent_id = p.id
  ),
  account_balances AS (
    SELECT
      jl.account_id,
      round(coalesce(sum(jl.debit), 0), 2) AS debit,
      round(coalesce(sum(jl.credit), 0), 2) AS credit
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id AND je.status = 'POSTED'
    GROUP BY jl.account_id
  ),
  children_counts AS (
    SELECT parent_id, count(*) AS cnt
    FROM public.accounts
    WHERE parent_id IS NOT NULL
    GROUP BY parent_id
  )
  SELECT
    t.id,
    t.code,
    t.name_ar,
    t.account_type,
    t.parent_id,
    t.parent_code,
    t.level,
    t.is_postable,
    t.is_system,
    t.is_active,
    t.notes,
    coalesce(ab.debit, 0) AS total_debit,
    coalesce(ab.credit, 0) AS total_credit,
    CASE
      WHEN t.account_type IN ('ASSET', 'EXPENSE') THEN
        round(coalesce(ab.debit, 0) - coalesce(ab.credit, 0), 2)
      ELSE
        round(coalesce(ab.credit, 0) - coalesce(ab.debit, 0), 2)
    END AS current_balance,
    coalesce(cc.cnt, 0) AS children_count
  FROM coa_tree t
  LEFT JOIN account_balances ab ON ab.account_id = t.id
  LEFT JOIN children_counts cc ON cc.parent_id = t.id
  ORDER BY t.code ASC;
3886;

REVOKE ALL ON FUNCTION public.get_chart_of_accounts_tree() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chart_of_accounts_tree() TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
