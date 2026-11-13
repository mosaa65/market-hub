-- ============================================================================
-- 9902_tenant_backups_bucket.sql — تهيئة حاوية النسخ الاحتياطي السحابي
-- ============================================================================
-- لماذا هذا الملف؟
--   مجدول النسخ التلقائي يرفع ملفات .vortexbak إلى حاوية Supabase Storage
--   باسم "tenant-backups" (تعمل نفس الكود محلياً بالدوكر وسحابياً). إن لم
--   تكن الحاوية موجودة، يفشل الرفع بصمت وتظهر حالة ناقصة. هذا الترحيل
--   يضمن وجود الحاوية وسياستها قبل أول نسخة.
--
-- ماذا ينشئ؟
--   1) الحاوية tenant-backups (خاصة، غير عامة).
--   2) سياسات RLS: الموظفون المسجلون فقط (owner/manager/accountant/warehouse)
--      يقرؤون ويرفعون ويحذفون ملفات النسخ داخلها.
--
-- قابل للتشغيل المتكرر (idempotent): ON CONFLICT + شرط NOT EXISTS.
-- طريقة تنفيذ العميل على دوكرك المحلي:
--   docker exec -i supabase_db_vortex psql -U postgres -d postgres < 9902_tenant_backups_bucket.sql
--   (أو الصقه في SQL Editor لواجهة Supabase المحلية على 54323)
-- ============================================================================

BEGIN;

-- 1) إنشاء الحاوية إن لم تكن موجودة (حجم غير محدود — سياسة الاحتفاظ تتكفل بالحذف)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tenant-backups', 'tenant-backups', false, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

-- 2) سياسات الوصول لموظفي المنشأة (أي مستخدم مسجل staff)
DROP POLICY IF EXISTS "tenant_backups_staff_read"  ON storage.objects;
DROP POLICY IF EXISTS "tenant_backups_staff_write" ON storage.objects;
DROP POLICY IF EXISTS "tenant_backups_staff_delete" ON storage.objects;

CREATE POLICY "tenant_backups_staff_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'tenant-backups' AND public.is_staff(auth.uid()));

CREATE POLICY "tenant_backups_staff_write" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'tenant-backups' AND public.is_staff(auth.uid()));

CREATE POLICY "tenant_backups_staff_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'tenant-backups' AND public.is_staff(auth.uid()));

DO $verify$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'tenant-backups') THEN
    RAISE EXCEPTION 'تعذر إنشاء حاوية النسخ الاحتياطي tenant-backups';
  END IF;
END;
$verify$;

COMMIT;
