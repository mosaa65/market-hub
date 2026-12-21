-- 20261231000002_stock_adjustment_integrity.sql
-- سلامة مستند التسوية المخزنية (stock_adjustments / stock_adjustment_items).
--
-- ترحيل أمامي متوافق مع البيانات الحالية: يضيف أعمدة قابلة للفراغ فقط ولا يعدّل
-- أي صف قائم. التسويات القديمة تبقى كما هي (الأعمدة الجديدة فيها NULL).
--
-- 1) منع تكرار الترحيل (S10): مفتاح idempotency_key يرسله العميل لكل مستند، فريد
--    على مستوى الجدول، مع بصمة الطلب request_hash لرفض إعادة استخدام المفتاح نفسه
--    بمحتوى مختلف. الخادم يأخذ قفلًا استشاريًا على المفتاح داخل المعاملة؛ الفهرس
--    الفريد هو خط الدفاع الأخير عند أي تزامن.
-- 2) حساب الفرق في الخادم (S4): يُحفظ في كل سطر رصيد النظام لحظة الترحيل
--    (system_qty) والكمية المعدودة (counted_qty)، ويُفرض أن الفرق المرحّل
--    quantity = counted_qty - system_qty. الأسطر القديمة (counted_qty IS NULL) مستثناة.
-- 3) منع تكرار الصنف في المستند (S5): فهرس فريد (adjustment_id, product_id) على الأسطر
--    الجديدة فقط، حتى لا يفشل الترحيل على مستندات قديمة قد تحتوي تكرارًا.
-- 4) مصدر التقييم (S2/S3/S6): valuation_source يوثق من أين جاءت تكلفة السطر
--    (متوسط طبقة المستودع، المتوسط المؤقت للرصيد السالب، آخر تكلفة في المستودع،
--    متوسط الشركة، إدخال يدوي مصرح، أو صفر عند انعدام أي تكلفة).

BEGIN;

ALTER TABLE public.stock_adjustments
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS request_hash text;

CREATE UNIQUE INDEX IF NOT EXISTS ux_stock_adjustments_idempotency_key
  ON public.stock_adjustments (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMENT ON COLUMN public.stock_adjustments.idempotency_key IS
  'Client-generated key per adjustment document. Re-sending the same request returns the original adjustment instead of posting a second stock movement and journal entry.';
COMMENT ON COLUMN public.stock_adjustments.request_hash IS
  'SHA-256 of the canonical request body. A reused idempotency key with a different body is rejected.';

ALTER TABLE public.stock_adjustment_items
  ADD COLUMN IF NOT EXISTS counted_qty numeric(14,3),
  ADD COLUMN IF NOT EXISTS system_qty numeric(14,3),
  ADD COLUMN IF NOT EXISTS valuation_source text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.stock_adjustment_items'::regclass
       AND conname = 'stock_adjustment_items_count_consistency_check'
  ) THEN
    ALTER TABLE public.stock_adjustment_items
      ADD CONSTRAINT stock_adjustment_items_count_consistency_check CHECK (
        counted_qty IS NULL
        OR (counted_qty >= 0 AND system_qty IS NOT NULL AND quantity = counted_qty - system_qty)
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.stock_adjustment_items'::regclass
       AND conname = 'stock_adjustment_items_valuation_source_check'
  ) THEN
    ALTER TABLE public.stock_adjustment_items
      ADD CONSTRAINT stock_adjustment_items_valuation_source_check CHECK (
        valuation_source IS NULL OR valuation_source IN (
          'LAYER_AVERAGE', 'NEGATIVE_LAYER_AVERAGE', 'LAST_UNIT_COST',
          'COMPANY_AVERAGE', 'MANUAL', 'ZERO'
        )
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.stock_adjustment_items'::regclass
       AND conname = 'stock_adjustment_items_total_cost_check'
  ) THEN
    -- القيمة تُحفظ مطلقة (اتجاهها من إشارة الكمية)؛ NOT VALID حتى لا يُعاد فحص القديم.
    ALTER TABLE public.stock_adjustment_items
      ADD CONSTRAINT stock_adjustment_items_total_cost_check CHECK (total_cost >= 0) NOT VALID;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_stock_adjustment_items_product_per_document
  ON public.stock_adjustment_items (adjustment_id, product_id)
  WHERE counted_qty IS NOT NULL;

COMMENT ON COLUMN public.stock_adjustment_items.counted_qty IS
  'Physically counted quantity. The posted difference (quantity) is computed on the server against system_qty under the inventory row lock.';
COMMENT ON COLUMN public.stock_adjustment_items.system_qty IS
  'System balance of the item in the warehouse at the moment of posting (locked).';
COMMENT ON COLUMN public.stock_adjustment_items.valuation_source IS
  'Where the line cost came from: LAYER_AVERAGE, NEGATIVE_LAYER_AVERAGE, LAST_UNIT_COST, COMPANY_AVERAGE, MANUAL or ZERO.';

COMMIT;

NOTIFY pgrst, 'reload schema';
