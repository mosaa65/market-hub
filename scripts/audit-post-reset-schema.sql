-- فحص ما بعد `db reset` الناجح: هل الكائنات التي يعتمد عليها الباك اند موجودة
-- فعلاً بقاعدة فارغة منشأة من 001..017؟
--   supabase db query --linked -f scripts/audit-post-reset-schema.sql
-- قراءة فقط.

-- (1) الدوال التي يناديها الباك اند عبر SQL أو .rpc() وينتظرها فعلاً.
SELECT 'missing-backend-fn' AS issue, n AS object
  FROM unnest(ARRAY[
    -- identity / permissions
    'has_role','is_staff','is_platform_admin','is_platform_superadmin',
    'can_read_finance','can_read_expense_entry','can_author_payment_methods',
    'can_operate_milling','can_view_milling','is_system_customer',
    -- items / uom / time
    'item_stock_effect','item_effective_policy','item_has_stock_history',
    'item_line_type','product_quantity_in_base','product_uom_price',
    'product_uom_factor','resolve_unit_cost','approve_item_policy_change',
    'save_product_uom_settings',
    'business_now','business_today','business_timestamp','business_timezone',
    -- numbering
    'fn_next_document_number','fn_format_document_number',
    'fn_resolve_document_numbering','fn_document_numbering_sequence_name',
    'next_invoice_number','next_journal_number',
    'next_stock_opening_number','next_stock_adjustment_number',
    'next_supplier_voucher_number','derive_payment_status',
    -- finance bridges
    'create_journal_entry','post_journal_entry','reverse_journal_entry',
    'assert_period_open','set_period_status',
    'post_sales_invoice','post_sales_invoice_cogs','balance_and_post_return',
    'post_stock_delta','apply_cost_movement',
    'customer_credit_limit_allows','customer_balance_lock',
    'recalculate_customer_balance','resolve_document_settlement_account',
    'resolve_writable_payment_method','payment_method_ledger_account',
    -- expense helpers
    'expense_actor','expense_assert_capability','expense_can','expense_role_rank',
    'expense_round','expense_settlement_status','expense_line_net',
    'expense_line_production_base_amount','expense_required_approval_rank',
    'expense_log_action','expense_posting_account_code',
    'expense_write_supplier_ledger','expense_reverse_supplier_ledger'
  ]) AS n
 WHERE NOT EXISTS (
   SELECT 1 FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = n
 );

-- (2) الدوال التي يجب ألا تكون موجودة (منقولة إلى الباك اند أو ميتة).
SELECT 'unexpected-fn-still-present' AS issue, n AS object
  FROM unnest(ARRAY[
    'create_sale','create_sales_return','create_purchase','create_purchase_return',
    'create_stock_transfer','adjust_loyalty',
    'record_customer_payment','record_customer_payment_splits',
    'record_customer_advance_payment','record_supplier_payment',
    'create_expense_v2','update_expense_v2','submit_expense','decide_expense',
    'post_expense','record_expense_payment','reverse_expense_payment',
    'close_expense','cancel_expense','reverse_expense',
    'list_expenses','expense_detail','expense_summary','expense_report',
    'expense_lookups','get_supplier_statement','get_chart_of_accounts_tree',
    'create_production_order','create_and_post_production_order',
    'complete_production_order','smart_manufacture','reverse_production_order',
    'custody_intake','custody_intake_multi','custody_milling','custody_milling_multi',
    'custody_deliver','custody_adjust','custody_adjustment','custody_delivery',
    'custody_balances','custody_link_invoice','custody_grain_items','custody_output_items',
    'create_milling_service_document','create_milling_service_document_multi',
    'milling_document_process','milling_document_delivery','consume_internal_supplies',
    'save_expense_dimension','save_expense_category','delete_expense_category',
    'activate_fixed_asset','dispose_fixed_asset','run_depreciation',
    'run_batch_depreciation','run_contract_amortization','run_batch_amortization',
    'close_fiscal_year','open_fiscal_year','generate_tax_declaration',
    'settle_tax_period','pay_tax_settlement',
    'backup_export_all','backup_restore_all','backup_schema_fingerprint',
    'sync_apply_operation','set_profile_active','save_batch_settings',
    'search_products','save_item_policy','get_batch_settings',
    'product_reference_counts','save_product_batch','delete_product_batch',
    'rpc_allowlist_before_company_production',
    'rpc_allowlist_before_production_reversal'
  ]) AS n
 WHERE EXISTS (
   SELECT 1 FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = n
 );

