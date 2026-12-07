-- ============================================================================
-- 20261207000001_rename_salaries_expense_account_and_category.sql
-- تعديل مسمى حساب وتصنيف المصروف «رواتب إدارية» إلى «رواتب»
-- ============================================================================

BEGIN;

-- 1. تعديل مسمى الحساب المحاسبي 5221 (جدول accounts يحتوي على عمود name_ar فقط)
UPDATE public.accounts
   SET name_ar = 'رواتب'
 WHERE code = '5221'
    OR (name_ar IN ('رواتب إدارية', 'رواتب ادارية') AND account_type::text = 'EXPENSE');

-- 2. تعديل مسمى تصنيف المصروفات (جدول expense_categories يحتوي على name و name_ar)
DO $$
DECLARE
  v_target_id uuid;
BEGIN
  SELECT id INTO v_target_id
    FROM public.expense_categories
   WHERE name = 'رواتب' OR name_ar = 'رواتب'
   LIMIT 1;

  IF v_target_id IS NOT NULL THEN
    UPDATE public.expenses
       SET category_id = v_target_id
     WHERE category_id IN (
       SELECT id FROM public.expense_categories
        WHERE (name IN ('رواتب إدارية', 'رواتب ادارية') OR name_ar IN ('رواتب إدارية', 'رواتب ادارية'))
          AND id <> v_target_id
     );

    DELETE FROM public.expense_categories
     WHERE (name IN ('رواتب إدارية', 'رواتب ادارية') OR name_ar IN ('رواتب إدارية', 'رواتب ادارية'))
       AND id <> v_target_id;
  ELSE
    UPDATE public.expense_categories
       SET name = 'رواتب',
           name_ar = 'رواتب'
     WHERE name IN ('رواتب إدارية', 'رواتب ادارية')
        OR name_ar IN ('رواتب إدارية', 'رواتب ادارية');
  END IF;
END $$;

COMMIT;
