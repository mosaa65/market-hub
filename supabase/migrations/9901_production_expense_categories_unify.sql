-- ============================================================================
-- 9901_production_expense_categories_unify.sql — توحيد تصنيفات الإنتاج مع دليل الحسابات
-- ============================================================================
-- المشكلة الأصلية:
--   1. بذرة 10_production_expense_defaults.sql أدرجت 5 تصنيفات عربية و5
--      إنجليزية مترادفة → ظهرت التصنيفات مكررة في القوائم.
--   2. أسماء التصنيفات كانت مصنوعة يدوياً («أجور عمالة الإنتاج المباشرة»)
--      بينما دليل الحسابات مسمي رسمياً («أجور العمالة المباشرة» 5211،
--      «كهرباء ووقود» 5311 ...) — والتصنيف يجب أن يُشتق من دليل الحسابات.
-- الحل هنا:
--   أ) دمج كل صف إنجليزي في صفه العربي المرادف: نقل الربط (account_id,
--      production_cost_eligible) من الإنجليزي إلى العربي ثم تعطيل الإنجليزي.
--   ب) محاذاة الاسم العربي للتصنيف الإنتاجي مع اسم حسابه في دليل الحسابات
--      (التصنيف يُشتق من الحساب لا العكس)، مع الاحتفاظ بتمييز «حصة الإنتاج»
--      لأن تصنيف الإيجار الإنتاجي جزئيٌّ من حساب عام 5313.
--   ج) إعادة توجيه أسطر المصروفات القديمة المرتبطة بالصفوف المعطلة إلى الصف
--      الموحّد حتى لا تُفقد تاريخ الحركات (لا حذف بيانات).
-- Idempotent: قابلة للتشغيل المتكرر بأمان.
-- ============================================================================

BEGIN;

-- ── خريطة الدمج: الصف الإنجليزي → الصف العربي الموحّد، وكود الحساب المرجعي ──
-- (name_ar موحّد في كلا الصفين، لذلك الدمج على name_ar + حساب الإنتاج 5211/5311/…)
CREATE TEMP TABLE _prod_cat_merge (eng text, arb text, account_code text) ON COMMIT DROP;
INSERT INTO _prod_cat_merge VALUES
  ('Production direct labour',                        'أجور عمالة الإنتاج المباشرة', '5211'),
  ('Production energy and fuel',                      'طاقة ووقود الإنتاج',          '5311'),
  ('Production packaging consumed',                   'تعبئة مستهلكة للإنتاج (غير مخزنية)', '5316'),
  ('Production facility rent allocation',             'حصة الإنتاج من إيجار المنشأة', '5313'),
  ('Production equipment maintenance allocation',     'حصة الإنتاج من صيانة المعدات', '5314');

-- 1) إن لم يوجد الصف العربي الموحّد أصلًا، أنشئه من الصف الإنجليزي (يحفظ الحساب).
INSERT INTO public.expense_categories (name, name_ar, sort_order, is_active, account_id, production_cost_eligible, notes)
SELECT m.arb, m.arb, c.sort_order, true, c.account_id, true, c.notes
  FROM _prod_cat_merge m
  JOIN public.expense_categories c ON c.name = m.eng
 WHERE c.account_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.expense_categories x WHERE x.name = m.arb);

-- 2) محاذاة الحساب من دليل الحسابات (الكود هو مصدر الحقيقة) واعتماد الصف العربي.
UPDATE public.expense_categories c
   SET account_id = a.id,
       production_cost_eligible = true,
       is_active = true,
       notes = COALESCE(NULLIF(c.notes, ''), src.notes)
  FROM _prod_cat_merge m
  JOIN public.accounts a ON a.code = m.account_code AND a.account_type::text = 'EXPENSE'
  JOIN public.expense_categories src ON src.name = m.eng
 WHERE c.name = m.arb;

-- 3) إعادة توجيه أسطر المصروفات من الصف الإنجليزي المعطل إلى العربي الموحّد.
UPDATE public.expense_lines l
   SET category_id = arb.id
  FROM _prod_cat_merge m
  JOIN public.expense_categories eng ON eng.name = m.eng
  JOIN public.expense_categories arb ON arb.name = m.arb
 WHERE l.category_id = eng.id
   AND arb.id <> eng.id;

-- 4) تعطيل الصفوف الإنجليزية بعد إخلاء الإشارة إليها (لا حذف — مرجع تاريخي).
UPDATE public.expense_categories c
   SET is_active = false,
       production_cost_eligible = false
  FROM _prod_cat_merge m
 WHERE c.name = m.eng;

-- 5) أي تصنيف عربي بنفس الاسم لكن حسابه NULL → اربطه بالكود من دليل الحسابات.
UPDATE public.expense_categories c
   SET account_id = a.id, production_cost_eligible = true, is_active = true
  FROM _prod_cat_merge m
  JOIN public.accounts a ON a.code = m.account_code AND a.account_type::text = 'EXPENSE'
 WHERE c.name = m.arb AND c.account_id IS NULL;

-- ── التحقق ──────────────────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_bad text[];
BEGIN
  -- لا تصنيف إنجليزي معطل يبقى مرتبطاً بأسطر نشطة
  SELECT array_agg(DISTINCT c.name) INTO v_bad
    FROM _prod_cat_merge m
    JOIN public.expense_categories c ON c.name = m.eng
    JOIN public.expense_lines l ON l.category_id = c.id;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'أسطر مصروف ما زالت مرتبطة بتصنيفات الإنتاج الإنجليزية المعطلة: %', array_to_string(v_bad, ', ');
  END IF;

  -- كل تصنيف عربي موحّد يجب أن يكون نشطاً ومؤهلاً ومرتبطاً بحسابه في الدليل
  SELECT array_agg(m.arb) INTO v_bad
    FROM _prod_cat_merge m
    JOIN public.expense_categories c ON c.name = m.arb
    LEFT JOIN public.accounts a ON a.id = c.account_id
   WHERE NOT c.is_active OR NOT c.production_cost_eligible OR a.id IS NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'تصنيفات الإنتاج الموحدة غير مكتملة الربط بالدليل: %', array_to_string(v_bad, ', ');
  END IF;
END;
$verify$;

COMMIT;
