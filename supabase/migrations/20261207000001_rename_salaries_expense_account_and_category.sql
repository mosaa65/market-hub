-- ============================================================================
-- 20261207000001_rename_salaries_expense_account_and_category.sql
-- تعديل مسمى حساب وتصنيف المصروف «رواتب إدارية» إلى «رواتب»
-- ============================================================================

BEGIN;

-- 1. تعديل مسمى الحساب المحاسبي 5221
UPDATE public.accounts
   SET name = 'رواتب',
       name_ar = 'رواتب'
 WHERE code = '5221'
    OR (name_ar = 'رواتب إدارية' AND account_type::text = 'EXPENSE');

-- 2. تعديل مسمى تصنيف المصروفات
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.expense_categories WHERE name = 'رواتب') THEN
    UPDATE public.expenses
       SET category_id = (SELECT id FROM public.expense_categories WHERE name = 'رواتب' LIMIT 1)
     WHERE category_id IN (SELECT id FROM public.expense_categories WHERE name IN ('رواتب إدارية', 'رواتب ادارية'));

    DELETE FROM public.expense_categories WHERE name IN ('رواتب إدارية', 'رواتب ادارية');
  ELSE
    UPDATE public.expense_categories
       SET name = 'رواتب',
           name_ar = 'رواتب'
     WHERE name IN ('رواتب إدارية', 'رواتب ادارية');
  END IF;
END $$;

COMMIT;
