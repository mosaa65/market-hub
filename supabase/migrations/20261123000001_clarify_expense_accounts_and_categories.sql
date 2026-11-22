BEGIN;

-- 5211 is for operating labor that cannot be assigned to one production run.
-- Batch-specific production labor remains under 5251.
UPDATE public.accounts
   SET name_ar = 'أجور تشغيلية عامة',
       notes = 'أجور لا يمكن تخصيصها وقياسها لتشغيلة إنتاج واحدة؛ تُسجل مصروف فترة.'
 WHERE code = '5211'
   AND account_type::text = 'EXPENSE';

-- Keep the expense category and its ledger account label consistent.
UPDATE public.accounts
   SET name_ar = 'كهرباء ومياه',
       notes = 'فواتير الكهرباء والمياه والمرافق المشتركة؛ مصروف فترة لا يوزع على تشغيلات قصيرة.'
 WHERE code = '5311'
   AND account_type::text = 'EXPENSE';

UPDATE public.accounts
   SET is_system = true,
       notes = 'حساب نظامي للترحيل والتسويات فقط؛ لا يستخدم لتسجيل مصروف يدوي.'
 WHERE code = '5911'
   AND account_type::text = 'EXPENSE';

-- 5911 is reserved for system postings; the catch-all UI item must use the
-- normal, postable general-expense account 5411 instead.
UPDATE public.expense_categories c
   SET name = 'مصروفات عمومية',
       name_ar = 'مصروفات عمومية',
       sort_order = 110,
       account_id = a.id,
       notes = 'مصروف عام متنوع غير مرتبط بتصنيف أكثر تحديدًا.'
  FROM public.accounts a
 WHERE c.name = 'مصروفات أخرى'
   AND c.account_id = (SELECT id FROM public.accounts WHERE code = '5911')
   AND a.code = '5411'
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active AND a.is_postable;

-- Give ordinary, non-batch labor a direct category in the expense form.
INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, notes)
SELECT 'أجور تشغيل عامة', 'أجور تشغيل عامة', 25, true, a.id,
       'أجور تشغيلية لا يمكن قياسها لتشغيلة إنتاج أو خدمة طحن محددة.'
  FROM public.accounts a
 WHERE a.code = '5211'
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active AND a.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       sort_order = EXCLUDED.sort_order,
       is_active = true,
       account_id = EXCLUDED.account_id,
       notes = EXCLUDED.notes;

-- Rename the generic salary category while preserving its account and history.
UPDATE public.expense_categories c
   SET name = 'رواتب إدارية', name_ar = 'رواتب إدارية'
  FROM public.accounts a
 WHERE c.name = 'رواتب وأجور'
   AND c.account_id = a.id
   AND a.code = '5221'
   AND NOT EXISTS (
     SELECT 1 FROM public.expense_categories existing
      WHERE existing.name = 'رواتب إدارية'
        AND existing.id <> c.id
   );

-- Enforce the same boundary in SQL so direct table writes cannot map manual
-- expense categories to accounts owned by another workflow.
CREATE OR REPLACE FUNCTION public.guard_expense_category_workflow_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_code text;
  v_scope text;
  v_account_name text;
BEGIN
  IF NEW.account_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT a.code::text, a.costing_scope, a.name_ar
    INTO v_code, v_scope, v_account_name
    FROM public.accounts a
   WHERE a.id = NEW.account_id;

  IF v_code IN ('5111', '5611', '5811', '5911', '5921') THEN
    RAISE EXCEPTION 'الحساب % مخصص لمسار نظام مستقل ولا يقبل تصنيف مصروف يدويًا', v_code
      USING ERRCODE = '23514';
  END IF;

  IF v_scope = 'MANUFACTURING'
     AND (v_code NOT IN ('5251', '5252', '5253')
       OR NEW.name IS DISTINCT FROM v_account_name
       OR NEW.name_ar IS DISTINCT FROM v_account_name) THEN
    RAISE EXCEPTION 'تصنيفات الإنتاج تُدار من حسابات الإنتاج ولا تقبل بنودًا مخصصة'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS expense_category_workflow_account_guard ON public.expense_categories;
CREATE TRIGGER expense_category_workflow_account_guard
BEFORE INSERT OR UPDATE OF account_id, name, name_ar ON public.expense_categories
FOR EACH ROW EXECUTE FUNCTION public.guard_expense_category_workflow_account();

COMMIT;
