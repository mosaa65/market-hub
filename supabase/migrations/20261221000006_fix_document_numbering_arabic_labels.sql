BEGIN;

-- Repair mojibake in Arabic document-numbering labels.
-- UTF-8 hex literals prevent PowerShell/psql encoding from corrupting the Arabic text.
UPDATE public.document_numbering
SET label_ar = seed.label_ar
FROM (
  VALUES
    ('hr_advance', convert_from(decode('d8b3d986d8af20d8b3d8add8a8202f20d8b3d984d981d8a920d985d98620d8a7d984d8b1d8a7d8aad8a8','hex'),'UTF8')),
    ('hr_bonus', convert_from(decode('d8b3d986d8af20d985d983d8a7d981d8a3d8a920d985d988d8b8d981','hex'),'UTF8')),
    ('hr_deduction', convert_from(decode('d8b3d986d8af20d8aed8b5d98520d985d98620d8a7d984d8b1d8a7d8aad8a8','hex'),'UTF8')),
    ('hr_loan', convert_from(decode('d8b3d986d8af20d982d8b1d8b620d985d988d8b8d981','hex'),'UTF8')),
    ('hr_payroll_payment', convert_from(decode('d8b3d986d8af20d8afd981d8b9d8a920d8b1d988d8a7d8aad8a8','hex'),'UTF8')),
    ('hr_salary_payment', convert_from(decode('d8b3d986d8af20d8b5d8b1d98120d8b1d8a7d8aad8a8','hex'),'UTF8')),
    ('owner_drawing', convert_from(decode('d8b3d986d8af20d985d8b3d8add988d8a8d8a7d8aa20d8a7d984d985d8a7d984d983','hex'),'UTF8')),
    ('treasury_transfer', convert_from(decode('d8b3d986d8af20d8aad8add988d98ad98420d985d8a7d984d98a','hex'),'UTF8'))
) AS seed(document_type, label_ar)
WHERE public.document_numbering.document_type = seed.document_type
  AND public.document_numbering.scope = 'global';

DO $verify$
DECLARE
  v_bad text[];
BEGIN
  SELECT array_agg(document_type)
    INTO v_bad
  FROM public.document_numbering
  WHERE document_type IN (
    'hr_advance','hr_bonus','hr_deduction','hr_loan','hr_payroll_payment',
    'hr_salary_payment','owner_drawing','treasury_transfer'
  )
    AND (
      label_ar LIKE '%ط%' OR label_ar LIKE '%ظ%' OR label_ar LIKE '%?%'
    );

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Document numbering Arabic labels are still invalid for: %', array_to_string(v_bad, ', ');
  END IF;
END;
$verify$;

COMMIT;
NOTIFY pgrst, 'reload schema';
