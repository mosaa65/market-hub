-- ============================================================================
-- supabase/tests/reports_data_layer_acceptance.sql
--
-- اختبار قبول لطبقة بيانات التقارير (خطة التقارير، المهندس 2: S7):
--   supabase/migrations/20261231000042_reports_flat_data_sources.sql
--   supabase/migrations/20261231000043_reports_saved_reports.sql
--   supabase/migrations/20261231000044_reports_fetch_indexes.sql
--
-- يتحقق من:
--   1. كل عرض جديد security_invoker، ولا يقرؤه anon، ويقرؤه authenticated.
--   2. لا تجميع ولا حساب في العروض الجديدة (القسم 6.0 من الخطة).
--   3. الأعمدة المضافة إلى sales_register وpurchase_register موجودة في النهاية.
--   4. العروض المسطحة تعيد صفاً واحداً لكل صف مصدر (بيانات مؤقتة).
--   5. RLS على saved_reports: الخاص لمالكه، والمشترك للموظفين فقط، والكتابة للمالك.
--   6. الفهارس موجودة.
--
-- كل البيانات داخل معاملة تُلغى في النهاية. لا يبقى أي صف.
-- الاستخدام:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/reports_data_layer_acceptance.sql
-- ============================================================================

BEGIN;

-- ── 1، 2، 3، 6: البنية ──────────────────────────────────────────────────────
DO $$
DECLARE
  v_view text;
  v_def text;
  v_cols text[];
  v_idx text;
  v_new_views text[] := ARRAY[
    'sales_invoice_register', 'purchase_invoice_register',
    'sales_return_register', 'purchase_return_register',
    'customer_receipt_register', 'supplier_payment_register',
    'customer_ledger_report_rows', 'supplier_ledger_report_rows',
    'stock_movement_report_rows'
  ];
