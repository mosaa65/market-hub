-- ============================================================================
--  20261231000043_opening_balance_currency.sql
--  M4 — الأرصدة الافتتاحية للخزينة متعددة العملات (خطة 2026-12-24) — موسى العواضي
-- ----------------------------------------------------------------------------
--  1) أعمدة currency_code / exchange_rate / original_amount على
--     opening_balance_lines — لتمثيل صندوق يبدأ بعدة عملات
--     (مثال: 2,000$ + 5,000,000 ريال على الصندوق نفسه).
--  2) عملة السطر النقدي إلزامية عند وجود وعاء (حارس الخدمة يفرضها أولاً؛
--     هذا القيد طبقة أخيرة على مستوى القاعدة).
--  3) منع تكرار الافتتاحي لنفس (الوعاء، العملة) داخل نفس المستند (M9 بالتقرير).
--  4) FK عملة إلى currencies بعد رفض القيم اليتيمة (نفس دلالات M1 — لا تخمين).
-- ============================================================================

BEGIN;

ALTER TABLE public.opening_balance_lines
  ADD COLUMN IF NOT EXISTS currency_code   char(3),
  ADD COLUMN IF NOT EXISTS exchange_rate   numeric(18,10),
  ADD COLUMN IF NOT EXISTS original_amount numeric(24,9);

COMMENT ON COLUMN public.opening_balance_lines.currency_code IS
  'M4: عملة سطر الافتتاحي النقدي — إلزامية لسطور CASH/BANK ذات وعاء، NULL لغيرها.';
COMMENT ON COLUMN public.opening_balance_lines.exchange_rate IS
  'M4: سعر الصرف المجمّد إلى العملة الأساسية (1 للأساسية).';
COMMENT ON COLUMN public.opening_balance_lines.original_amount IS
  'M4: المبلغ الأصلي بعملة السطر قبل التحويل للأساسية.';

-- منع قيم يتيمة ثم FK (رفض — لا تخمين — راجع فحص M0 رقم 6)
DO $$
DECLARE
  bad bigint;
BEGIN
  SELECT count(*) INTO bad FROM public.opening_balance_lines o
   WHERE o.currency_code IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.currencies c WHERE c.code = o.currency_code);
  IF bad > 0 THEN
    RAISE EXCEPTION 'M4: % قيمة عملة يتيمة في opening_balance_lines — صححها صراحةً أولاً', bad;
  END IF;
END $$;

DO $$
BEGIN
  ALTER TABLE public.opening_balance_lines
    ADD CONSTRAINT opening_balance_lines_currency_code_fkey
    FOREIGN KEY (currency_code) REFERENCES public.currencies(code);
EXCEPTION WHEN duplicate_object THEN
  RAISE NOTICE 'currency FK on opening_balance_lines already exists';
END $$;

-- منع تكرار الافتتاحي لنفس (المستند، الوعاء، العملة) — حماية الترحيل المزدوج
CREATE UNIQUE INDEX IF NOT EXISTS uq_opening_balance_vessel_currency
  ON public.opening_balance_lines (document_id, coalesce(cashbox_id::text, bank_account_id::text), currency_code)
  WHERE cashbox_id IS NOT NULL OR bank_account_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
