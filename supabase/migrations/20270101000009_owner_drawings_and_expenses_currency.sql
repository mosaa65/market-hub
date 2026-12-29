-- ============================================================================
--  20270101000009_owner_drawings_and_expenses_currency.sql
--  H-5 (مسحوبات المالك) + H-3 (المصروفات) + H-6 (الرواتب):
--   إضافات فقط، قابلة للتكرار، مع الحفاظ على التوافق الخلفي للسجلات القائمة.
-- ============================================================================

BEGIN;

-- ── 1) H-5: أعمدة العملة على owner_drawings ─────────────────────────────────
ALTER TABLE public.owner_drawings
  ADD COLUMN IF NOT EXISTS currency_code      char(3) REFERENCES public.currencies(code),
  ADD COLUMN IF NOT EXISTS exchange_rate      numeric(24,10) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount    numeric(18,4),
  ADD COLUMN IF NOT EXISTS base_currency_code char(3) REFERENCES public.currencies(code);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'owner_drawings_exchange_rate_pos'
      AND conrelid = 'public.owner_drawings'::regclass
  ) THEN
    ALTER TABLE public.owner_drawings
      ADD CONSTRAINT owner_drawings_exchange_rate_pos
      CHECK (exchange_rate IS NULL OR exchange_rate > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'owner_drawings_original_amount_pos'
      AND conrelid = 'public.owner_drawings'::regclass
  ) THEN
    ALTER TABLE public.owner_drawings
      ADD CONSTRAINT owner_drawings_original_amount_pos
      CHECK (original_amount IS NULL OR original_amount > 0);
  END IF;
END $$;

COMMENT ON COLUMN public.owner_drawings.currency_code IS
  'عملة صرف المسحوبات (ISO 4217). amount دائماً بالعملة الأساسية.';
COMMENT ON COLUMN public.owner_drawings.exchange_rate IS
  'سعر الصرف المجمّد لحظة السحب: 1 من currency_code = exchange_rate من base_currency_code.';
COMMENT ON COLUMN public.owner_drawings.original_amount IS
  'مبلغ السحب الأصلي بعملة الوعاء قبل التحويل إلى الأساسية.';

-- ── 2) H-3: أعمدة المبلغ الأصلي على expense_entries (العملة/السعر موجودان من 000008) ─
ALTER TABLE public.expense_entries
  ADD COLUMN IF NOT EXISTS original_total numeric(18,2),
  ADD COLUMN IF NOT EXISTS original_tax   numeric(18,2);

COMMENT ON COLUMN public.expense_entries.original_total IS
  'إجمالي المصروف بعملته الأصلية (total_amount بالعملة الأساسية).';
COMMENT ON COLUMN public.expense_entries.original_tax IS
  'ضريبة المصروف بعملتها الأصلية.';

-- ── 3) H-6: أعمدة العملة على تشغيلات ومدفوعات الرواتب ──────────────────────
ALTER TABLE public.hr_payroll_runs
  ADD COLUMN IF NOT EXISTS currency_code      char(3) REFERENCES public.currencies(code),
  ADD COLUMN IF NOT EXISTS exchange_rate      numeric(24,10) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS base_currency_code char(3) REFERENCES public.currencies(code);

ALTER TABLE public.hr_payroll_payments
  ADD COLUMN IF NOT EXISTS currency_code      char(3) REFERENCES public.currencies(code),
  ADD COLUMN IF NOT EXISTS exchange_rate      numeric(24,10) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount    numeric(18,2),
  ADD COLUMN IF NOT EXISTS base_currency_code char(3) REFERENCES public.currencies(code);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'hr_payroll_runs_fx_rate_pos'
      AND conrelid = 'public.hr_payroll_runs'::regclass
  ) THEN
    ALTER TABLE public.hr_payroll_runs
      ADD CONSTRAINT hr_payroll_runs_fx_rate_pos
      CHECK (exchange_rate IS NULL OR exchange_rate > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'hr_payroll_payments_fx_rate_pos'
      AND conrelid = 'public.hr_payroll_payments'::regclass
  ) THEN
    ALTER TABLE public.hr_payroll_payments
      ADD CONSTRAINT hr_payroll_payments_fx_rate_pos
      CHECK (exchange_rate IS NULL OR exchange_rate > 0);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
