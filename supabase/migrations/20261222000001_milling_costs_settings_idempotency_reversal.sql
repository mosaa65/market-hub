BEGIN;

-- 1) الإعداد المفقود allow_negative_milling_fuel الذي يقرأه محرك المخزون
--    (كان يرمي: column "allow_negative_milling_fuel" does not exist).
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS allow_negative_milling_fuel boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_settings.allow_negative_milling_fuel IS
  'Allows only milling-service fuel issues to create negative company stock; does not affect sales, production, or other issues.';

-- 2) تفعيل ميزة تكاليف الطحن + معدل الاستهلاك التلقائي (لتر لكل كيس) — خاص بالمنشأة وقابل للتعديل
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS milling_costs_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS milling_fuel_rate_per_bag numeric(10,3) NOT NULL DEFAULT 0.700,
  ADD COLUMN IF NOT EXISTS milling_fuel_auto_calculate boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_settings.milling_costs_enabled IS
  'Milling operation costs (fuel + direct labor) feature toggle. When off, the milling screens hide the cost section and the backend rejects any diesel posting.';
COMMENT ON COLUMN public.company_settings.milling_fuel_rate_per_bag IS
  'Optional automatic consumption: liters of diesel per milled bag. Used to pre-fill the fuel quantity on milling screens; always editable before posting.';

-- 3) Idempotency لمنع تكرار صرف الوقود/التكلفة عند إعادة إرسال نفس الطلب (مسارات الطحن المباشرة)
CREATE TABLE IF NOT EXISTS public.milling_operation_requests (
  idempotency_key text PRIMARY KEY,
  operation_id uuid NOT NULL REFERENCES public.milling_operation_costs(operation_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.milling_operation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.milling_operation_requests FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.milling_operation_requests TO service_role;

COMMENT ON TABLE public.milling_operation_requests IS
  'Idempotency guard for direct milling paths: a repeated submit with the same client-generated key returns the original operation instead of creating a duplicate fuel issue/journal entry.';

-- 4) عكس عملية الطحن: وسم صف التكلفة بالعكس بدل ترك صرف/قيد يتيم
--    + عمود request_id كمفتاح فريد للمعاملات (idempotency على نفس الجدول).
ALTER TABLE public.milling_operation_costs
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversal_reason text,
  ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS request_id text;

CREATE UNIQUE INDEX IF NOT EXISTS ux_milling_operation_costs_request_id
  ON public.milling_operation_costs (request_id)
  WHERE request_id IS NOT NULL;

COMMENT ON COLUMN public.milling_operation_costs.request_id IS
  'Client idempotency key; re-sending the same milling request returns the existing operation instead of duplicating the fuel issue, custody movements, and journal entries.';

COMMENT ON COLUMN public.milling_operation_costs.reversed_at IS
  'Set when the milling operation is reversed together with its stock movement, journal entries, and custody ledger mirror.';

-- الإعداد التشغيلي الافتراضي لمنشأة جديدة: تكاليف مفعّلة + حساب تلقائي بمعدل 0.700 ل/كيس
UPDATE public.company_settings
   SET milling_costs_enabled = true,
       milling_fuel_auto_calculate = true,
       milling_fuel_rate_per_bag = 0.700
 WHERE id = 1
   AND NOT EXISTS (SELECT 1 FROM public.milling_operation_costs LIMIT 1);

COMMIT;
