-- أكياس المنشأة المستردة: ربط اختياري بالحبوب التي خرجت منها.
--
-- قيمة الشوالات المستردة (الكمية × قيمة الوحدة) تدخل مخزون مواد التعبئة وتُخصم من تكلفة
-- الحبوب المطحونة، فتقل تكلفة المنتجات التي تتحمل تلك الحبوب. عند طحن أكثر من صنف حبوب
-- يحدد المستخدم الحبوب المصدر حتى لا يذهب خصم شوالات حبوب إلى منتج حبوب أخرى.
-- NULL = تُخصم من كل الحبوب المطحونة بنسبة كيلوجراماتها.
-- ترحيل أمامي فقط؛ الصفوف القديمة تبقى NULL (السلوك السابق: خصم من كل الحبوب).

ALTER TABLE public.production_order_outputs
  ADD COLUMN IF NOT EXISTS recovery_source_product_id uuid
    REFERENCES public.products(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'production_order_outputs_recovery_source_role_check'
  ) THEN
    ALTER TABLE public.production_order_outputs
      ADD CONSTRAINT production_order_outputs_recovery_source_role_check
      CHECK (recovery_source_product_id IS NULL OR output_role = 'RECOVERY');
  END IF;
END $$;

COMMENT ON COLUMN public.production_order_outputs.recovery_source_product_id IS
  'للأكياس المستردة فقط: الحبوب (مادة خام مصروفة في التشغيلة) التي خرجت منها الشوالات وتُخصم قيمتها من تكلفتها. NULL = كل الحبوب بنسبة الوزن.';

NOTIFY pgrst, 'reload schema';
