-- ============================================================================
-- 020_milling_custody_opening_composite.sql
-- توسيع بنية أسطر رصيد أول المدة لأمانات عملاء المطحنة لتشمل:
-- 1. دورة حياة الصنف المركبة (المستلم، تم طحنه، تم تسليمه، والمتبقيات).
-- 2. تحديد صنف الحبوب الخام وصنف الناتج المطحون وسعة الكيس.
-- 3. الجانب المالي لخدمة الطحن (أجر الكيس، المدفوع، والمتبقي على العميل).
-- ============================================================================

-- تعديل قيد التحقق من المرحلة للسماح بالنوع المركب COMPOSITE
ALTER TABLE public.milling_custody_opening_lines
  DROP CONSTRAINT IF EXISTS milling_custody_opening_lines_stage_check;

ALTER TABLE public.milling_custody_opening_lines
  ADD CONSTRAINT milling_custody_opening_lines_stage_check
  CHECK (stage IN ('RAW_PENDING', 'IN_PROCESS', 'OUTPUT_READY', 'COMPOSITE'));

-- إضافة الحقول التشغيلية والمالية الموسعة
ALTER TABLE public.milling_custody_opening_lines
  ADD COLUMN IF NOT EXISTS grain_item_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS output_item_id uuid REFERENCES public.products(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS bag_capacity_kg numeric(8,2) DEFAULT 50 NOT NULL,
  
  -- الكميات التشغيلية الثلاثية (المستلم، تم طحنه، تم تسليمه)
  ADD COLUMN IF NOT EXISTS received_bags numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS received_kg numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS milled_bags numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS milled_kg numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS delivered_bags numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS delivered_kg numeric(12,3) DEFAULT 0 NOT NULL,

  -- المتبقيات العينية المحسوبة
  ADD COLUMN IF NOT EXISTS remaining_raw_bags numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS remaining_raw_kg numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS remaining_output_bags numeric(12,3) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS remaining_output_kg numeric(12,3) DEFAULT 0 NOT NULL,

  -- الجانب المالي لخدمة الطحن
  ADD COLUMN IF NOT EXISTS milling_fee_per_bag numeric(14,2) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS total_milling_fee numeric(14,2) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS paid_amount numeric(14,2) DEFAULT 0 NOT NULL,
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(14,2) DEFAULT 0 NOT NULL;

-- فهارس إضافية للبحث السريع
CREATE INDEX IF NOT EXISTS idx_milling_custody_lines_grain
  ON public.milling_custody_opening_lines (grain_item_id);

CREATE INDEX IF NOT EXISTS idx_milling_custody_lines_output
  ON public.milling_custody_opening_lines (output_item_id);

NOTIFY pgrst, 'reload schema';
