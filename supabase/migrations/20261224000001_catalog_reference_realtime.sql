-- ==============================================================================
-- 20261224000001_catalog_reference_realtime.sql
--
-- نشر جداول البيانات المرجعية للأصناف على `supabase_realtime` حتى تظهر وحدة
-- القياس أو المجموعة أو العلامة التجارية الجديدة فورًا في نموذج المنتج على كل
-- الأجهزة المفتوحة، بدل انتظار انتهاء صلاحية الكاش (10 دقائق).
--
-- الأمان: الجداول الثلاثة مفعّل عليها RLS (003_catalog_reference.sql)، ويُرفض
-- النشر إن لم يكن كذلك، فلا يصل عبر Realtime إلا ما تسمح به سياسة القراءة.
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_table text;
  v_relation regclass;
  v_rls_enabled boolean;
  v_tables text[] := ARRAY['units', 'categories', 'brands'];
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
