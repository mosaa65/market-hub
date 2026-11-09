-- المرحلة 13.2 (جزء 2-ج) — إغلاق سطح anon على الدوال المستعادة
--
-- اكتشاف حي: دوال PostgreSQL المبنية بـ CREATE (OR REPLACE) FUNCTION تحصل على
-- EXECUTE لـ PUBLIC **تلقائياً** (سمة DEFAULT PRIVILEGES)، فكان استرجاع 030
-- مساعدات الباك اند قد أعاد فتح 5 دوال لـ anon رغم أن 032 أغلق السطح.
--
-- هذا الترحيل يوحّد المعيار على مستوى المخطط نفسه، لا على قائمة أسماء:
--  1. يفك DEFAULT PRIVILEGES عن PUBLIC لـ FUNCTION في public — فأي دالة تُنشأ
--     لاحقاً تبدأ بلا سطح عام.
--  2. يسحب EXECUTE من PUBLIC وanon على **كل** دوال public (عدا دوال سياسات
--     RLS التي يقرؤها المستخدم بصلاحيته).
--  3. يعيد منح authenticated/service_role للقائمة المغلقة التي يحتاجها الباك اند.
--
-- Rollback: ALTER DEFAULT PRIVILEGES … GRANT EXECUTE ON FUNCTIONS TO PUBLIC؛
-- ثم إعادة 033/035 لتستعيد المنح.

BEGIN;

-- (1) دوال تُستدعى نصياً في سياسات RLS — تُستثنى.
DROP TABLE IF EXISTS _rls_fn_keep;
CREATE TEMP TABLE _rls_fn_keep(name text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _rls_fn_keep(name)
SELECT DISTINCT m[1]
  FROM pg_policies p,
       LATERAL regexp_matches(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                              '([a-z_][a-z0-9_]*)\s*\(', 'g') AS m
 WHERE p.schemaname = 'public'
ON CONFLICT DO NOTHING;

-- (2) لا منح افتراضي لـ PUBLIC على دوال جديدة في public.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- (3) سحب شامل من PUBLIC وanon.
DO $$
DECLARE
  v_fn record;
  v_n int := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig, p.proname AS name
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
       AND NOT EXISTS (SELECT 1 FROM _rls_fn_keep k WHERE k.name = p.proname)
  LOOP
    EXECUTE 'REVOKE EXECUTE ON FUNCTION ' || v_fn.sig || ' FROM PUBLIC, anon';
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'Phase 13.2c-close: % functions sealed from PUBLIC/anon.', v_n;
END $$;

-- (4) الباك اند يحتاج هذه فقط (نفس قائمة 033 + 035 + item_stock_effect).
DO $$
DECLARE
  v_names text[] := ARRAY[
    'has_role','is_staff','is_platform_admin','is_platform_superadmin',
    'can_read_finance','can_read_expense_entry','can_author_payment_methods',
    'can_operate_milling','can_view_milling','expense_role_rank','expense_can',
    'item_line_type','item_stock_effect','item_effective_policy',
    'item_has_stock_history','resolve_unit_cost','product_quantity_in_base',
    'product_uom_price','product_uom_factor','approve_item_policy_change',
    'save_product_uom_settings',
    'assert_period_open','next_journal_number','create_journal_entry',
    'reverse_journal_entry','set_period_status','fn_next_document_number',
    'fn_format_document_number','fn_resolve_document_numbering',
    'fn_document_numbering_sequence_name',
    'post_stock_delta','apply_cost_movement','next_stock_opening_number',
    'next_stock_adjustment_number',
    'next_invoice_number','derive_payment_status','customer_credit_limit_allows',
    'resolve_document_settlement_account','post_sales_invoice',
    'post_sales_invoice_cogs','balance_and_post_return','customer_balance_lock',
    'recalculate_customer_balance',
    'resolve_writable_payment_method','payment_method_ledger_account',
    'business_now','business_today','business_timestamp',
    'expense_round','expense_settlement_status','expense_line_net',
    'expense_line_production_base_amount','expense_required_approval_rank',
    'expense_log_action','expense_posting_account_code',
    'expense_write_supplier_ledger','expense_reverse_supplier_ledger',
    'expense_actor','expense_assert_capability'
  ];
  v_fn record;
  v_n int := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
       AND p.proname = ANY (v_names)
  LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_fn.sig || ' TO authenticated, service_role';
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'Phase 13.2c-close: % backend grants.', v_n;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
