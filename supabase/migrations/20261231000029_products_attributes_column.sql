-- =============================================================================
-- إصلاح: إضافة عمود products.attributes الناقص.
--
-- السبب الجذري: الترحيل 20261231000024 جعل دالة sync_item_class_from_policy
-- تقرأ products.attributes وتكتب فيه (previous_item_class)، وصار مسار الشراء في
-- الباك إند يقرأ العمود نفسه لتحديد حساب المصروف، لكن أي ترحيل لم يُنشئ العمود.
-- النتيجة: كل فاتورة شراء تفشل بالخطأ 42703 («حدث خطأ غير متوقع في الخادم»)،
-- ويفشل كذلك إنشاء صنف بلا فئة صريحة وتبديل سياسة المخزون.
--
-- آمن لإعادة التشغيل، ولا يغيّر أي بيانات قائمة.
-- =============================================================================
BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS attributes jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.products.attributes IS
  'خصائص إضافية للصنف: previous_item_class (الفئة قبل إيقاف التتبع)، expense_account_code (حساب المصروف الصريح للأصناف غير المخزنية).';

NOTIFY pgrst, 'reload schema';

COMMIT;
