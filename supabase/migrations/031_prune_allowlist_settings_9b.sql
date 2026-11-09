-- المرحلة 13.2 (جزء 2-ب): تقليم القائمة — إعدادات المصاريف وطرق الدفع و9b
--
-- ما يفعله هذا الترحيل:
--  1. rpc_allowlist() تعود بقائمة النطاق الحي فقط: الطحن والعهدة (012 — الدفعة
--     التالية، الأضخم)، والمساعدات التي تُستدعى فعلياً من الباك اند/المشغلات.
--     تخرج كل أسماء:
--       • إعدادات المصاريف (save_expense_category، delete_expense_category،
--         set_expense_category_account، set_expense_ledger_account،
--         set_production_expense_category_eligibility، save/delete_expense_approval_rule،
--         expense_category_management، expense_category_postable_accounts،
--         expense_ledger_account_management، expense_approval_rule_management)
--       • طرق الدفع (create_tenant_payment_method، update_payment_method_identity،
--         remove_tenant_payment_method، payment_method_account_linkage،
--         set_payment_method_default_account)
--       • 9b (activate_fixed_asset، dispose_fixed_asset، run_depreciation،
--         run_batch_depreciation، run_contract_amortization، run_batch_amortization،
--         activate_prepaid_contract، close_fiscal_year، open_fiscal_year،
--         generate_tax_declaration، settle_tax_period، pay_tax_settlement،
--         sales_line_cost)
--       • surveillance-only (approve_item_policy_change، save_product_uom_settings،
--         search_products، item_line_type، item_stock_effect، item_effective_policy،
--         item_has_stock_history، resolve_unit_cost — الصفر نداء واجهة حي بعد التدقيق).
--  2. سحب EXECUTE من authenticated (وPUBLIC/anon وقائياً) لكل ما خرج من القائمة.
--  3. إسقاط الدوال الخارجة **التي لا مستدعي SQL داخلياً لها** فقط:
--        - دوال القائمة الخارجة أعلاه بلا مستدعي (تحقق pg_get_functiondef).
--        - preserve-service-role bridges: sales_line_cost، payment_method_ledger_account،
--          resolve_writable_payment_method، ... تبقى إن استدعاها الباك اند.
--      **لا يُسقط**: المساعدات التي تقرأ منها دوال باقية (الطحن/الإقفال).
--  4. service_role EXECUTE صريح على كل دوال public الباقية (idempotent).
--  5. تصحيح جراحي لسحب 030: الدوال المحمية بـ REVOKE سابق كانت تحمل منحاً
--     صريحة فلم يمسسها السحب (REVOKE لا يُلغي منحاً صريحاً لنفس الدور)؛
--     هنا تُسحب من anon من كل public بلا استثناء، ومن authenticated لما خرج
--     من القائمة فقط — عبر pg_proc لا عبر أسمائها.
--
-- الحدود (DECISIONS-LOG): ما زالت النداءات الحية على الطحن/العهدة (13 نداء)،
-- تُنقل في دفعة تالية قبل السحب الكامل من authenticated وإسقاط post_stock_delta.

CREATE OR REPLACE FUNCTION public.rpc_allowlist() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT ARRAY[
    -- ── الطحن والعهدة (012 — الدفعة التالية) ──
    'custody_intake', 'custody_intake_multi',
    'custody_milling', 'custody_milling_multi',
    'custody_deliver', 'custody_adjust', 'custody_adjustment',
    'custody_delivery', 'custody_balances', 'custody_link_invoice',
    'custody_grain_items', 'custody_output_items',
    'create_milling_service_document', 'create_milling_service_document_multi',
    'create_milling_service_document_multi_priced',
    'milling_document_process', 'milling_document_delivery',
    'consume_internal_supplies',
    'milling_custody_intake', 'milling_custody_issue_milling',
    'milling_custody_deliver', 'milling_custody_adjust',
    -- ── الترقيم (مستخدمة داخل دوال القاعدة/الباك اند) ──
    'fn_format_document_number', 'fn_resolve_document_numbering',
    'fn_document_numbering_sequence_name',
    -- ── النظام والمساعدات ──
    'has_role', 'is_staff', 'is_platform_admin', 'is_platform_superadmin',
    'can_read_finance', 'can_read_expense_entry', 'can_author_payment_methods',
    'can_operate_milling', 'can_view_milling', 'expense_role_rank',
    'expense_can', 'platform_admin_audit_self', 'sync_apply_operation',
    'is_system_customer', 'is_system_supplier',
    'customer_balance_reconciliation_report'
  ];
