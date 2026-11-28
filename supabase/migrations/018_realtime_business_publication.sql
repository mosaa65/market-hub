BEGIN;

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'company_settings',
    'customer_ledger',
    'customer_payments',
    'customers',
    'inventory',
    'journal_entries',
    'journal_entry_lines',
    'opening_balance_documents',
    'opening_balance_lines',
    'product_batches',
    'products',
    'purchase_invoice_items',
    'purchase_invoices',
    'purchase_return_items',
    'purchase_returns',
    'sales_invoice_items',
    'sales_invoices',
    'sales_return_items',
    'sales_returns',
    'stock_movements',
    'stock_transfers',
    'supplier_ledger',
    'suppliers',
    'warehouses'
  ];
  v_relation oid;
  v_rls_enabled boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    RAISE EXCEPTION 'Required publication supabase_realtime does not exist';
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    IF v_relation IS NULL THEN
      RAISE EXCEPTION 'Realtime table public.% is missing', v_table;
    END IF;

    SELECT relrowsecurity
      INTO v_rls_enabled
      FROM pg_class
     WHERE oid = v_relation;
    IF NOT v_rls_enabled THEN
      RAISE EXCEPTION 'RLS must be enabled before publishing public.%', v_table;
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION %I ADD TABLE %I.%I', 'supabase_realtime', 'public', v_table);
    END IF;
  END LOOP;
END;
$$;

COMMIT;