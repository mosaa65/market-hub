-- ═══════════════════════════════════════════════════════════════════════════
-- القيم الافتراضية الموحّدة لتكاليف التشغيل (الطحن + الإنتاج والتصنيع)
--
-- المجال: company_settings (إعدادات المنشأة). يعتمد على
--   20261222000001_milling_costs_settings_idempotency_reversal.sql
--
-- القرارات:
-- * أجور العمالة المباشرة الافتراضية لكل عملية طحن = 100 (تُرحّل 5351 / 2221).
-- * صنف الديزل الافتراضي اختياري؛ عند غيابه تختار الواجهة الصنف الوحيد أو الأعلى رصيداً.
-- * معدل ديزل الإنتاج (لتر لكل كيس مادة خام) وأجور العمالة الافتراضية لأمر الإنتاج (5251).
-- * الاحتساب التلقائي للطحن يتبع المعدل: مفعّل متى كان المعدل > 0
--   (كان العمود milling_fuel_auto_calculate لا يُضبط من الإعدادات فبقي الاحتساب معطلاً).
-- لا يغيّر أي منطق ترحيل أو حسابات؛ القيم تعبئة افتراضية قابلة للتعديل قبل الاعتماد.
-- ═══════════════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS milling_direct_labor_default numeric(14,2) NOT NULL DEFAULT 100
    CHECK (milling_direct_labor_default >= 0),
  ADD COLUMN IF NOT EXISTS milling_default_diesel_product_id uuid
    REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS production_fuel_rate_per_bag numeric(10,3) NOT NULL DEFAULT 0.700
    CHECK (production_fuel_rate_per_bag >= 0),
  ADD COLUMN IF NOT EXISTS production_direct_labor_default numeric(14,2) NOT NULL DEFAULT 100
    CHECK (production_direct_labor_default >= 0);

COMMENT ON COLUMN public.company_settings.milling_direct_labor_default IS
  'Default direct labor amount pre-filled on each milling operation (posted 5351/2221); editable before posting.';
COMMENT ON COLUMN public.company_settings.milling_default_diesel_product_id IS
  'Optional default stocked diesel item for milling and production auto-fill.';
COMMENT ON COLUMN public.company_settings.production_fuel_rate_per_bag IS
  'Liters of diesel per raw-material bag used to pre-fill the diesel material line on production orders; 0 disables.';
COMMENT ON COLUMN public.company_settings.production_direct_labor_default IS
  'Default direct labor cost line (5251) pre-filled on new production orders; 0 disables.';

UPDATE public.company_settings
   SET milling_fuel_auto_calculate = (milling_fuel_rate_per_bag > 0)
 WHERE id = 1;

COMMIT;