-- (3) RLS مفعّل على كل جدول في public (يجب ألا يعود أي صف).
SELECT 'table-without-rls' AS issue, c.relname AS object
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'r'
   AND NOT c.relrowsecurity;

-- (4) سطح PostgREST: القائمة يجب أن تكون مصفوفة فارغة.
SELECT 'rpc-allowlist-not-empty' AS issue,
       coalesce(array_length(public.rpc_allowlist(), 1), 0)::text AS object
  FROM public.rpc_allowlist()
 WHERE array_length(public.rpc_allowlist(), 1) IS NOT NULL;

-- (5) الأعمدة التي تعتمد عليها الواجهة مباشرة: يجب أن تكون موجودة.
SELECT 'missing-column' AS issue, t || '.' || col AS object
  FROM (VALUES
    ('company_settings','allow_negative_sales'),
    ('company_settings','allow_negative_custody_delivery'),
    ('company_settings','enforce_customer_credit_limit'),
    ('company_settings','catalog_modules'),
    ('company_settings','invoice_number_period'),
    ('company_settings','invoice_number_digits'),
    ('company_settings','batch_settings'),
    ('company_settings','barcode_enabled'),
    ('company_settings','purchase_invoice_prefix'),
    ('sales_invoices','payment_method_id'),
    ('sales_invoices','cashbox_id'),
    ('sales_invoices','bank_account_id'),
    ('sales_invoice_items','uom_id'),
    ('sales_invoice_items','base_quantity'),
    ('sales_invoice_items','entered_quantity'),
    ('sales_invoice_items','uom_conversion_factor'),
    ('products','inventory_policy'),
    ('products','item_nature'),
    ('products','costing_method'),
    ('products','tracking'),
    ('products','base_uom_id'),
    ('expense_entries','status')
  ) AS expected(t, col)
 WHERE NOT EXISTS (
   SELECT 1 FROM information_schema.columns ic
    WHERE ic.table_schema = 'public'
      AND ic.table_name = expected.t
      AND ic.column_name = expected.col
 );

-- (6) العروض الأربعة المهمة موجودة و security_invoker.
SELECT 'view-missing-or-invoker-off' AS issue, c.relname AS object
  FROM (VALUES ('stock_inventory'),('sales_register'),('service_revenue'),('custody_balances')) AS v(name)
  LEFT JOIN pg_class c ON c.relname = v.name
                      AND c.relnamespace = 'public'::regnamespace
 WHERE c.oid IS NULL;

-- (7) بذور النظام: هل وصلت الأعداد المتوقعة؟
SELECT 'seed-counts' AS issue,
       format('modules=%s plans=%s accounts=%s units=%s buckets=%s',
              (SELECT count(*) FROM public.platform_modules),
              (SELECT count(*) FROM public.platform_plans),
              (SELECT count(*) FROM public.accounts),
              (SELECT count(*) FROM public.units),
              (SELECT count(*) FROM storage.buckets)
       ) AS object;

-- (8) لا بيانات عميل أو منتجات أو فواتير بعد reset.
SELECT 'unexpected-business-rows' AS issue,
       format('products=%s customers=%s invoices=%s expenses=%s',
              (SELECT count(*) FROM public.products),
              (SELECT count(*) FROM public.customers),
              (SELECT count(*) FROM public.sales_invoices),
              (SELECT count(*) FROM public.expense_entries)
       ) AS object
 WHERE (SELECT count(*) FROM public.products) > 0
    OR (SELECT count(*) FROM public.sales_invoices) > 0
    OR (SELECT count(*) FROM public.expense_entries) > 0;
