-- إصلاح التقارير المحاسبية بعد تعديل أو إلغاء المستندات.
-- القيد الأصلي لا يُحذف؛ يتحول إلى REVERSED ويقابله قيد عكسي POSTED.
-- لذلك يجب أن تجمع التقارير الحالتين حتى يتصفّر المستند الملغى، وتظهر
-- النسخة الجديدة فقط عند تعديل مستند.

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
AS $$
  WITH RECURSIVE coa_tree AS (
    SELECT a.id, a.code, a.name_ar, a.account_type, a.parent_id,
           CAST(NULL AS varchar(20)) AS parent_code, 1 AS level,
           a.is_postable, a.is_system, a.is_active, a.notes,
           ARRAY[a.code::text] AS path
      FROM public.accounts a
     WHERE a.parent_id IS NULL
    UNION ALL
    SELECT c.id, c.code, c.name_ar, c.account_type, c.parent_id,
           p.code AS parent_code, p.level + 1 AS level,
           c.is_postable, c.is_system, c.is_active, c.notes,
           p.path || c.code::text AS path
      FROM public.accounts c
      JOIN coa_tree p ON c.parent_id = p.id
  ),
  account_balances AS (
    SELECT jl.account_id,
           round(coalesce(sum(jl.debit), 0), 2) AS debit,
           round(coalesce(sum(jl.credit), 0), 2) AS credit
      FROM public.journal_lines jl
      JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.status IN ('POSTED', 'REVERSED')
     GROUP BY jl.account_id
  ),
  children_counts AS (
    SELECT parent_id, count(*) AS cnt
      FROM public.accounts
     WHERE parent_id IS NOT NULL
     GROUP BY parent_id
  )
  SELECT t.id, t.code, t.name_ar, t.account_type,
         t.parent_id, t.parent_code, t.level, t.is_postable,
         t.is_system, t.is_active, t.notes,
         coalesce(ab.debit, 0), coalesce(ab.credit, 0),
         CASE WHEN t.account_type IN ('ASSET', 'EXPENSE')
              THEN round(coalesce(ab.debit, 0) - coalesce(ab.credit, 0), 2)
              ELSE round(coalesce(ab.credit, 0) - coalesce(ab.debit, 0), 2)
          END,
         coalesce(cc.cnt, 0)
    FROM coa_tree t
    LEFT JOIN account_balances ab ON ab.account_id = t.id
    LEFT JOIN children_counts cc ON cc.parent_id = t.id
   ORDER BY t.code ASC;
$$;

REVOKE ALL ON FUNCTION public.get_chart_of_accounts_tree() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chart_of_accounts_tree() TO authenticated, service_role;

