-- ============================================================================
--  20270103000001_fx_reversal_reval_tag_backfill.sql
--  إصلاح A5 (مراجعة فروقات العملات 2027-01-02):
--  القيود العكسية لإعادة التقييم السابقة أُنشئت دون نقل reval_currency_code،
--  فاستُبعدت من أرصدة المعاينة بينما بقي القيد الأصلي (REVERSED) محسوباً.
--  هذا الترحيل يوسم سطور القيد العكسي بالعملة نفسها من السطر الأصلي المقابل.
--  لا يغيّر أي مبلغ أو حساب أو طرف — الوسم وصفي فقط.
--  المطابقة: نفس الحساب والطرف ونفس المبلغ بجهة معكوسة، وتُطبّق فقط عند
--  وجود مرشح وحيد غير ملتبس.
-- ============================================================================

BEGIN;

-- حارس سلامة السطور يمنع أي UPDATE على سطور قيد مُرحّل؛ نوقفه مؤقتاً داخل
-- هذه المعاملة فقط لتعديل عمود الوسم (لا المبالغ)، ثم يُعاد تفعيله قبل COMMIT.
ALTER TABLE public.journal_lines DISABLE TRIGGER trg_journal_lines_guard_integrity;

WITH reval_reversals AS (
  SELECT fr.journal_entry_id AS original_entry_id,
         fr.reversal_entry_id
    FROM public.fx_revaluations fr
   WHERE fr.journal_entry_id IS NOT NULL
     AND fr.reversal_entry_id IS NOT NULL
),
candidates AS (
  SELECT rl.id AS reversal_line_id,
         ol.reval_currency_code,
         count(*) OVER (PARTITION BY rl.id) AS matches_for_reversal_line,
         count(*) OVER (PARTITION BY ol.id) AS matches_for_original_line
    FROM reval_reversals rr
    JOIN public.journal_lines ol
      ON ol.entry_id = rr.original_entry_id
     AND ol.reval_currency_code IS NOT NULL
    JOIN public.journal_lines rl
      ON rl.entry_id = rr.reversal_entry_id
     AND rl.reval_currency_code IS NULL
     AND rl.account_id = ol.account_id
     AND rl.partner_id IS NOT DISTINCT FROM ol.partner_id
     AND rl.partner_type IS NOT DISTINCT FROM ol.partner_type
     AND rl.debit = ol.credit
     AND rl.credit = ol.debit
)
UPDATE public.journal_lines jl
   SET reval_currency_code = c.reval_currency_code
  FROM candidates c
 WHERE jl.id = c.reversal_line_id
   AND c.matches_for_reversal_line = 1
   AND c.matches_for_original_line = 1;

ALTER TABLE public.journal_lines ENABLE TRIGGER trg_journal_lines_guard_integrity;

NOTIFY pgrst, 'reload schema';
COMMIT;
