-- ============================================================================
-- 20270101000005_owner_drawings_overdraft.sql
-- السحب بالسالب لمسحوبات المالك
-- ----------------------------------------------------------------------------
--   • المالك يستطيع تسجيل سحب من أي وعاء (صندوق / بنك / محفظة) حتى لو لم
--     يكفِ رصيده؛ يصبح رصيد الوعاء سالبًا (مكشوفًا) في الأستاذ العام.
--   • أي إيداع لاحق في الوعاء يغطي العجز أولًا تلقائيًا (لأن الرصيد سالب)،
--     ويظهر ذلك في كشف الوعاء والخزينة: «منها X غطّت العجز السابق».
--   • يُوثَّق على سند السحب نفسه: الرصيد قبل السحب ومقدار التجاوز.
--   هذا الترحيل يضيف عمودَي التوثيق فقط؛ منطق السماح في خادم NestJS.
-- ============================================================================
BEGIN;

ALTER TABLE public.owner_drawings
  ADD COLUMN IF NOT EXISTS balance_before   numeric(18,4),
  ADD COLUMN IF NOT EXISTS overdraft_amount numeric(18,4) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'owner_drawings_overdraft_nonnegative'
  ) THEN
    ALTER TABLE public.owner_drawings
      ADD CONSTRAINT owner_drawings_overdraft_nonnegative
      CHECK (overdraft_amount >= 0 AND overdraft_amount <= amount);
  END IF;
END $$;

COMMENT ON COLUMN public.owner_drawings.balance_before IS
  'رصيد الوعاء بالعملة الأساسية لحظة السحب (قبل خصم السحب).';
COMMENT ON COLUMN public.owner_drawings.overdraft_amount IS
  'الجزء من السحب الذي تجاوز رصيد الوعاء (سحب بالسالب)؛ يُغطّى من أول إيداع لاحق.';

NOTIFY pgrst, 'reload schema';
COMMIT;
