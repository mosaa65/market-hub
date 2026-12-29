-- ============================================================================
--  20270101000010_fx_revaluation_hardening.sql
--  إصلاح C-3 (FX Revaluation):
--   1) منع تكرار إعادة التقييم النشطة لنفس (تاريخ، شركة).
--   2) أعمدة العكس (reversed_at / reversal_entry_id / reversed_by).
--   3) عمود reval_currency_code على journal_lines لربط تعديلات التقييم الأساسية
--      بالعملة الأجنبية الأصلية دون تشويه الرصيد الأجنبي (original_debit/credit).
-- ============================================================================

BEGIN;

ALTER TABLE public.fx_revaluations
  ADD COLUMN IF NOT EXISTS reversed_at       timestamptz,
  ADD COLUMN IF NOT EXISTS reversal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reversed_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- تنظيف التكرارات قبل إنشاء الفهرس الفريد: نُبقي الأحدث (created_at ثم id) لكل (تاريخ، شركة) نشطة.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY revaluation_date,
                        coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid)
           ORDER BY created_at DESC, id DESC
         ) AS rn
  FROM public.fx_revaluations
  WHERE status IN ('DRAFT', 'POSTED')
)
UPDATE public.fx_revaluations f
   SET status = 'REVERSED',
       reversed_at = now()
  FROM ranked r
 WHERE f.id = r.id
   AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fx_revaluations_active_date_company
  ON public.fx_revaluations (
    revaluation_date,
    coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status IN ('DRAFT', 'POSTED');

ALTER TABLE public.journal_lines
  ADD COLUMN IF NOT EXISTS reval_currency_code char(3) REFERENCES public.currencies(code);

COMMENT ON COLUMN public.journal_lines.reval_currency_code IS
  'يُملأ فقط على سطور قيود إعادة التقييم (fx_revaluation) بالعملة الأجنبية المُعاد تقييمها حتى تُضمّن القيمة الأساسية المُعدَّلة في معاينات إعادة التقييم التالية دون مضاعفة الفرق.';

CREATE INDEX IF NOT EXISTS ix_journal_lines_reval_currency
  ON public.journal_lines (account_id, reval_currency_code)
  WHERE reval_currency_code IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
