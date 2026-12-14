-- ============================================================================
-- 20261217000001_purchase_return_landed_cost_policy.sql
-- قرارات الإدارة على خطة إصلاح تكاليف المشتريات (2026-12-14):
--   1) مرتجع مشتريات من فاتورة عليها تكاليف إضافية: المستخدم يختار
--      «خسارة علينا» (COMPANY_LOSS) أو «على المورد» (SUPPLIER).
--   2) إلغاء طريقة التوزيع «حسب الوزن» (BY_WEIGHT). «اليدوي» (MANUAL) يبقى.
--   3) حسابا 5112 و5113 لفروق تكلفة المرتجعات والتكاليف غير المستردة.
-- ============================================================================

BEGIN;

-- ── 1) الحسابات ────────────────────────────────────────────────────────────
INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT v.code, v.name_ar, 'EXPENSE', p.id, true, true, false, v.notes
FROM (VALUES
  ('5112', 'فروق تقييم المخزون',
   'فرق بين قيمة المخزون في الأستاذ العام ودفتر طبقات التكلفة: فرق المتوسط عند مرتجع المشتريات، وتسويات المطابقة غير الجوهرية.'),
  ('5113', 'تكاليف شراء غير مستردة على المرتجعات',
   'الجزء المرسمل من الشحن والجمارك وغيرها على بضاعة أُرجعت للمورد واختير تحمّله «خسارة علينا».')
) AS v(code, name_ar, notes)
JOIN public.accounts p ON p.code = '5100'
ON CONFLICT (code) DO NOTHING;

-- ── 2) سياسة التكاليف الإضافية على مرتجع المشتريات ──────────────────────────
ALTER TABLE public.purchase_returns
  ADD COLUMN IF NOT EXISTS landed_cost_treatment text,
  ADD COLUMN IF NOT EXISTS landed_cost_amount numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS landed_cost_charged numeric(14,2) NOT NULL DEFAULT 0;

ALTER TABLE public.purchase_returns
  DROP CONSTRAINT IF EXISTS purchase_returns_landed_cost_treatment_check;
ALTER TABLE public.purchase_returns
  ADD CONSTRAINT purchase_returns_landed_cost_treatment_check CHECK (
    (landed_cost_treatment IS NULL AND landed_cost_amount = 0 AND landed_cost_charged = 0)
    OR (landed_cost_treatment = 'COMPANY_LOSS' AND landed_cost_amount >= 0 AND landed_cost_charged = 0)
    OR (landed_cost_treatment = 'SUPPLIER' AND landed_cost_amount >= 0
        AND abs(landed_cost_charged - landed_cost_amount) <= 0.01)
  );

COMMENT ON COLUMN public.purchase_returns.landed_cost_treatment IS
  'COMPANY_LOSS = الجزء المرسمل من التكاليف الإضافية على البضاعة المرتجعة يُقيَّد مصروفاً على 5113؛ SUPPLIER = يُضاف إلى مطالبة المورد.';
COMMENT ON COLUMN public.purchase_returns.landed_cost_amount IS
  'نصيب الكميات المرتجعة من التكاليف الإضافية المرسملة في سطور الفاتورة (allocated_additional_cost).';
COMMENT ON COLUMN public.purchase_returns.landed_cost_charged IS
  'ما حُمِّل على المورد من التكاليف الإضافية، وهو جزء من total.';

ALTER TABLE public.purchase_return_items
  ADD COLUMN IF NOT EXISTS landed_cost_amount numeric(14,2) NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.purchase_return_items.landed_cost_amount IS
  'نصيب الكمية المرتجعة في هذا السطر من التكاليف الإضافية المرسملة.';

-- ── 3) إلغاء BY_WEIGHT ─────────────────────────────────────────────────────
-- الباكند كان ينفّذه أصلاً كـ BY_VALUE، فتحويل السجلات القديمة يطابق ما حدث فعلاً.
UPDATE public.landed_cost_types
   SET default_split_method = 'BY_VALUE'
 WHERE default_split_method = 'BY_WEIGHT';

UPDATE public.landed_cost_vouchers
   SET split_method = 'BY_VALUE',
       updated_at = now()
 WHERE split_method = 'BY_WEIGHT';

ALTER TABLE public.landed_cost_types
  DROP CONSTRAINT IF EXISTS landed_cost_types_split_method_check;
ALTER TABLE public.landed_cost_types
  ADD CONSTRAINT landed_cost_types_split_method_check CHECK (
    default_split_method IN ('BY_VALUE', 'BY_QUANTITY', 'MANUAL')
  );

ALTER TABLE public.landed_cost_vouchers
  DROP CONSTRAINT IF EXISTS landed_cost_vouchers_split_method_check;
ALTER TABLE public.landed_cost_vouchers
  ADD CONSTRAINT landed_cost_vouchers_split_method_check CHECK (
    split_method IN ('BY_VALUE', 'BY_QUANTITY', 'MANUAL')
  );

COMMIT;
