-- ============================================================================
--  20270103000004_revoke_anon_tg_set_sales_invoice_date.sql
--  إغلاق صلاحية تنفيذ دالة المشغّل tg_set_sales_invoice_date() عن PUBLIC/anon.
-- ----------------------------------------------------------------------------
--  أُنشئت الدالة في 20270102000005 (مشغّل BEFORE INSERT على sales_invoices).
--  منحة PostgreSQL الافتراضية لـ PUBLIC جعلتها قابلة للتنفيذ من anon، ففشلت
--  بوابة التحقق بعد الترحيل (anon-executable = 1). الدالة لا حاجة لها كـ RPC —
--  تعمل كمشغّل فقط وتحتاج EXECUTE لـ service_role.
--  قابل للتكرار (REVOKE/GRANT ذرّيان).
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.tg_set_sales_invoice_date()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.tg_set_sales_invoice_date() FROM PUBLIC, anon, authenticated;
    GRANT ALL ON FUNCTION public.tg_set_sales_invoice_date() TO service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
