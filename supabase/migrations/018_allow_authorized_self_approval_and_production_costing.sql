-- ============================================================================
-- 018_allow_authorized_self_approval_and_production_costing.sql
-- ============================================================================
-- Allow expense creators with approval authority/rank to approve their own
-- expenses, retain audit logging, and expose production eligibility to clients.
-- Posting continues to require the existing approval and posting policy.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.decide_expense(p_entry_id uuid, p_approve boolean, p_reason text DEFAULT NULL::text, p_expected_version integer DEFAULT NULL::integer) RETURNS public.expense_entries
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := public.expense_actor();
  v_entry public.expense_entries;
  v_action text := CASE WHEN p_approve THEN 'approve' ELSE 'reject' END;
  v_target public.expense_status;
  v_from public.expense_status;
  v_user_rank integer;
  v_reason text;
BEGIN
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'Choose whether to approve or reject this expense' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_entry FROM public.expense_entries WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense not found' USING ERRCODE = 'P0002'; END IF;
  IF v_entry.status NOT IN ('SUBMITTED', 'DRAFT') THEN
    RAISE EXCEPTION 'This expense is not awaiting approval (current: %)', v_entry.status
      USING ERRCODE = '55000';
  END IF;
  PERFORM public.expense_assert_capability(v_user, 'expense.' || v_action);
  IF p_expected_version IS NOT NULL AND p_expected_version <> v_entry.version THEN
    RAISE EXCEPTION 'This expense was changed by someone else. Reload it and try again.'
      USING ERRCODE = '40001';
  END IF;
  v_user_rank := public.expense_role_rank(v_user);
  IF v_user_rank < v_entry.approval_required_rank THEN
    RAISE EXCEPTION 'This expense requires approval from a higher role based on its amount'
      USING ERRCODE = '42501';
  END IF;
  -- فحص الصلاحية والرتبة أعلاه هو مصدر التفويض؛ لا نمنع صاحب المصروف
  -- من اعتماده ذاتياً إذا كان مخولاً بالاعتماد لهذا المبلغ.

  IF p_approve THEN
    v_reason := nullif(btrim(coalesce(p_reason, '')), '');
    IF v_entry.status = 'DRAFT' AND v_reason IS NULL THEN
      IF v_entry.created_by = v_user THEN
        v_reason := CASE
          WHEN public.has_role(v_user, 'owner') THEN 'Self-approved by owner (direct posting)'
          WHEN public.has_role(v_user, 'manager') THEN 'Self-approved by manager (direct posting)'
          ELSE 'Self-approved by authorized approver (direct posting)'
        END;
      ELSE
        RAISE EXCEPTION 'A written reason is required to approve a draft expense directly'
          USING ERRCODE = '22023';
      END IF;
    END IF;
    IF v_entry.created_by = v_user AND v_reason IS NULL THEN
      v_reason := CASE
        WHEN public.has_role(v_user, 'owner') THEN 'Self-approved by owner'
        WHEN public.has_role(v_user, 'manager') THEN 'Self-approved by manager'
        ELSE 'Self-approved by authorized approver'
      END;
    END IF;
  ELSE
    v_reason := nullif(btrim(coalesce(p_reason, '')), '');
    IF v_reason IS NULL THEN
      RAISE EXCEPTION 'A reason is required when rejecting an expense' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_target := CASE WHEN p_approve THEN 'APPROVED'::public.expense_status
                   ELSE 'REJECTED'::public.expense_status END;
  v_from := v_entry.status;
  UPDATE public.expense_entries
     SET status = v_target,
         version = version + 1,
         allow_draft_post = CASE WHEN p_approve AND v_entry.status = 'DRAFT' THEN true ELSE allow_draft_post END,
         draft_post_reason = CASE WHEN p_approve AND v_entry.status = 'DRAFT' THEN v_reason ELSE draft_post_reason END,
         approved_by = CASE WHEN p_approve THEN v_user END,
         approved_at = CASE WHEN p_approve THEN now() END,
         submitted_by = CASE WHEN p_approve AND v_entry.status = 'DRAFT' THEN v_user ELSE submitted_by END,
         submitted_at = CASE WHEN p_approve AND v_entry.status = 'DRAFT' THEN now() ELSE submitted_at END,
         rejected_by = CASE WHEN NOT p_approve THEN v_user END,
         rejected_at = CASE WHEN NOT p_approve THEN now() END,
         rejection_reason = CASE WHEN NOT p_approve THEN v_reason END,
         cancelled_by = NULL,
         cancelled_at = NULL,
         cancel_reason = NULL
   WHERE id = p_entry_id
  RETURNING * INTO v_entry;

  PERFORM public.expense_log_action(p_entry_id, v_action, v_from, v_target, v_reason, v_user);
  RETURN v_entry;
END;
$$;


CREATE OR REPLACE FUNCTION public.expense_lookups(p_include_archived boolean DEFAULT false) RETURNS jsonb
    LANGUAGE sql STABLE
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
               'production_cost_eligible', COALESCE(c.production_cost_eligible, false),
               'usage_count', (SELECT count(*) FROM public.expense_lines l WHERE l.category_id = c.id),
               'account_id', c.account_id,
               'account_code', c.account_code,
               'account_name_ar', c.account_name_ar
             ) ORDER BY c.sort_order, c.name)
      FROM (
        SELECT DISTINCT ON (LOWER(TRIM(COALESCE(cat.name_ar, cat.name))))
          cat.*,
          acc.code AS account_code,
          acc.name_ar AS account_name_ar
        FROM public.expense_categories cat
        LEFT JOIN public.accounts acc ON acc.id = cat.account_id
        WHERE p_include_archived OR cat.is_active
        ORDER BY LOWER(TRIM(COALESCE(cat.name_ar, cat.name))), (cat.account_id IS NOT NULL) DESC, cat.sort_order, cat.id
      ) c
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
  )
$$;


COMMIT;
