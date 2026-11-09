-- المرحلة 13.2 (جزء 2-ج) — إصلاح 032: الباك اند يحتاج منحاً صريحاً لمساعدات القاعدة
--
-- 032 سحب EXECUTE من authenticated على كل دوال public (عدا دوال سياسات RLS).
-- لكن Use Cases تعمل داخل معاملة `SET LOCAL ROLE authenticated` مع claims
-- المستخدم — فحجب **كل** دالة كسر الباك اند نفسه (headline: "function
-- public.item_stock_effect(uuid, unknown) does not exist" في اختبار 13.2ج).
--
-- القاعدة في PostgreSQL: سحب EXECUTE من PUBLIC لا يعني أن المستدعي لا يستطيع
-- التنفيذ إن مُنح باسمه صراحة. لذلك:
--   • سطح PostgREST (طلب المستخدم المباشر) لا يزال مقفلاً: `rpc_allowlist`
--     فارغة، ومسار المتصفح يمر عبر `requireSupabaseAuth` والتحقق الداخلي.
--   • الباك اند يصل لهذه الدوال فقط من داخل معاملات موثّقة في المجالات.
--
-- ما يُمنح صراحة (قائمة مغلقة، لا استثناءات عامة):
--   الصلاحيات: has_role, is_staff, is_platform_admin, is_platform_superadmin,
--              can_read_finance, can_read_expense_entry, can_author_payment_methods,
--              can_operate_milling, can_view_milling, expense_role_rank, expense_can
--   الأصناف:   item_line_type, item_stock_effect, item_effective_policy,
--              item_has_stock_history, resolve_unit_cost, product_quantity_in_base,
--              product_uom_price, product_uom_factor, product_uom_quantity_increment,
--              product_tax_rate, item_nature_and_policy,
--              approve_item_policy_change, save_product_uom_settings
--   المحاسبة: assert_period_open, next_journal_number, create_journal_entry,
--              reverse_journal_entry, set_period_status, fn_next_document_number,
--              fn_format_document_number, fn_resolve_document_numbering,
--              fn_document_numbering_sequence_name
--   المخزون:   post_stock_delta, apply_cost_movement, item_effective_policy,
--              next_stock_opening_number, next_stock_adjustment_number
--   المبيعات: next_invoice_number, derive_payment_status,
--              customer_credit_limit_allows, resolve_document_settlement_account,
--              post_sales_invoice, post_sales_invoice_cogs, balance_and_post_return,
--              customer_balance_lock, recalculate_customer_balance
--   الخزينة:  resolve_writable_payment_method, payment_method_ledger_account
--   الوقت:     business_now, business_today, business_timestamp
--   المصاريف: expense_round, expense_settlement_status, expense_line_net,
--              expense_line_production_base_amount, expense_required_approval_rank,
--              expense_log_action, expense_posting_account_code,
--              expense_write_supplier_ledger, expense_reverse_supplier_ledger,
--              expense_actor, expense_assert_capability
--
-- ما يبقى **غير ممنوح**: دوال الطحن/العهدة (مسقطة)، ودوال التقارير التسعة
-- المحوّلة إلى الباك اند، وأي دالة أخرى لا تظهر في هذه القائمة — فالسطح
-- يبقى مقلّماً بالتصميم.

DO $$
DECLARE
  v_names text[] := ARRAY[
    -- صلاحيات
    'has_role', 'is_staff', 'is_platform_admin', 'is_platform_superadmin',
    'can_read_finance', 'can_read_expense_entry', 'can_author_payment_methods',
    'can_operate_milling', 'can_view_milling', 'expense_role_rank', 'expense_can',
    -- أصناف
    'item_line_type', 'item_stock_effect', 'item_effective_policy',
    'item_has_stock_history', 'resolve_unit_cost', 'product_quantity_in_base',
    'product_uom_price', 'product_uom_factor', 'product_uom_quantity_increment',
    'product_tax_rate', 'item_nature_and_policy', 'product_base_uom_id',
    'approve_item_policy_change', 'save_product_uom_settings',
    -- محاسبة
    'assert_period_open', 'next_journal_number', 'create_journal_entry',
    'reverse_journal_entry', 'set_period_status',
    'fn_next_document_number', 'fn_format_document_number',
    'fn_resolve_document_numbering', 'fn_document_numbering_sequence_name',
    -- مخزون
    'post_stock_delta', 'apply_cost_movement',
    'next_stock_opening_number', 'next_stock_adjustment_number',
    -- مبيعات
    'next_invoice_number', 'derive_payment_status', 'customer_credit_limit_allows',
    'resolve_document_settlement_account', 'post_sales_invoice',
    'post_sales_invoice_cogs', 'balance_and_post_return', 'customer_balance_lock',
    'recalculate_customer_balance',
    -- خزينة
    'resolve_writable_payment_method', 'payment_method_ledger_account',
    -- وقت
    'business_now', 'business_today', 'business_timestamp',
    -- مصاريف
    'expense_round', 'expense_settlement_status', 'expense_line_net',
    'expense_line_production_base_amount', 'expense_required_approval_rank',
    'expense_log_action', 'expense_posting_account_code',
    'expense_write_supplier_ledger', 'expense_reverse_supplier_ledger',
    'expense_actor', 'expense_assert_capability'
  ];
  v_fn record;
  v_granted int := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
       AND p.proname = ANY (v_names)
  LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_fn.sig || ' TO authenticated';
    v_granted := v_granted + 1;
  END LOOP;

  RAISE NOTICE 'Phase 13.2c-fix: % helper grants restored to authenticated.', v_granted;
END $$;

NOTIFY pgrst, 'reload schema';