BEGIN
  FOREACH v_view IN ARRAY v_new_views || ARRAY['sales_register', 'purchase_register'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = v_view AND c.relkind = 'v'
        AND 'security_invoker=true' = ANY (coalesce(c.reloptions, '{}'))
    ) THEN
      RAISE EXCEPTION 'FAIL: % missing or not security_invoker', v_view;
    END IF;
    IF has_table_privilege('anon', 'public.' || v_view, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL: anon can read %', v_view;
    END IF;
    IF NOT has_table_privilege('authenticated', 'public.' || v_view, 'SELECT') THEN
      RAISE EXCEPTION 'FAIL: authenticated cannot read %', v_view;
    END IF;
  END LOOP;

  FOREACH v_view IN ARRAY v_new_views LOOP
    v_def := lower(pg_get_viewdef(('public.' || v_view)::regclass, true));
    IF v_def ~ '(group by|\msum\(|\mcount\(|\mavg\(|\mmin\(|\mmax\(|string_agg\(|\mover \(|\mlateral\M|\mcase\M|\mhaving\M)' THEN
      RAISE EXCEPTION 'FAIL: % computes in SQL (aggregate/window/lateral/case)', v_view;
    END IF;
  END LOOP;

  SELECT array_agg(attname::text ORDER BY attnum DESC) INTO v_cols
  FROM (SELECT attname, attnum FROM pg_attribute
        WHERE attrelid = 'public.sales_register'::regclass AND attnum > 0
        ORDER BY attnum DESC LIMIT 4) t;
  IF v_cols <> ARRAY['customer_name', 'payment_status', 'created_by', 'warehouse_id'] THEN
    RAISE EXCEPTION 'FAIL: sales_register tail columns %', v_cols;
  END IF;

  SELECT array_agg(attname::text ORDER BY attnum DESC) INTO v_cols
  FROM (SELECT attname, attnum FROM pg_attribute
        WHERE attrelid = 'public.purchase_register'::regclass AND attnum > 0
        ORDER BY attnum DESC LIMIT 5) t;
  IF v_cols <> ARRAY['supplier_name', 'payment_status', 'created_by', 'warehouse_id', 'payment_method'] THEN
    RAISE EXCEPTION 'FAIL: purchase_register tail columns %', v_cols;
  END IF;

  FOREACH v_idx IN ARRAY ARRAY[
    'ix_sales_invoices_created_at', 'ix_sales_invoices_customer_created_at',
    'ix_sales_invoices_status_created_at', 'ix_sales_invoices_warehouse_created_at',
    'ix_sales_invoice_items_invoice', 'ix_purchase_invoices_created_at',
    'ix_purchase_invoices_supplier_created_at', 'ix_purchase_invoices_status_created_at',
    'ix_purchase_invoice_items_invoice', 'ix_sales_returns_created_at',
    'ix_sales_returns_invoice', 'ix_sales_returns_customer_created_at',
    'ix_sales_return_items_return', 'ix_purchase_returns_created_at',
    'ix_purchase_returns_invoice', 'ix_purchase_returns_supplier_created_at',
    'ix_purchase_return_items_return', 'ix_stock_movements_product_created_at',
    'ix_stock_movements_created_at', 'ix_customer_payments_payment_date',
    'ix_supplier_payments_payment_date', 'ix_customer_ledger_occurred_at',
    'ix_supplier_ledger_occurred_at', 'saved_reports_one_default'
  ] LOOP
    IF to_regclass('public.' || v_idx) IS NULL THEN
      RAISE EXCEPTION 'FAIL: index % missing', v_idx;
    END IF;
  END LOOP;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.saved_reports'::regclass) THEN
    RAISE EXCEPTION 'FAIL: saved_reports RLS disabled';
  END IF;
  IF has_table_privilege('anon', 'public.saved_reports', 'SELECT') THEN
    RAISE EXCEPTION 'FAIL: anon can read saved_reports';
  END IF;
END $$;

-- ── 4: صف واحد لكل صف مصدر ─────────────────────────────────────────────────
DO $$
DECLARE
  v_wh uuid; v_cu uuid; v_su uuid; v_pr uuid; v_si uuid; v_pi uuid;
  v_n integer;
  v_name text;
BEGIN
  INSERT INTO public.warehouses (name) VALUES ('RPT-TEST-WH') RETURNING id INTO v_wh;
  INSERT INTO public.customers (name) VALUES ('RPT-TEST-CUSTOMER') RETURNING id INTO v_cu;
  INSERT INTO public.suppliers (name) VALUES ('RPT-TEST-SUPPLIER') RETURNING id INTO v_su;
  INSERT INTO public.products (sku, name, name_ar) VALUES ('RPT-TEST-SKU', 'Rpt item', 'صنف اختبار')
    RETURNING id INTO v_pr;

  INSERT INTO public.sales_invoices (invoice_number, customer_id, warehouse_id, status, subtotal, total)
    VALUES ('RPT-TEST-S1', v_cu, v_wh, 'draft', 15, 15) RETURNING id INTO v_si;
  INSERT INTO public.sales_invoice_items (invoice_id, product_id, quantity, unit_price, total)
    VALUES (v_si, v_pr, 2, 5, 10), (v_si, v_pr, 1, 5, 5);

  -- بلا payment_method: كتالوج طرق الدفع قد يكون فارغاً في قاعدة اختبار نظيفة.
  INSERT INTO public.purchase_invoices (invoice_number, supplier_id, warehouse_id, status, subtotal, total)
    VALUES ('RPT-TEST-P1', v_su, v_wh, 'draft', 30, 30) RETURNING id INTO v_pi;
  INSERT INTO public.purchase_invoice_items (invoice_id, product_id, quantity, unit_cost, total)
    VALUES (v_pi, v_pr, 3, 10, 30);

  SELECT count(*) INTO v_n FROM public.sales_register WHERE invoice_id = v_si;
  IF v_n <> 2 THEN RAISE EXCEPTION 'FAIL: sales_register rows % (expected 2)', v_n; END IF;

  SELECT customer_name INTO v_name FROM public.sales_register WHERE invoice_id = v_si LIMIT 1;
  IF v_name IS DISTINCT FROM 'RPT-TEST-CUSTOMER' THEN
    RAISE EXCEPTION 'FAIL: sales_register.customer_name %', v_name;
  END IF;

  SELECT count(*) INTO v_n FROM public.sales_invoice_register WHERE invoice_id = v_si;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL: sales_invoice_register rows % (expected 1)', v_n; END IF;

  SELECT count(*) INTO v_n FROM public.purchase_register WHERE invoice_id = v_pi;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL: purchase_register rows % (expected 1)', v_n; END IF;

  -- D1: payment_method في العرض هو نفس عمود رأس الفاتورة.
  IF EXISTS (
    SELECT 1 FROM public.purchase_register r
    JOIN public.purchase_invoices s ON s.id = r.invoice_id
    WHERE r.payment_method IS DISTINCT FROM s.payment_method
       OR r.warehouse_id IS DISTINCT FROM s.warehouse_id
  ) THEN
    RAISE EXCEPTION 'FAIL: purchase_register header columns differ from purchase_invoices';
  END IF;

  SELECT supplier_name INTO v_name FROM public.purchase_register WHERE invoice_id = v_pi;
  IF v_name IS DISTINCT FROM 'RPT-TEST-SUPPLIER' THEN
    RAISE EXCEPTION 'FAIL: purchase_register.supplier_name %', v_name;
  END IF;

  SELECT count(*) INTO v_n FROM public.purchase_invoice_register WHERE invoice_id = v_pi;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL: purchase_invoice_register rows % (expected 1)', v_n; END IF;

  -- المصادر الكاملة: عدد صفوف كل عرض يساوي عدد صفوف جدوله المصدر.
  IF (SELECT count(*) FROM public.sales_invoice_register) <> (SELECT count(*) FROM public.sales_invoices)
  OR (SELECT count(*) FROM public.purchase_invoice_register) <> (SELECT count(*) FROM public.purchase_invoices)
  OR (SELECT count(*) FROM public.sales_return_register) <> (SELECT count(*) FROM public.sales_return_items)
  OR (SELECT count(*) FROM public.purchase_return_register) <> (SELECT count(*) FROM public.purchase_return_items)
  OR (SELECT count(*) FROM public.customer_receipt_register) <> (SELECT count(*) FROM public.customer_payments)
  OR (SELECT count(*) FROM public.supplier_payment_register) <> (SELECT count(*) FROM public.supplier_payments)
  OR (SELECT count(*) FROM public.customer_ledger_report_rows) <> (SELECT count(*) FROM public.customer_ledger)
  OR (SELECT count(*) FROM public.supplier_ledger_report_rows) <> (SELECT count(*) FROM public.supplier_ledger)
  OR (SELECT count(*) FROM public.stock_movement_report_rows) <> (SELECT count(*) FROM public.stock_movements)
  THEN
    RAISE EXCEPTION 'FAIL: a flat view does not return exactly one row per source row';
  END IF;
END $$;

-- ── 5: RLS على saved_reports ────────────────────────────────────────────────
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'rpt-owner@test.local'),
  ('00000000-0000-4000-8000-00000000a002', 'rpt-staff@test.local'),
  ('00000000-0000-4000-8000-00000000a003', 'rpt-nostaff@test.local')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.profiles (id, is_active) VALUES
  ('00000000-0000-4000-8000-00000000a001', true),
  ('00000000-0000-4000-8000-00000000a002', true),
  ('00000000-0000-4000-8000-00000000a003', true)
