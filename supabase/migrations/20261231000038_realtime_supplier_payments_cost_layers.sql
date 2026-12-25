-- ==============================================================================
-- 20261231000038_realtime_supplier_payments_cost_layers.sql
--
-- نشر جدولين في `supabase_realtime` تعتمد عليهما شاشات التحديث اللحظي:
--   - supplier_payments : سندات الصرف، كشف المورد، سجل الخزينة، لوحة التحكم.
--   - item_cost_layers  : تقييم المخزون (متوسط التكلفة) في شاشة المخزون.
--   - landed_cost_types : أنواع تكاليف الشحن في فورم فاتورة المشتريات.
--
-- الواجهة لا تتوقف على هذا الترحيل: سندات الصرف تُحدَّث أيضاً عبر
-- supplier_ledger، والمخزون عبر stock_movements. الترحيل يجعل التحديث أدق.
--
-- أمان: لا يُنشر جدول إلا إذا كان RLS مفعلاً عليه (Realtime يحترم RLS)،
-- والترحيل آمن للتكرار (idempotent).
-- ==============================================================================

BEGIN;

DO $$
DECLARE
  v_table text;
  v_relation oid;
  v_rls_enabled boolean;
  v_tables text[] := ARRAY['supplier_payments', 'item_cost_layers', 'landed_cost_types'];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime does not exist; skipping';
    RETURN;
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    v_relation := to_regclass(format('public.%I', v_table));
    IF v_relation IS NULL THEN
      RAISE NOTICE 'Table public.% is missing; skipping', v_table;
      CONTINUE;
    END IF;

    SELECT relrowsecurity INTO v_rls_enabled FROM pg_class WHERE oid = v_relation;
    IF NOT v_rls_enabled THEN
      RAISE NOTICE 'RLS is disabled on public.%; not publishing it to Realtime', v_table;
      CONTINUE;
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
