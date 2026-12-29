-- ==============================================================================
-- 20270101000013_expense_categories_realtime.sql
--
-- نشر جدول بنود المصروفات على `supabase_realtime` حتى يتحدث باحث البنود في
-- شاشة «إنشاء مصروف» لحظياً عند إضافة بند أو تعديله أو ربطه بحساب من أي جهاز.
--
-- الأمان: الجدول مفعّل عليه RLS (010)، ويُرفض النشر إن لم يكن كذلك، فلا يصل
-- عبر Realtime إلا ما تسمح به سياسة القراءة.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_table text;
  v_relation regclass;
  v_rls_enabled boolean;
  v_tables text[] := ARRAY['expense_categories'];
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
