-- ============================================================================
-- إصلاح صلاحيات RPC الافتراضية، ترقيم الخزينة، وعرض حالة ترحيل الفواتير.
-- يُطبّق بعد إنشاء treasury_transfers وتحديث عرض دفتر الأستاذ.
-- ============================================================================
BEGIN;
-- Supabase self-hosted creates application objects as either postgres or
-- supabase_admin. Remove the direct anon defaults so future functions, tables,
-- views, and sequences do not inherit public API grants.
--
-- ملاحظة الاستضافة: ALTER DEFAULT PRIVILEGES FOR ROLE <other> يتطلب عضوية
-- في ذلك الدور، وSupabase المستضافة تمنع postgres من ذلك (SQLSTATE 42501).
-- لذا كل بند يُنفّذ فقط إن كنا نملك صلاحيته؛ والبند الخاص بـ supabase_admin
-- يُجرّب SET ROLE فلو مُنع يُستكمل باقي الهجرة (التراجع الشامل أدناه
-- يغطي الدوال الحالية أصلاً، والجداول/التسلسلات تغطاها REVOKE ALL اللاحقة).
DO $default_privs$
BEGIN
  IF pg_has_role(current_user, 'postgres', 'MEMBER') THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
      REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
      REVOKE ALL ON TABLES FROM PUBLIC, anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
      REVOKE ALL ON SEQUENCES FROM PUBLIC, anon';
  END IF;
  IF pg_has_role(current_user, 'supabase_admin', 'MEMBER')
     OR current_user = 'supabase_admin' THEN
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
      REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
      REVOKE ALL ON TABLES FROM PUBLIC, anon';
    EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
      REVOKE ALL ON SEQUENCES FROM PUBLIC, anon';
  END IF;
END
$default_privs$;

-- Restore the invariant established by migration 017 for every current public
-- function, including functions created after that baseline migration.
DO $$
DECLARE
  v_function record;
BEGIN
  PERFORM set_config('search_path', 'public', true);

  FOR v_function IN
    SELECT p.oid::regprocedure AS signature
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.prokind = 'f'
     ORDER BY p.oid::regprocedure::text
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', v_function.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_function.signature);
  END LOOP;
END;
$$;

-- Existing grants were inherited from Supabase defaults. The application has
-- no anon/PUBLIC RLS policies; signed-in user grants remain unchanged.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon;

-- This request ledger is used only inside Nest transactions as service_role.
-- It may already exist in a local database created before its migration was added.
DO $$
BEGIN
  IF to_regclass('public.milling_operation_requests') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.milling_operation_requests ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public.milling_operation_requests FROM PUBLIC, anon, authenticated';
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE public.milling_operation_requests TO service_role';
  END IF;
END;
$$;

