-- ============================================================================
--  20270103000003_fx_revaluation_auto_reversal.sql
--  إصلاح A1 / A2 / A6 / D1 (مراجعة فروقات العملات 2027-01-02):
--  كل إعادة تقييم بتاريخ T يُنشأ معها قيد عكس تلقائي بتاريخ T+1، فيبقى الفرق
--  المحقق عند السداد محسوباً من سعر المستند الأصلي دون ازدواج مع غير المحقق،
--  ولا يتبقى رصيد أساسي معلّق في ذمم العملاء أو الموردين.
--  الأعمدة إضافية؛ إعادات التقييم القديمة تبقى بلا عكس تلقائي (NULL).
-- ============================================================================

BEGIN;

ALTER TABLE public.fx_revaluations
  ADD COLUMN IF NOT EXISTS auto_reversal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS auto_reversal_date date;

COMMENT ON COLUMN public.fx_revaluations.auto_reversal_entry_id IS
  'قيد العكس التلقائي لإعادة التقييم بتاريخ auto_reversal_date (اليوم التالي لتاريخ التقييم).';
COMMENT ON COLUMN public.fx_revaluations.auto_reversal_date IS
  'تاريخ العكس التلقائي = revaluation_date + 1. NULL لإعادات التقييم السابقة لهذه السياسة.';

CREATE INDEX IF NOT EXISTS ix_fx_revaluations_company_date_status
  ON public.fx_revaluations (
    coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid),
    revaluation_date DESC
  )
  WHERE status = 'POSTED';

NOTIFY pgrst, 'reload schema';
COMMIT;
