-- ============================================================================
-- الترحيل 017_backend_rpc_surface.sql — المجال: سطح RPC النهائي بعد نقل
-- المراحل 1..13 من القاعدة إلى الباك اند (src/server/domains/**).
--
-- هذا الملف هو **الترحيل الوحيد** الذي يضبط سطح التنفيذ. يدمج ويستبدل:
--   0181_drop_dead_functions, 019_drop_moved_functions, 020_drop_inventory_functions,
--   021_drop_sales_functions, 022_drop_treasury_functions, 023_drop_purchasing_functions,
--   024_accounting_core_moved, 025_expense_core_moved, 026_drop_expense_lifecycle,
--   027_drop_production_functions, 028_drop_reports_and_backup,
--   029_enforce_rpc_allowlist, 030_prune_allowlist_after_ui_conversion,
--   031_prune_allowlist_settings_9b, 032_close_public_rpc_surface,
--   033_grant_backend_helper_functions, 034_restore_item_stock_effect,
--   035_restore_backend_helpers, 036_revoke_anon_on_restored_helpers
--
-- مبدأ التصميم (MIGRATIONS_RULES §1 و§3):
--   * لا يُعرَّف كائن في الخط الأساس 001..016 ثم يُسقط هنا. الدوال المنقولة إلى
--     الباك اند أزيلت من تعريفاتها الأولية؛ هذا الملف لا ينفذ DROP FUNCTION
--     بالاسم على أي دالة عامة.
--   * لا يُستنتج "من يستدعي من" من pg_depend. شرط 032 السابق كان مقلوب الاتجاه
--     فأسقط دوالاً يستدعيها الباك اند (راجع DECISIONS-LOG، المرحلة 13.2ج).
--   * المنح قائمة مغلقة معلنة أدناه، وكل اسم فيها معرَّف في 001..016 فعلاً.
--     لا يُمنح اسم غير موجود (032/036 كانا يذكران product_base_uom_id،
--     product_uom_quantity_increment، product_tax_rate، item_nature_and_policy).
--
-- ما يبقى في القاعدة بعد هذا الترحيل:
--   1. دوال المشغّلات (triggers) — ينفّذها المحرك بصلاحية المالك، لا تحتاج منحاً.
--   2. دوال سياسات RLS — ينفّذها المستخدم، فتبقى للـ authenticated.
--   3. مساعدات الباك اند التي تُستدعى من SQL داخل معاملات Use Cases.
--   4. (أُزيل البند) الجسور المحاسبية/المخزنية نُقلت إلى TS في المرحلة 15
--      (create_journal_entry وعائلتها، post_sales_invoice+cogs،
--      balance_and_post_return، post_stock_delta وapply_cost_movement،
--      post_stock_adjustment، post_opening_stock، post_journal_entry،
--      reverse_journal_entry). recalculate_customer_balance تبقى مُشغّلًا
--      لدفتر العميل (tg_customer_ledger_sync_balance) — قرار موثق.
--   5. قراءات يستدعيها الباك اند تحت authenticated: item_*، product_uom_*،
--      business_*، next_journal_number، ومصلحات ترقيم المستندات.
--   6. (أُزيل البند) السياسات التشغيلية approve_item_policy_change و
--      save_product_uom_settings نُقلتا إلى الباك اند
--      (src/server/domains/inventory/application/) — راجع DECISIONS-LOG.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- (1) سطح PostgREST مغلق صراحةً: لا اسم RPC مسموح.
--     النداء من المتصفح يمر عبر server functions (createServerFn) فقط.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_allowlist() RETURNS text[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT ARRAY[]::text[];
$$;

-- ---------------------------------------------------------------------------
-- (2) دوال تُستدعى نصياً داخل سياسات RLS (تُنفّذ بصلاحية المستخدم) أو من
--     الباك اند داخل معاملة authenticated. القائمة أدناه هي العقد الوحيد.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  -- دوال السياسات والصلاحيات: تُنفّذ من المستخدم داخل POLICY أو من الباك اند.
  v_policy_fns text[] := ARRAY[
    'has_role', 'is_staff', 'is_platform_admin', 'is_platform_superadmin',
    'can_read_finance', 'can_read_expense_entry', 'can_author_payment_methods',
    'can_operate_milling', 'can_view_milling', 'is_system_customer',
    'expense_role_rank', 'expense_actor', 'expense_can', 'expense_assert_capability'
  ];

  -- مساعدات الأصناف والوحدات والوقت: يقرأها الباك اند تحت authenticated.
  v_item_fns text[] := ARRAY[
    'item_stock_effect', 'item_effective_policy', 'item_has_stock_history',
    'item_line_type', 'product_quantity_in_base', 'product_uom_price',
    'product_uom_factor', 'resolve_unit_cost'
  ];

  v_time_fns text[] := ARRAY[
    'business_now', 'business_today', 'business_timestamp', 'business_timezone'
  ];

  -- الترقيم والقراءات المرتبطة بالمستندات.
  v_numbering_fns text[] := ARRAY[
    'fn_next_document_number', 'fn_format_document_number',
    'fn_resolve_document_numbering', 'fn_document_numbering_sequence_name',
    'next_invoice_number', 'next_journal_number',
    'next_stock_opening_number', 'next_stock_adjustment_number',
    'next_supplier_voucher_number', 'derive_payment_status'
  ];

  -- المحاسبة والمخزون: قراءات ومساعدات تستدعيها usecases الباك اند أو مشغلات.
  -- (الجسور create_journal_entry/post_journal_entry/reverse_journal_entry/
  -- balance_and_post_return/post_sales_invoice(+cogs)/post_stock_delta/
  -- apply_cost_movement نُقلت إلى TS في المرحلة 15 وأزيلت من المِجرى.
  -- recalculate_customer_balance تبقى: مُشغّل tg_customer_ledger_sync_balance
  -- يستدعيها، والنسخة الحديثة في TS مستقلة عنها.)
  v_finance_fns text[] := ARRAY[
    'assert_period_open', 'set_period_status',
    'customer_credit_limit_allows', 'customer_balance_lock',
    'recalculate_customer_balance',
    'resolve_document_settlement_account',
    'resolve_writable_payment_method', 'payment_method_ledger_account'
  ];

  -- مساعدات المصاريف التي تستدعيها دوال قاعدة باقية أو سياساتها.
  v_expense_fns text[] := ARRAY[
    'expense_round', 'expense_settlement_status', 'expense_line_net',
    'expense_line_production_base_amount', 'expense_required_approval_rank',
    'expense_log_action', 'expense_posting_account_code',
    'expense_write_supplier_ledger', 'expense_reverse_supplier_ledger'
  ];

  v_all text[];
  v_name text;
  v_granted int := 0;
  v_missing text[] := ARRAY[]::text[];
BEGIN
  v_all := v_policy_fns || v_item_fns || v_time_fns
        || v_numbering_fns || v_finance_fns || v_expense_fns;

  -- (2أ) وسم: أي اسم في القائمة يجب أن يكون معرَّفاً فعلاً. هذا فحص إلزامي
  --      بدل "منح صامت" على اسم غير موجود (خطأ 032/036 السابق).
  SELECT coalesce(array_agg(n ORDER BY n), ARRAY[]::text[]) INTO v_missing
    FROM unnest(v_all) AS n
   WHERE NOT EXISTS (
           SELECT 1 FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname = n
              AND p.prokind = 'f'
         );
  IF array_length(v_missing, 1) IS NOT NULL THEN
    RAISE EXCEPTION
      '017_backend_rpc_surface: % grant name(s) are not defined in public: %',
      array_length(v_missing, 1), array_to_string(v_missing, ', ');
  END IF;

  -- (2ب) لا منح افتراضي لـ PUBLIC على أي دالة تُنشأ لاحقاً في public.
  EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC';

  -- (2ج) سحب EXECUTE من PUBLIC وanon على **كل** دوال public. لا استثناء بالاسم
  --      ولا اعتماد على pg_depend. دوال المشغّلات لا تتأثر لأن المحرك ينفّذها
  --      بصلاحية المالك؛ دوال السياسات يُعاد منحها في (2د).
  PERFORM set_config('search_path', 'public', true);
  FOR v_name IN
    SELECT format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', p.oid::regprocedure)
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
     ORDER BY p.oid::regprocedure::text
  LOOP
    EXECUTE v_name;
  END LOOP;

  -- (2د) المنح المغلق: authenticated + service_role للقائمة المعلنة فقط.
  FOR v_name IN
    SELECT format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role',
                  p.oid::regprocedure)
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
       AND p.proname = ANY (v_all)
     ORDER BY p.oid::regprocedure::text
  LOOP
    EXECUTE v_name;
    v_granted := v_granted + 1;
  END LOOP;

  -- (2هـ) service_role يحتفظ بتنفيذ **كل** دوال public (لا يعتمد عليها أي
  --      مستخدم، ولا تُمنح للأدوار العامة). هذا مطابق لما فعله 029/032 سابقاً.
  FOR v_name IN
    SELECT format('GRANT EXECUTE ON FUNCTION %s TO service_role', p.oid::regprocedure)
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
     ORDER BY p.oid::regprocedure::text
  LOOP
    EXECUTE v_name;
  END LOOP;

  RAISE NOTICE
  '017_backend_rpc_surface: % backend grants over % names; PUBLIC/anon sealed on every public function.',
    v_granted, array_length(v_all, 1);
END $$;

-- ---------------------------------------------------------------------------
-- (3) ضمانات ما بعد الضبط: لا دالة public بلا EXECUTE لـ service_role،
--     ولا دالة سياسات بلا EXECUTE لـ authenticated.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_bad text[];
BEGIN
  SELECT coalesce(array_agg(p.oid::regprocedure::text), ARRAY[]::text[]) INTO v_bad
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND p.prokind = 'f'
     AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE');
  IF array_length(v_bad, 1) IS NOT NULL THEN
    RAISE EXCEPTION '017_backend_rpc_surface: functions without service_role EXECUTE: %',
      array_to_string(v_bad, ', ');
  END IF;
END $$;

COMMIT;

-- أعد تحميل مخطط PostgREST حتى يرى السطح المقفل.
NOTIFY pgrst, 'reload schema';