-- Number allocators are backend-only. Nest transactions set service_role before
-- calling them; authenticated clients do not need direct EXECUTE privileges.
-- تُنفّذ فقط إذا كانت الدالة موجودة فعلاً (قد يكون ترحيلها الأساسي غير مطبَّق).
DO $allocator_privs$
BEGIN
  IF to_regprocedure('public.next_treasury_voucher_number(text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.next_treasury_voucher_number(text)
      FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.next_treasury_voucher_number(text) TO service_role;
  END IF;
  IF to_regprocedure('public.fn_next_treasury_transfer_number()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.fn_next_treasury_transfer_number()
      FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.fn_next_treasury_transfer_number() TO service_role;
  END IF;
END
$allocator_privs$;

REVOKE ALL ON SEQUENCE public.treasury_receipt_voucher_seq FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.treasury_payment_voucher_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.treasury_receipt_voucher_seq TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.treasury_payment_voucher_seq TO service_role;

DO $transfer_privs$
BEGIN
  IF to_regclass('public.treasury_transfers') IS NOT NULL THEN
    -- Remove default anon/authenticated table rights from the transfer table;
    -- finance users retain read access through its RLS policy, writes stay backend-only.
    REVOKE ALL ON TABLE public.treasury_transfers FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON TABLE public.treasury_transfers TO authenticated;
    GRANT ALL PRIVILEGES ON TABLE public.treasury_transfers TO service_role;
  END IF;
  IF to_regclass('public.treasury_transfer_seq') IS NOT NULL THEN
    REVOKE ALL ON SEQUENCE public.treasury_transfer_seq FROM PUBLIC, anon, authenticated;
    GRANT USAGE, SELECT ON SEQUENCE public.treasury_transfer_seq TO service_role;
  END IF;
END
$transfer_privs$;

-- The original sequence synchronization marks an untouched sequence as called
-- at value 1, which makes its first generated number 2. Correct only that exact
-- untouched state; never rewind a sequence that has advanced or has documents.
DO $$
DECLARE
  v_last_value bigint;
  v_is_called boolean;
BEGIN
  SELECT last_value, is_called INTO v_last_value, v_is_called
    FROM public.treasury_receipt_voucher_seq;
  IF v_last_value = 1 AND v_is_called
     AND NOT EXISTS (SELECT 1 FROM public.treasury_vouchers WHERE voucher_type = 'RECEIPT') THEN
    PERFORM setval('public.treasury_receipt_voucher_seq', 1, false);
  END IF;

  SELECT last_value, is_called INTO v_last_value, v_is_called
    FROM public.treasury_payment_voucher_seq;
  IF v_last_value = 1 AND v_is_called
     AND NOT EXISTS (SELECT 1 FROM public.treasury_vouchers WHERE voucher_type = 'PAYMENT') THEN
    PERFORM setval('public.treasury_payment_voucher_seq', 1, false);
  END IF;

  SELECT last_value, is_called INTO v_last_value, v_is_called
    FROM public.opening_balance_seq;
  IF v_last_value = 1 AND v_is_called
     AND NOT EXISTS (SELECT 1 FROM public.opening_balance_documents) THEN
    PERFORM setval('public.opening_balance_seq', 1, false);
  END IF;
END;
$$;

-- Limit invoice ledger status to posted entries and index the correlated lookup.
CREATE INDEX IF NOT EXISTS journal_entries_invoice_ledger_posted_source_idx
  ON public.journal_entries (source_type, source_id, created_at DESC)
  WHERE status = 'POSTED';

CREATE OR REPLACE VIEW public.invoice_ledger_status
  WITH (security_invoker = 'true') AS
SELECT
  si.id AS invoice_id,
  si.invoice_number,
  (si.status)::text AS invoice_status,
  si.total,
  si.paid,
  si.tax,
  (si.payment_method)::text AS payment_method,
  je.id AS journal_entry_id,
  je.entry_number,
  CASE
    WHEN je.id IS NOT NULL THEN 'POSTED'::text
    WHEN si.status = ANY (ARRAY['draft'::public.invoice_status, 'cancelled'::public.invoice_status])
      THEN 'NEVER_POSTS'::text
    WHEN COALESCE(si.total, 0) = 0 THEN 'NEVER_POSTS'::text
    ELSE 'NOT_POSTED'::text
  END AS ledger_state,
  CASE
    WHEN je.id IS NOT NULL AND je.total_debit <> je.total_credit THEN 'UNBALANCED'::text
    ELSE 'OK'::text
  END AS integrity
FROM public.sales_invoices si
LEFT JOIN LATERAL (
  SELECT e.id, e.entry_number, e.total_debit, e.total_credit
    FROM public.journal_entries e
   WHERE e.status = 'POSTED'::text
     AND (
       (e.source_type = 'sales_invoice'::text AND e.source_id = si.id)
       OR (
         e.source_type = 'milling_service_document'::text
         AND e.source_id IN (
           SELECT d.id
             FROM public.milling_service_documents d
            WHERE d.sales_invoice_id = si.id
         )
       )
     )
   ORDER BY e.created_at DESC
   LIMIT 1
) je ON true;

REVOKE ALL ON TABLE public.invoice_ledger_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.invoice_ledger_status TO authenticated, service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
