-- ============================================================================
-- إغلاق EXECUTE على public.fn_treasury_source_group عن PUBLIC و anon.
--
-- سبب وجود هذه الهجرة:
--   هجرة 20270101000007 أنشأت fn_treasury_source_group(text) ثم سحبت EXECUTE
--   من PUBLIC على fn_treasury_register_lines/page/summary فقط، ونسيت سحبها من
--   هذه الدالة (المنحة الافتراضية لـ PUBLIC و anon على الدوال الجديدة في public
--   تعيد فتحها). فشلت بعدها Assert-LocalMigrationSecurity في
--   push-local-admin-migrations.ps1 عند فحص anon-executable (النتيجة كانت 1).
--   الهجرة 07 مُطبقة ومسجلة في سجل الترحيلات ولا يجوز تعديلها، لذا نغلق
--   الاستثناء هنا بصيغة idempotent.
--
-- أثر التغيير: fn_treasury_source_group دالة IMMUTABLE بلا FROM، تُدمج (inline)
--   داخل استعلامات fn_treasury_register_* التي تُنفَّذ بصلاحيات المنادي
--   (SECURITY INVOKER). استدعاء المنادي لا يحتاج EXECUTE على الدالة المدمجة،
--   لكن نمنح authenticated و service_role صراحةً ليبقى التصريح واضحاً ومتاحاً
--   للنداء المباشر من الـ RPC المسموح بها.
--
-- Rollback: GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text)
--   TO PUBLIC, anon;
-- ============================================================================
BEGIN;

REVOKE ALL ON FUNCTION public.fn_treasury_source_group(text) FROM PUBLIC, anon;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text) TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text) TO service_role;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
