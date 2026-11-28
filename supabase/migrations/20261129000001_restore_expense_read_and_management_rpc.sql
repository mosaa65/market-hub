-- ============================================================================
-- 20261128000001_restore_expense_read_and_management_rpc.sql
--
-- استعادة دوال قراءة وإدارة المصروفات والتصنيفات اللازمة لواجهات التطبيق:
--   1. expense_summary: إحصائيات وبطاقات لوحة المصروفات (Total, Paid, Unpaid, Pending)
--   2. expense_lookups: بنود وتصنيفات المصروفات والمستودعات ومراكز التكلفة لواجهات التسجيل
--   3. list_expenses: جدول أرشيف وسجل المصروفات مع التصفية والصفحات
--   4. expense_detail: عرض تفاصيل المصروف كاملة مع البنود والدفعات والاعتمادات
--   5. expense_category_management: جلب تصنيفات المصروفات مع الحسابات المرتبطة لشاشة الإعدادات
--   6. expense_category_postable_accounts: جلب حسابات المصروفات القابلة للترحيل لربطها
--   7. save_expense_category: إضافة وتعديل تصنيف مصروف
--   8. delete_expense_category: حذف أو أرشفة تصنيف مصروف
-- ============================================================================

BEGIN;

-- ── 1. expense_summary ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.expense_summary(
  p_date_from date DEFAULT NULL::date,
  p_date_to date DEFAULT NULL::date,
  p_warehouse_id uuid DEFAULT NULL::uuid
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH scoped AS (
    SELECT e.*
    FROM public.expense_entries e
    WHERE (p_date_from IS NULL OR e.expense_date >= p_date_from)
      AND (p_date_to   IS NULL OR e.expense_date <= p_date_to)
      AND (p_warehouse_id IS NULL OR e.warehouse_id = p_warehouse_id)
      AND e.status NOT IN ('CANCELLED', 'REVERSED')
  )
  SELECT jsonb_build_object(
    'period_total',      COALESCE(sum(total_amount), 0),
    'posted_total',      COALESCE(sum(total_amount) FILTER (
                           WHERE status IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED')), 0),
    'paid_total',        COALESCE(sum(paid_amount), 0),
    'outstanding_total', COALESCE(sum(remaining_amount) FILTER (
                           WHERE status IN ('POSTED', 'PARTIALLY_PAID') AND remaining_amount > 0.005), 0),
    'pending_total',     COALESCE(sum(total_amount) FILTER (WHERE status = 'SUBMITTED'), 0),
    'draft_total',       COALESCE(sum(total_amount) FILTER (WHERE status IN ('DRAFT', 'REJECTED')), 0),
    'total_count',       count(*),
    'pending_count',     count(*) FILTER (WHERE status = 'SUBMITTED'),
    'unpaid_count',      count(*) FILTER (WHERE status = 'POSTED'),
    'partial_count',     count(*) FILTER (WHERE status = 'PARTIALLY_PAID'),
    'paid_count',        count(*) FILTER (WHERE status IN ('PAID', 'CLOSED')),
    'draft_count',       count(*) FILTER (WHERE status IN ('DRAFT', 'REJECTED')),
    'overdue_count',     count(*) FILTER (
                           WHERE status IN ('POSTED', 'PARTIALLY_PAID')
                             AND due_date IS NOT NULL
                             AND due_date < CURRENT_DATE
                             AND remaining_amount > 0.005),
    'overdue_total',     COALESCE(sum(remaining_amount) FILTER (
                           WHERE status IN ('POSTED', 'PARTIALLY_PAID')
                             AND due_date IS NOT NULL
                             AND due_date < CURRENT_DATE
                             AND remaining_amount > 0.005), 0)
  )
  FROM scoped;
$$;

-- ── 2. expense_lookups ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.expense_lookups(p_include_archived boolean DEFAULT false)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object(
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'name_ar', c.name_ar,
               'is_active', c.is_active,
               'sort_order', c.sort_order,
               'usage_count', (SELECT count(*) FROM public.expense_lines l WHERE l.category_id = c.id),
               'account_id', c.account_id,
               'account_code', a.code,
               'account_name_ar', a.name_ar,
               'account_costing_scope', a.costing_scope
             ) ORDER BY c.sort_order, c.name)
      FROM public.expense_categories c
      LEFT JOIN public.accounts a ON a.id = c.account_id
      WHERE p_include_archived OR c.is_active
    ), '[]'::jsonb),
    'warehouses', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', w.id, 'name', w.name, 'name_ar', w.name_ar, 'is_default', w.is_default
             ) ORDER BY w.name)
      FROM public.warehouses w
      WHERE w.is_active IS NOT FALSE
    ), '[]'::jsonb),
    'cost_centers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', cc.id, 'code', cc.code, 'name', cc.name, 'name_ar', cc.name_ar
             ) ORDER BY cc.name)
      FROM public.expense_cost_centers cc
      WHERE cc.is_active
    ), '[]'::jsonb),
    'projects', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', pj.id, 'code', pj.code, 'name', pj.name, 'name_ar', pj.name_ar
             ) ORDER BY pj.name)
      FROM public.expense_projects pj
      WHERE pj.is_active
    ), '[]'::jsonb),
    'suppliers', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) ORDER BY s.name)
      FROM public.suppliers s
      WHERE s.is_active IS NOT FALSE
    ), '[]'::jsonb),
    'employees', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name) ORDER BY p.full_name)
      FROM public.profiles p
      WHERE p.is_active IS NOT FALSE
        AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = p.id)
        AND p.full_name NOT ILIKE '%سوبر%'
        AND p.full_name NOT ILIKE '%superadmin%'
    ), '[]'::jsonb),
    'financial_accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'code', a.code, 'name_ar', a.name_ar,
               'account_type', a.account_type,
               'requires_reconciliation', a.requires_reconciliation
             ) ORDER BY a.code)
      FROM public.accounts a
      WHERE a.is_active IS NOT FALSE
        AND (a.requires_reconciliation IS TRUE OR a.code LIKE '11%')
    ), '[]'::jsonb)
  );
