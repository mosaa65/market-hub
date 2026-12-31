-- إغلاق صلاحية EXECUTE العامة التي ظهرت بعد إنشاء دوال ترحيلات الخزينة.
-- يحافظ على صلاحية authenticated وservice_role، ويسحب وصول PUBLIC وanon.

BEGIN;

REVOKE ALL ON FUNCTION public.fn_treasury_source_group(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_treasury_source_group(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.trg_assign_real_vessel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trg_assign_real_vessel() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
