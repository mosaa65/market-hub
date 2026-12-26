-- ═══════════════════════════════════════════════════════════════════════════
-- 20261231000042_production_cost_targets_and_recovery.sql
-- دقة تكلفة تشغيلة الإنتاج: تخصيص المواد لنواتج محددة + استرداد أكياس المنشأة
-- + ديزل الإنتاج بحسب الوزن الفعلي.
--
-- يعتمد على: 013_production.sql و 20261224000003_operation_cost_defaults.sql
-- ترحيل أمامي متوافق: أعمدة اختيارية بقيم افتراضية؛ الأوامر القديمة تبقى كما هي
-- (مادة بلا تخصيص = مشتركة، وناتج بلا دور = PRODUCT).
--
-- القرارات:
-- * production_order_materials.allocation_target_product_ids: أصناف النواتج التي تتحمل
--   تكلفة المادة وحدها (حبوب بر الحصان ← مطحون الحصان، أكياس قطمة 25 ← ناتج القطمة).
--   NULL = مادة مشتركة توزع على كل النواتج بالوزن.
-- * production_order_outputs.output_role: PRODUCT (منتج تام/جانبي يتحمل التكلفة) أو
--   RECOVERY (أكياس/عبوات المنشأة المستردة من المواد المطحونة) تدخل المخزون بقيمة ثابتة
--   (allocation_value_per_base = قيمة الوحدة) وتُخصم قيمتها من تكلفة الحبوب قبل التوزيع.
-- * company_settings.production_fuel_reference_kg: وزن الكيس المرجعي لمعدل ديزل الإنتاج.
--   لترات الديزل = (كجم المواد الخام ÷ الوزن المرجعي) × المعدل؛ كيس 25 كجم يأخذ نصف كيس 50.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.production_order_materials
  ADD COLUMN IF NOT EXISTS allocation_target_product_ids uuid[];

COMMENT ON COLUMN public.production_order_materials.allocation_target_product_ids IS
  'Output product ids that absorb this material cost exclusively; NULL/empty = shared by all outputs (by mass).';

ALTER TABLE public.production_order_outputs
  ADD COLUMN IF NOT EXISTS output_role text NOT NULL DEFAULT 'PRODUCT';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'production_order_outputs_output_role_check'
       AND conrelid = 'public.production_order_outputs'::regclass
  ) THEN
    ALTER TABLE public.production_order_outputs
      ADD CONSTRAINT production_order_outputs_output_role_check
      CHECK (output_role IN ('PRODUCT', 'RECOVERY'));
  END IF;
END $$;

COMMENT ON COLUMN public.production_order_outputs.output_role IS
  'PRODUCT = finished/by-product absorbing run cost; RECOVERY = company packaging (empty sacks) recovered at a fixed unit value that is credited against raw-material cost.';

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS production_fuel_reference_kg numeric(10,3) NOT NULL DEFAULT 50
    CHECK (production_fuel_reference_kg > 0);

COMMENT ON COLUMN public.company_settings.production_fuel_reference_kg IS
  'Reference bag weight (kg) for production_fuel_rate_per_bag; diesel liters = raw kg / reference kg x rate.';

COMMIT;