$$;

-- ── 3. list_expenses ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.list_expenses(
  p_search text DEFAULT NULL::text,
  p_status public.expense_status[] DEFAULT NULL::public.expense_status[],
  p_category_id uuid DEFAULT NULL::uuid,
  p_warehouse_id uuid DEFAULT NULL::uuid,
  p_cost_center_id uuid DEFAULT NULL::uuid,
  p_project_id uuid DEFAULT NULL::uuid,
  p_supplier_id uuid DEFAULT NULL::uuid,
  p_employee_id uuid DEFAULT NULL::uuid,
  p_payment_state text DEFAULT NULL::text,
  p_date_from date DEFAULT NULL::date,
  p_date_to date DEFAULT NULL::date,
  p_amount_min numeric DEFAULT NULL::numeric,
  p_amount_max numeric DEFAULT NULL::numeric,
  p_category_ids uuid[] DEFAULT NULL::uuid[],
  p_limit integer DEFAULT 50,
  p_cursor_date date DEFAULT NULL::date,
  p_cursor_id uuid DEFAULT NULL::uuid
)
RETURNS TABLE(
  id uuid,
  reference text,
  status public.expense_status,
  entry_type public.expense_entry_type,
  payee_type public.expense_payee_type,
  payee_name text,
  supplier_id uuid,
  supplier_name text,
  employee_id uuid,
  employee_name text,
  warehouse_id uuid,
  warehouse_name text,
  cost_center_id uuid,
  cost_center_name text,
  project_id uuid,
  project_name text,
  expense_date date,
  due_date date,
  posting_date date,
  description text,
  note text,
  total_amount numeric,
  paid_amount numeric,
  remaining_amount numeric,
  line_count integer,
  primary_category text,
  primary_category_ar text,
  version integer,
  created_by uuid,
  created_by_name text,
  created_at timestamp with time zone,
  approved_at timestamp with time zone,
  posted_at timestamp with time zone,
  total_count bigint,
  next_cursor_date date,
  next_cursor_id uuid
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  WITH all_matching AS (
    SELECT
      e.id, e.reference, e.status, e.entry_type, e.payee_type, e.payee_name,
      e.supplier_id, e.employee_id, e.warehouse_id, e.cost_center_id, e.project_id,
      e.expense_date, e.due_date, e.posting_date, e.description, e.note,
      e.total_amount, e.paid_amount, e.remaining_amount, e.line_count,
      e.version, e.created_by, e.created_at, e.approved_at, e.posted_at,
      count(*) OVER () AS full_count
    FROM public.expense_entries e
    WHERE
      (p_search IS NULL OR btrim(p_search) = '' OR
        e.reference ILIKE '%' || btrim(p_search) || '%' OR
        COALESCE(e.description, '') ILIKE '%' || btrim(p_search) || '%' OR
        COALESCE(e.note, '')        ILIKE '%' || btrim(p_search) || '%' OR
        COALESCE(e.payee_name, '')  ILIKE '%' || btrim(p_search) || '%')
      AND (p_status IS NULL OR e.status = ANY (p_status))
      AND (p_warehouse_id   IS NULL OR e.warehouse_id   = p_warehouse_id)
      AND (p_cost_center_id IS NULL OR e.cost_center_id = p_cost_center_id)
      AND (p_project_id     IS NULL OR e.project_id     = p_project_id)
      AND (p_supplier_id    IS NULL OR e.supplier_id    = p_supplier_id)
      AND (p_employee_id    IS NULL OR e.employee_id    = p_employee_id)
      AND (p_date_from IS NULL OR e.expense_date >= p_date_from)
      AND (p_date_to   IS NULL OR e.expense_date <= p_date_to)
      AND (p_amount_min IS NULL OR e.total_amount >= p_amount_min)
      AND (p_amount_max IS NULL OR e.total_amount <= p_amount_max)
      AND (
        p_payment_state IS NULL
        OR (p_payment_state = 'unpaid'  AND e.paid_amount <= 0)
        OR (p_payment_state = 'partial' AND e.paid_amount > 0
                                        AND e.paid_amount < e.total_amount - 0.005)
        OR (p_payment_state = 'paid'    AND e.paid_amount >= e.total_amount - 0.005)
      )
      AND (
        p_category_id IS NULL
        OR EXISTS (SELECT 1 FROM public.expense_lines l
                   WHERE l.entry_id = e.id AND l.category_id = p_category_id)
      )
      AND (
        p_category_ids IS NULL OR cardinality(p_category_ids) = 0
        OR EXISTS (SELECT 1 FROM public.expense_lines l
                   WHERE l.entry_id = e.id AND l.category_id = ANY (p_category_ids))
      )
  ),
  paged AS (
    SELECT *
    FROM all_matching m
    WHERE (
      p_cursor_date IS NULL
      OR (m.expense_date, m.id) < (p_cursor_date, COALESCE(p_cursor_id, m.id))
    )
    ORDER BY m.expense_date DESC, m.id DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
  )
  SELECT
    c.id, c.reference, c.status, c.entry_type, c.payee_type, c.payee_name,
    c.supplier_id, s.name,
    c.employee_id, pr.full_name,
    c.warehouse_id, w.name,
    c.cost_center_id, cc.name,
    c.project_id, pj.name,
    c.expense_date, c.due_date, c.posting_date, c.description, c.note,
    c.total_amount, c.paid_amount, c.remaining_amount, c.line_count,
    cat.name, cat.name_ar,
    c.version, c.created_by, cb.full_name,
    c.created_at, c.approved_at, c.posted_at,
    c.full_count,
    c.expense_date AS next_cursor_date,
    c.id AS next_cursor_id
  FROM paged c
  LEFT JOIN public.suppliers s ON s.id = c.supplier_id
  LEFT JOIN public.profiles pr ON pr.id = c.employee_id
  LEFT JOIN public.profiles cb ON cb.id = c.created_by
  LEFT JOIN public.warehouses w ON w.id = c.warehouse_id
  LEFT JOIN public.expense_cost_centers cc ON cc.id = c.cost_center_id
  LEFT JOIN public.expense_projects pj ON pj.id = c.project_id
  LEFT JOIN LATERAL (
    SELECT cat_inner.name, cat_inner.name_ar
    FROM public.expense_lines el
    JOIN public.expense_categories cat_inner ON cat_inner.id = el.category_id
    WHERE el.entry_id = c.id
    ORDER BY el.line_no
    LIMIT 1
  ) cat ON true
  ORDER BY c.expense_date DESC, c.id DESC;
$$;

-- ── 4. expense_detail ───────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.expense_detail(p_entry_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT jsonb_build_object(
    'entry', to_jsonb(e) || jsonb_build_object(
      'supplier_name',    s.name,
      'employee_name',    pr.full_name,
      'warehouse_name',   w.name,
      'cost_center_name', cc.name,
      'project_name',     pj.name,
      'created_by_name',  cb.full_name,
      'approved_by_name', ab.full_name,
      'posted_by_name',   pb.full_name,
      'can_edit',    (e.status IN ('DRAFT', 'REJECTED'))
                     AND (e.created_by = auth.uid() OR public.expense_role_rank(auth.uid()) >= 30),
      'can_submit',  (e.status IN ('DRAFT', 'REJECTED'))
                     AND (e.created_by = auth.uid() OR public.expense_role_rank(auth.uid()) >= 30),
      'can_approve', (e.status = 'SUBMITTED') AND public.expense_can(auth.uid(), 'expense.approve'),
      'can_post',    (e.status IN ('APPROVED', 'DRAFT')) AND public.expense_can(auth.uid(), 'expense.post'),
      'can_pay',     (e.status IN ('POSTED', 'PARTIALLY_PAID')) AND public.expense_can(auth.uid(), 'expense.pay'),
      'can_cancel',  (e.status IN ('DRAFT', 'REJECTED', 'SUBMITTED', 'APPROVED'))
                     AND public.expense_can(auth.uid(), 'expense.cancel'),
      'can_reverse', (e.status IN ('POSTED', 'PARTIALLY_PAID', 'PAID'))
                     AND public.expense_can(auth.uid(), 'expense.reverse')
    ),
    'lines', COALESCE((
      SELECT jsonb_agg(
        to_jsonb(l) || jsonb_build_object(
          'category_name',    c.name,
          'category_name_ar', c.name_ar,
          'cost_center_name', cc.name,
          'project_name',     pj.name
        ) ORDER BY l.line_no
      )
      FROM public.expense_lines l
      LEFT JOIN public.expense_categories c   ON c.id  = l.category_id
      LEFT JOIN public.expense_cost_centers cc ON cc.id = l.cost_center_id
      LEFT JOIN public.expense_projects pj    ON pj.id = l.project_id
      WHERE l.entry_id = e.id
    ), '[]'::jsonb),
    'payments', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('created_by_name', pc.full_name)
                       ORDER BY p.payment_date, p.created_at)
      FROM public.expense_payments p
      LEFT JOIN public.profiles pc ON pc.id = p.created_by
      WHERE p.entry_id = e.id
    ), '[]'::jsonb),
    'approvals', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object('actor_name', ac.full_name)
                       ORDER BY a.sequence)
      FROM public.expense_approvals a
      LEFT JOIN public.profiles ac ON ac.id = a.actor_id
      WHERE a.entry_id = e.id
    ), '[]'::jsonb),
    'attachments', COALESCE((
      SELECT jsonb_agg(to_jsonb(t) || jsonb_build_object('uploaded_by_name', tc.full_name)
                       ORDER BY t.created_at)
      FROM public.expense_attachments t
      LEFT JOIN public.profiles tc ON tc.id = t.uploaded_by
      WHERE t.entry_id = e.id
    ), '[]'::jsonb)
  )
  FROM public.expense_entries e
  LEFT JOIN public.suppliers s  ON s.id  = e.supplier_id
  LEFT JOIN public.profiles  pr ON pr.id = e.employee_id
  LEFT JOIN public.profiles  cb ON cb.id = e.created_by
  LEFT JOIN public.profiles  ab ON ab.id = e.approved_by
  LEFT JOIN public.profiles  pb ON pb.id = e.posted_by
  LEFT JOIN public.warehouses w ON w.id  = e.warehouse_id
  LEFT JOIN public.expense_cost_centers cc ON cc.id = e.cost_center_id
  LEFT JOIN public.expense_projects pj      ON pj.id = e.project_id
  WHERE e.id = p_entry_id;