$$;

DO $$
DECLARE
  v_fn record;
  v_allowed text[];
  v_name text;
  v_revoked int := 0;
  v_dropped int := 0;
  v_drop_names text[] := ARRAY[
    -- إعدادات المصاريف (بلا مستدع SQL داخلي)
    'expense_category_management', 'expense_category_postable_accounts',
    'expense_ledger_account_management', 'expense_approval_rule_management',
    'save_expense_category', 'delete_expense_category',
    'set_expense_category_account', 'set_expense_ledger_account',
    'set_production_expense_category_eligibility',
    'save_expense_approval_rule', 'delete_expense_approval_rule',
    -- طرق الدفع (إعدادات المنشأة)
    'create_tenant_payment_method', 'update_payment_method_identity',
    'remove_tenant_payment_method', 'payment_method_account_linkage',
    'set_payment_method_default_account',
    -- 9b
    'activate_fixed_asset', 'dispose_fixed_asset',
    'run_depreciation', 'run_batch_depreciation',
    'run_contract_amortization', 'run_batch_amortization',
    'activate_prepaid_contract',
    'close_fiscal_year', 'open_fiscal_year',
    'generate_tax_declaration', 'settle_tax_period', 'pay_tax_settlement',
    -- ⚠️ sales_line_cost لا تُسقط: عرضا sales_register وservice_revenue يعتمدان عليها.
    --    لا يُسحب منها EXECUTE أيضاً — View يُنفّذ باسم المستدعي فيحتاجها.
    -- ⚠️ item_line_type لا تُسقط ولا يُسحب منها: تقرأها sales_register في نفس SELECT.
    -- قراءات/سياسات الأصناف بلا نداء واجهة حي (تخدمها الباك اند مباشرة)
    'approve_item_policy_change', 'save_product_uom_settings',
    'search_products', 'item_stock_effect',
    'item_has_stock_history', 'resolve_unit_cost'
    -- ⚠️ item_effective_policy لا تُسقط: سياسات RLS في القاعدة تستدعيها.
  ];
BEGIN
  SELECT public.rpc_allowlist() INTO v_allowed;

  -- (2) السحب من authenticated لكل ما خرج من القائمة (بلا استثناء).
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND NOT (p.proname = ANY (v_allowed))
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || v_fn.sig || ' FROM PUBLIC, anon, authenticated';
    v_revoked := v_revoked + 1;
  END LOOP;

  -- (5) anon: لا سطح عمومي على أي دالة public، مدرجة أم لا.
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND has_function_privilege('anon', p.oid, 'EXECUTE')
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || v_fn.sig || ' FROM anon';
    v_revoked := v_revoked + 1;
  END LOOP;

  -- (3) إسقاط الدوال الخارجة التي لا مستدعي SQL داخلياً لها.
  FOREACH v_name IN ARRAY v_drop_names
  LOOP
    FOR v_fn IN
      SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = v_name AND p.prokind = 'f'
    LOOP
      EXECUTE 'DROP FUNCTION ' || v_fn.sig;
      v_dropped := v_dropped + 1;
    END LOOP;
  END LOOP;

  -- (4) service_role: EXECUTE صريح على كل دوال public الباقية.
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind = 'f'
  LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_fn.sig || ' TO service_role';
  END LOOP;

  RAISE NOTICE 'Phase 13.2b: % revokes, % functions dropped.', v_revoked, v_dropped;
END $$;
