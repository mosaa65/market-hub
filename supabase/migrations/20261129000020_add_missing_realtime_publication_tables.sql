-- ==============================================================================
-- 20261129000020_add_missing_realtime_publication_tables.sql
--
-- Adds audited public tables to `supabase_realtime` publication following
-- Phase 8 of UNIFIED_REALTIME_REDESIGN_PLAN.md.
--
-- Safety verification:
-- 1. All target tables have RLS enabled (relrowsecurity = true).
-- 2. Target tables are verified:
--    - journal_entries
--    - expense_entries
--    - opening_balance_documents
--    - custody_ledger
--    - milling_service_documents
--    - treasury_vouchers
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'journal_entries',
    'expense_entries',
    'opening_balance_documents',
    'custody_ledger',
    'milling_service_documents',
    'treasury_vouchers'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format(
        'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
        v_table
      );
    END IF;
  END LOOP;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
