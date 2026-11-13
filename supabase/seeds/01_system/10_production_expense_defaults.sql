-- ============================================================================
-- 10_production_expense_defaults.sql — إعدادات إنتاج افتراضية آمنة
-- ============================================================================
-- يضيف مركز إنتاج واحدًا وتصنيفات منفصلة للتكاليف التي قد تدخل في التحويل.
-- لا تُؤهل التصنيفات العامة مثل الرواتب والإيجار والنقل؛ لأنها قد تشمل الإدارة
-- أو البيع أو نقل المشتريات. كل تصنيف افتراضي هنا مخصص للإنتاج فقط، ولا يُرحّل
-- إلى المخزون إلا الجزء الفعلي الذي يخصصه المستخدم للتشغيلة.
-- المواد المخزنية (ومنها أكياس التعبئة الموجودة في المخزون) تُصرف كمدخل إنتاج،
-- ولا تسجل مرة أخرى كمصروف تعبئة.
-- ============================================================================

BEGIN;

INSERT INTO public.expense_cost_centers (code, name, name_ar, is_active)
SELECT 'PROD', 'Production', 'الإنتاج', true
WHERE NOT EXISTS (
  SELECT 1
    FROM public.expense_cost_centers cc
   WHERE upper(btrim(coalesce(cc.code, ''))) = 'PROD'
      OR lower(btrim(coalesce(cc.name, ''))) = 'production'
      OR lower(btrim(coalesce(cc.name_ar, ''))) IN ('الإنتاج', 'الانتاج')
);

-- قاعدة التسمية: اسم التصنيف يُشتق من دليل الحسابات نفسه
-- (public.accounts.name_ar عبر الكود) ولا تُخترع أسماء خارج الدليل:
--   5211 «أجور العمالة المباشرة» و 5311 «كهرباء ووقود» → تصنيفان باسم الحساب حرفيًا.
--   5316 «مواد تعبئة وتغليف» و 5314 «صيانة وإصلاح» → موجودان أصلًا في
--     05_expense_categories بنفس اسم الحساب، فيُكتفي بتأهيلهما للإنتاج.
--   5313 «إيجارات» → تخصيص جزئي؛ يبقى التصنيف العام غير مؤهل ويُنشأ
--     «حصة الإنتاج من الإيجارات» على الحساب نفسه.
-- (لا صفوف إنجليزية مكررة: الدمج التاريخي في
--  migrations/9901_production_expense_categories_unify.sql)
INSERT INTO public.expense_categories (
  name, name_ar, sort_order, is_active, account_id, production_cost_eligible, notes
)
SELECT a.name_ar, a.name_ar, v.sort_order, true, a.id, true, v.notes
  FROM (VALUES
    (
      '5211',
      120,
      'أجور تُحمَّل مباشرةً على تكلفة الإنتاج عبر تشغيلات المنشأة.'
    ),
    (
      '5311',
      130,
      'الجزء المستهلك في التشغيل فقط. وزّع الطاقة المشتركة على أساس موثق، ولا تحمل استخدام الإدارة أو البيع.'
    )
  ) AS v(account_code, sort_order, notes)
  JOIN public.accounts a
    ON a.code = v.account_code
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active
   AND a.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       sort_order = EXCLUDED.sort_order,
       is_active = true,
       account_id = EXCLUDED.account_id,
       production_cost_eligible = true,
       notes = EXCLUDED.notes;

-- تأهيل تصنيفات عامة موجودة أصلًا بنفس اسم حساب الدليل (بلا إنشاء مكرر).
UPDATE public.expense_categories c
   SET production_cost_eligible = true
  FROM public.accounts a
 WHERE a.code IN ('5316', '5314')
   AND a.account_type::text = 'EXPENSE'
   AND c.account_id = a.id
   AND c.name = a.name_ar;

-- حصة الإنتاج من الإيجارات (تخصيص جزئي لحساب 5313).
INSERT INTO public.expense_categories (
  name, name_ar, sort_order, is_active, account_id, production_cost_eligible, notes
)
SELECT 'حصة الإنتاج من الإيجارات', 'حصة الإنتاج من الإيجارات', 150, true, a.id, true,
       'لا تخصص إلا حصة الإنتاج وفق توزيع منتظم والطاقة العادية؛ يبقى الجزء غير المخصص مصروف فترة.'
  FROM public.accounts a
 WHERE a.code = '5313'
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active
   AND a.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       sort_order = EXCLUDED.sort_order,
       is_active = true,
       account_id = EXCLUDED.account_id,
       production_cost_eligible = true;

-- التصنيفات العامة الأخرى لا تصلح وحدها لإثبات أن التكلفة إنتاجية.
UPDATE public.expense_categories
   SET production_cost_eligible = false
 WHERE name IN (
   'إيجارات', 'رواتب وأجور', 'كهرباء ومياه', 'مواصلات ونقل', 'مصروفات مكتبية',
   'تسويق وإعلان', 'أتعاب مهنية', 'مصروفات أخرى',
   'Rent', 'Salaries', 'Utilities', 'Transport', 'Maintenance', 'Packaging',
   'Internet', 'Office', 'Marketing', 'Professional', 'Other'
 );

DO $verify$
DECLARE
  v_missing text[];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.expense_cost_centers
     WHERE is_active
       AND (upper(btrim(coalesce(code, ''))) = 'PROD'
         OR lower(btrim(coalesce(name, ''))) = 'production'
         OR lower(btrim(coalesce(name_ar, ''))) IN ('الإنتاج', 'الانتاج'))
  ) THEN
    RAISE EXCEPTION 'تعذر إعداد مركز تكلفة الإنتاج الافتراضي';
  END IF;

  SELECT array_agg(v.name)
    INTO v_missing
    FROM (VALUES
      ('أجور العمالة المباشرة'),
      ('كهرباء ووقود'),
      ('مواد تعبئة وتغليف'),
      ('صيانة وإصلاح'),
      ('حصة الإنتاج من الإيجارات')
    ) AS v(name)
    LEFT JOIN public.expense_categories c
      ON c.name = v.name
     AND c.is_active
     AND c.production_cost_eligible
     AND c.account_id IS NOT NULL
   WHERE c.id IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'إعداد تصنيفات تكلفة الإنتاج غير مكتمل: %', array_to_string(v_missing, ', ');
  END IF;
END;
$verify$;

COMMIT;
