-- العملات المتعددة — تفاصيل أقساط دفع فواتير المشتريات.
-- إضافة فقط وقابلة للتكرار؛ لا تغيّر المبلغ الأساسي الموجود في amount.
BEGIN;

ALTER TABLE public.payment_splits
  ADD COLUMN IF NOT EXISTS currency_code char(3) NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS exchange_rate numeric(24,10) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount numeric(18,2);

UPDATE public.payment_splits
   SET original_amount = COALESCE(original_amount, amount)
 WHERE original_amount IS NULL;

DO $checks$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'payment_splits_exchange_rate_positive'
  ) THEN
    ALTER TABLE public.payment_splits
      ADD CONSTRAINT payment_splits_exchange_rate_positive CHECK (exchange_rate > 0);
  END IF;
END;
$checks$;

CREATE INDEX IF NOT EXISTS ix_payment_splits_currency
  ON public.payment_splits (currency_code, created_at);

COMMENT ON COLUMN public.payment_splits.amount IS
  'القيمة بالعملة الأساسية المستخدمة في التسوية والقيد.';
COMMENT ON COLUMN public.payment_splits.original_amount IS
  'المبلغ المدخل بعملة currency_code وقت إنشاء القسط.';
COMMENT ON COLUMN public.payment_splits.exchange_rate IS
  'السعر المثبت وقت إنشاء القسط: وحدة من currency_code مقابل العملة الأساسية.';

COMMIT;
