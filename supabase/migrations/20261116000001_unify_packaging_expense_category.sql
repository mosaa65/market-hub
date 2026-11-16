-- ============================================================================
-- 20261116000001_unify_packaging_expense_category.sql
-- حذف وتصفية كافة التصنيفات الإنجليزية والقديمة المفترضة وتوحيدها بالدليل العربي
-- ============================================================================
BEGIN;

DO $$
DECLARE
  v_rec record;
BEGIN
  -- 1) إعادة توجيه أي حركات كانت مرتبطة بتصنيفات إنجليزية أو قديمة إلى نظيرتها العربية الرسمية
  CREATE TEMP TABLE _cat_remap (legacy_name text, canonical_name text) ON COMMIT DROP;
  INSERT INTO _cat_remap VALUES
    ('Rent',                                        'إيجارات'),
    ('Salaries',                                    'رواتب وأجور'),
    ('Utilities',                                   'كهرباء ومياه'),
    ('Transport',                                   'مواصلات ونقل'),
    ('Maintenance',                                 'صيانة وإصلاح'),
    ('Packaging',                                   'مواد تعبئة وتغليف'),
    ('تعبئة وتغليف',                                'مواد تعبئة وتغليف'),
    ('تعبئة مستهلكة للإنتاج (غير مخزنية)',          'مواد تعبئة وتغليف'),
    ('Production packaging consumed',               'مواد تعبئة وتغليف'),
    ('Internet',                                    'اتصالات وإنترنت'),
    ('Office',                                      'مصروفات مكتبية'),
    ('Marketing',                                   'تسويق وإعلان'),
    ('Professional',                                'أتعاب مهنية'),
    ('Other',                                       'مصروفات أخرى'),
    ('Production direct labour',                    'أجور عمالة الإنتاج المباشرة'),
    ('Production energy and fuel',                  'طاقة ووقود الإنتاج'),
    ('Production facility rent allocation',         'حصة الإنتاج من إيجار المنشأة'),
    ('Production equipment maintenance allocation', 'حصة الإنتاج من صيانة المعدات');

  FOR v_rec IN (
    SELECT leg.id AS old_id, can.id AS new_id, m.legacy_name, m.canonical_name
      FROM _cat_remap m
      JOIN public.expense_categories leg ON leg.name = m.legacy_name
      JOIN public.expense_categories can ON can.name = m.canonical_name
     WHERE leg.id <> can.id
  ) LOOP
    -- نقل أسطر المصروفات
    UPDATE public.expense_lines SET category_id = v_rec.new_id WHERE category_id = v_rec.old_id;
    -- نقل أسطر المصروفات القديمة إن وجدت
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'expenses') THEN
      EXECUTE 'UPDATE public.expenses SET category_id = $1 WHERE category_id = $2' USING v_rec.new_id, v_rec.old_id;
    END IF;
  END LOOP;

  -- 2) تنظيف البيان في أسطر المصروفات
  UPDATE public.expense_lines
     SET description = 'مواد تعبئة وتغليف'
   WHERE description = 'تعبئة مستهلكة للإنتاج (غير مخزنية)';

  -- 3) حذف كافة التصنيفات الإنجليزية والقديمة المفترضة نهائياً من قاعدة البيانات
  DELETE FROM public.expense_categories
   WHERE name IN (
     'Rent', 'Salaries', 'Utilities', 'Transport', 'Maintenance', 'Packaging',
     'Internet', 'Office', 'Marketing', 'Professional', 'Other',
     'Production direct labour', 'Production energy and fuel', 'Production packaging consumed',
     'Production facility rent allocation', 'Production equipment maintenance allocation',
     'تعبئة مستهلكة للإنتاج (غير مخزنية)', 'تعبئة وتغليف'
   )
   OR name ~ '^[A-Za-z]';

  -- 4) التأكد من أن التصنيفات الرسمية المتبقية مفعلة ومربوطة بحساباتها
  UPDATE public.expense_categories
     SET is_active = true
   WHERE name IN (
     'إيجارات', 'رواتب وأجور', 'كهرباء ومياه', 'مواصلات ونقل', 'صيانة وإصلاح',
     'مواد تعبئة وتغليف', 'اتصالات وإنترنت', 'مصروفات مكتبية', 'تسويق وإعلان',
     'أتعاب مهنية', 'مصروفات أخرى', 'أجور عمالة الإنتاج المباشرة', 'طاقة ووقود الإنتاج',
     'حصة الإنتاج من إيجار المنشأة', 'حصة الإنتاج من صيانة المعدات'
   );

END $$;

COMMIT;