$$;

-- ── 5. expense_category_management ──────────────────────────────────────────
DROP FUNCTION IF EXISTS public.expense_category_management();
CREATE OR REPLACE FUNCTION public.expense_category_management()
RETURNS TABLE(
  id uuid,
  name text,
  name_ar text,
  notes text,
  is_active boolean,
  account_id uuid,
  account_code text,
  account_name_ar text,
  account_costing_scope text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT c.id, c.name, c.name_ar, c.notes, c.is_active,
         c.account_id, a.code::text, a.name_ar, a.costing_scope AS account_costing_scope
    FROM public.expense_categories c
    LEFT JOIN public.accounts a ON a.id = c.account_id
   ORDER BY c.sort_order, c.name;
$$;

-- ── 6. expense_category_postable_accounts ───────────────────────────────────
CREATE OR REPLACE FUNCTION public.expense_category_postable_accounts()
RETURNS TABLE(id uuid, code text, name_ar text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT a.id, a.code::text, a.name_ar
    FROM public.accounts a
   WHERE a.account_type::text = 'EXPENSE' AND a.is_active AND a.is_postable
   ORDER BY a.code;
$$;

-- ── 7. save_expense_category ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.save_expense_category(
  p_id uuid DEFAULT NULL::uuid,
  p_name text DEFAULT NULL::text,
  p_name_ar text DEFAULT NULL::text,
  p_sort_order integer DEFAULT NULL::integer,
  p_notes text DEFAULT NULL::text,
  p_is_active boolean DEFAULT NULL::boolean,
  p_account_id uuid DEFAULT NULL::uuid
) RETURNS public.expense_categories
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user     uuid := auth.uid();
  v_category public.expense_categories;
  v_name     text := nullif(btrim(coalesce(p_name, '')), '');
BEGIN
  IF p_id IS NULL THEN
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'A category needs a name' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.expense_categories (
      name, name_ar, sort_order, notes, created_by, is_active, account_id
    )
    VALUES (
      v_name,
      nullif(btrim(coalesce(p_name_ar, '')), ''),
      COALESCE(p_sort_order, 100),
      nullif(btrim(coalesce(p_notes, '')), ''),
      v_user,
      COALESCE(p_is_active, true),
      p_account_id
    )
    RETURNING * INTO v_category;
  ELSE
    IF v_name IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.expense_categories c
      WHERE upper(btrim(c.name)) = upper(v_name) AND c.id <> p_id
    ) THEN
      RAISE EXCEPTION 'A category named "%" already exists', v_name USING ERRCODE = '23505';
    END IF;

    UPDATE public.expense_categories
       SET name       = COALESCE(v_name, name),
           name_ar    = CASE WHEN p_name_ar IS NULL THEN name_ar
                             ELSE nullif(btrim(p_name_ar), '') END,
           sort_order = COALESCE(p_sort_order, sort_order),
           notes      = CASE WHEN p_notes IS NULL THEN notes
                             ELSE nullif(btrim(p_notes), '') END,
           is_active  = COALESCE(p_is_active, is_active),
           account_id = COALESCE(p_account_id, account_id)
     WHERE id = p_id
    RETURNING * INTO v_category;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN v_category;
END;
$$;

-- ── 8. delete_expense_category ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.delete_expense_category(p_id uuid)
RETURNS public.expense_categories
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_used bigint;
  v_row  public.expense_categories;
BEGIN
  SELECT count(*) INTO v_used FROM public.expense_lines WHERE category_id = p_id;

  IF v_used > 0 THEN
    UPDATE public.expense_categories SET is_active = false WHERE id = p_id
    RETURNING * INTO v_row;
  ELSE
    DELETE FROM public.expense_categories WHERE id = p_id
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Category not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN v_row;
END;
$$;

-- ── Grants ──────────────────────────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.expense_summary(date, date, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expense_lookups(boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_expenses(text, public.expense_status[], uuid, uuid, uuid, uuid, uuid, uuid, text, date, date, numeric, numeric, uuid[], integer, date, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expense_detail(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expense_category_management() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.expense_category_postable_accounts() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_expense_category(uuid, text, text, integer, text, boolean, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_expense_category(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.expense_summary(date, date, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.expense_lookups(boolean) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.list_expenses(text, public.expense_status[], uuid, uuid, uuid, uuid, uuid, uuid, text, date, date, numeric, numeric, uuid[], integer, date, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.expense_detail(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.expense_category_management() FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.expense_category_postable_accounts() FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.save_expense_category(uuid, text, text, integer, text, boolean, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.delete_expense_category(uuid) FROM anon, PUBLIC;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- ── 9. production_cost_sources (مصادر تكاليف ومصروفات الإنتاج المؤهلة) ──────
CREATE OR REPLACE FUNCTION public.production_cost_sources()
RETURNS TABLE(
  expense_line_id uuid,
  expense_entry_id uuid,
  reference text,
  expense_date date,
  description text,
  category_name text,
  cost_center_id uuid,
  account_code text,
  account_name_ar text,
  net_amount numeric,
  allocated_amount numeric,
  available_amount numeric
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT l.id, e.id, e.reference, e.expense_date,
         coalesce(l.description, e.description, 'مصروف'),
         coalesce(c.name_ar, c.name, 'مصروف'),
         coalesce(l.cost_center_id, e.cost_center_id),
         a.code::text,
         a.name_ar,
         l.net_amount,
         coalesce(sum(pa.amount), 0)::numeric,
         greatest(l.net_amount - coalesce(sum(pa.amount), 0), 0)::numeric
    FROM public.expense_lines l
    JOIN public.expense_entries e ON e.id = l.entry_id
    JOIN public.expense_categories c ON c.id = l.category_id AND c.is_active
    JOIN public.accounts a ON a.id = c.account_id AND a.account_type::text = 'EXPENSE'
      AND a.is_active AND a.is_postable
      AND (a.costing_scope = 'MANUFACTURING' OR a.code IN ('5251', '5252', '5253'))
    LEFT JOIN public.production_order_cost_allocations pa ON pa.expense_line_id = l.id
   WHERE e.status::text IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED')
     AND l.net_amount > 0
   GROUP BY l.id, e.id, e.reference, e.expense_date, l.description, e.description,
            c.name_ar, c.name, l.cost_center_id, e.cost_center_id, a.code, a.name_ar, l.net_amount
  HAVING l.net_amount - coalesce(sum(pa.amount), 0) > 0
   ORDER BY e.expense_date DESC, e.reference, l.line_no;
$$;

GRANT EXECUTE ON FUNCTION public.production_cost_sources() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.production_cost_sources() FROM anon, PUBLIC;