ON CONFLICT (id) DO UPDATE SET is_active = true;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-4000-8000-00000000a001', 'cashier'),
  ('00000000-0000-4000-8000-00000000a002', 'cashier');

-- المالك
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000a001', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a001","role":"authenticated"}', true);
DO $$
BEGIN
  INSERT INTO public.saved_reports (owner_id, report_id, domain, name, config, is_default, visibility) VALUES
    (auth.uid(), 'sales.by-customer', 'sales', 'خاص', '{"period":{"preset":"this_month"}}', true, 'private'),
    (auth.uid(), 'sales.by-item', 'sales', 'مشترك', '{"period":{"preset":"today"}}', false, 'shared');

  BEGIN
    INSERT INTO public.saved_reports (owner_id, report_id, domain, name, config, is_default)
      VALUES (auth.uid(), 'sales.by-item', 'sales', 'افتراضي ثان', '{}', true);
    RAISE EXCEPTION 'FAIL: two defaults in one domain accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.saved_reports (owner_id, report_id, domain, name, config)
      VALUES ('00000000-0000-4000-8000-00000000a002', 'sales.by-item', 'sales', 'باسم غيري', '{}');
    RAISE EXCEPTION 'FAIL: inserted a report for another owner';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF (SELECT count(*) FROM public.saved_reports) <> 2 THEN
    RAISE EXCEPTION 'FAIL: owner sees % reports (expected 2)', (SELECT count(*) FROM public.saved_reports);
  END IF;
END $$;

-- موظف آخر: يرى المشترك فقط ولا يعدّله
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000a002', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a002","role":"authenticated"}', true);
DO $$
DECLARE v_n integer;
BEGIN
  SELECT count(*) INTO v_n FROM public.saved_reports;
  IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL: staff sees % reports (expected 1 shared)', v_n; END IF;

  UPDATE public.saved_reports SET name = 'مخترق';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL: staff updated % reports of another owner', v_n; END IF;

  DELETE FROM public.saved_reports;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL: staff deleted % reports of another owner', v_n; END IF;
END $$;

-- مستخدم بلا دور: لا يرى شيئاً
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000a003', true);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000a003","role":"authenticated"}', true);
DO $$
BEGIN
  IF (SELECT count(*) FROM public.saved_reports) <> 0 THEN
    RAISE EXCEPTION 'FAIL: non-staff user sees shared reports';
  END IF;
END $$;

RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'reports_data_layer_acceptance: ALL CHECKS PASSED'; END $$;

ROLLBACK;
