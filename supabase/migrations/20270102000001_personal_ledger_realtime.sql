-- ==============================================================================
-- 20270102000001_personal_ledger_realtime.sql
--
-- نشر جدولي الدفتر الشخصي على `supabase_realtime` حتى تتحدث شاشات الأشخاص
-- والسندات الشخصية والبطاقات والملف الشخصي فورياً عند الإضافة أو التعديل أو
-- تسجيل رصيد افتتاحي أو عكس سند دون الحاجة إلى إعادة تحميل الصفحة.
--
-- الأمان: الجدولان مفعّل عليهما RLS + FORCE RLS (20270101000014)، ويُرفض النشر
-- إن لم يكن كذلك، فلا يصل عبر Realtime إلا ما تسمح به سياسة القراءة للمالك فقط.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_table text;
  v_relation regclass;
  v_rls_enabled boolean;
  v_tables text[] := ARRAY['personal_ledger_parties', 'personal_ledger_vouchers'];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime does not exist; skipping';
    RETURN;
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    IF v_relation IS NULL THEN
      RAISE EXCEPTION 'Realtime table public.% is missing', v_table;
    END IF;

    SELECT relrowsecurity INTO v_rls_enabled FROM pg_class WHERE oid = v_relation;
    IF NOT v_rls_enabled THEN
      RAISE EXCEPTION 'RLS must be enabled before publishing public.%', v_table;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END;
$$;

COMMIT;
