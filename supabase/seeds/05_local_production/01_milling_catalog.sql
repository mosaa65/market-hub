-- Local Docker production milling catalog.
-- Curated from the milling sample product definitions without legacy cleanup,
-- customer/supplier rows, inventory balances, or demo transactions.
-- Safe to re-run: categories and products are inserted by business keys.

BEGIN;

-- ============================================================================
-- القسم 0 — تنظيف أصناف «بر مطحون أبيض» (أُلغيت حسب طلب المالك)
-- ============================================================================
-- تُحذف من القاعدة إن لم تُشَر في حركات (فواتير أو أمانات)، وتُعطَّل غير ذلك.
WITH obsolete AS (
  SELECT id FROM public.products
  WHERE name_ar LIKE 'كيس بر مطحون أبيض%'
     OR name_ar LIKE 'قطمة بر مطحون أبيض%'
     OR name_ar LIKE 'بر مطحون أبيض%'
), blocked AS (
  SELECT p.id FROM obsolete p
  WHERE EXISTS (SELECT 1 FROM public.sales_invoice_items s  WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.purchase_invoice_items s WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.sales_return_items s     WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.purchase_return_items s  WHERE s.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.custody_ledger l         WHERE l.item_id = p.id)
     OR EXISTS (SELECT 1 FROM public.opening_balance_lines l  WHERE l.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.milling_custody_opening_lines l WHERE l.item_id = p.id)
     OR EXISTS (SELECT 1 FROM public.production_order_materials m WHERE m.product_id = p.id)
     OR EXISTS (SELECT 1 FROM public.production_order_outputs o    WHERE o.product_id = p.id)
)
DELETE FROM public.products p
WHERE p.id IN (SELECT id FROM obsolete)
  AND p.id NOT IN (SELECT id FROM blocked);

UPDATE public.products SET is_active = false
WHERE is_active
  AND (name_ar LIKE 'كيس بر مطحون أبيض%'
    OR name_ar LIKE 'قطمة بر مطحون أبيض%'
    OR name_ar LIKE 'بر مطحون أبيض%');

-- ============================================================================
-- القسم 0ب — توحيد صيغة أسماء المنتجات التامة (مثل صيغة الحبوب)
-- ============================================================================
-- الصيغة المعتمدة: «بر مطحون <الصنف> <العبوة> <الوزن> كجم» — النوع أولًا
-- والعبوة (كيس/قطمة) في النهاية، لا العكس. مثال:
--   «كيس بر مطحون الكبوس 50 كجم» → «بر مطحون الكبوس كيس 50 كجم».
UPDATE public.products
SET name    = new.name_ar,
    name_ar = new.name_ar,
    updated_at = now()
FROM (VALUES
  ('كيس بر مطحون الكبوس 50 كجم',  'بر مطحون الكبوس كيس 50 كجم'),
  ('قطمة بر مطحون الكبوس 25 كجم', 'بر مطحون الكبوس قطمة 25 كجم'),
  ('قطمة بر مطحون الكبوس 10 كجم', 'بر مطحون الكبوس قطمة 10 كجم'),
  ('كيس بر مطحون السعيد 50 كجم',  'بر مطحون السعيد كيس 50 كجم'),
  ('قطمة بر مطحون السعيد 25 كجم', 'بر مطحون السعيد قطمة 25 كجم'),
  ('قطمة بر مطحون السعيد 10 كجم', 'بر مطحون السعيد قطمة 10 كجم'),
  ('كيس بر مطحون الخريف 50 كجم',  'بر مطحون الخريف كيس 50 كجم'),
  ('قطمة بر مطحون الخريف 25 كجم', 'بر مطحون الخريف قطمة 25 كجم'),
  ('قطمة بر مطحون الخريف 10 كجم', 'بر مطحون الخريف قطمة 10 كجم'),
  ('كيس بر مطحون الحصان 50 كجم',  'بر مطحون الحصان كيس 50 كجم'),
  ('قطمة بر مطحون الحصان 25 كجم', 'بر مطحون الحصان قطمة 25 كجم'),
  ('قطمة بر مطحون الحصان 10 كجم', 'بر مطحون الحصان قطمة 10 كجم'),
  ('كيس بر مطحون الخيول 50 كجم',  'بر مطحون الخيول كيس 50 كجم'),
  ('قطمة بر مطحون الخيول 25 كجم', 'بر مطحون الخيول قطمة 25 كجم'),
  ('قطمة بر مطحون الخيول 10 كجم', 'بر مطحون الخيول قطمة 10 كجم'),
  ('كيس بر مطحون أبيض 50 كجم',    'بر مطحون أبيض كيس 50 كجم'),
  ('قطمة بر مطحون أبيض 25 كجم',   'بر مطحون أبيض قطمة 25 كجم'),
  ('قطمة بر مطحون أبيض 10 كجم',   'بر مطحون أبيض قطمة 10 كجم')
) AS new(old_name, name_ar)
WHERE public.products.name_ar = new.old_name;

-- القسم 2 — تصنيفات المنتجات
-- ============================================================================
-- التصنيفات المستخدمة فقط (2 خام + 2 نواتج).
-- idempotent عبر NOT EXISTS — لا يوجد قيد فريد على name_ar.

INSERT INTO public.categories (name, name_ar, parent_id)
SELECT v.name, v.name_ar, NULL::uuid
FROM (VALUES
  ('بر حبوب',        'بر حبوب'),
  ('بر مطحون',       'بر مطحون'),
  ('النخالة',         'النخالة')
) AS v(name, name_ar)
WHERE NOT EXISTS (
  SELECT 1 FROM public.categories c WHERE c.name_ar = v.name_ar
);

-- ============================================================================
-- القسم 3 — المنتجات التجارية: 5 خامات × ثلاث نسخ + 6 منتجات نهائية × ثلاث نسخ + خدمة
-- ============================================================================
-- الاسم الكامل يحمل كل المعلومات (مثال: كيس دقيق أبيض 50 كجم)،
-- وباقي المعلومات حقول معلوماتية فقط — خصوصًا سعة العبوة (package_weight_kg)
-- فهي معلومة لا تؤثر على أي حساب (الأكياس والوزن إدخال مستقل).
-- بدون إنجليزي ولا باركود ولا اختصار: الاسم (name) فارغ، والـ SKU غير مُدخل،
-- ويُطابق الإدراج الاسم مع النوع والملكية حتى لا يمنع منتج تجاريٌّ
-- يحمل الاسم نفسه إنشاء صنف أمانات المطحنة، أو العكس.

INSERT INTO public.products (
  name, name_ar, description,
  category_id, unit_id, base_uom_id, sales_uom_id, purchase_uom_id,
  cost_price, sale_price, tax_rate, min_stock,
  is_service, is_active, status,
  item_nature, inventory_policy, tracking, costing_method,
  is_sellable, is_purchasable,
  item_class, package_type_id, package_weight_kg,
  is_custody_item
)
SELECT
  v.name_ar,   -- name: تعبئة تلقائية من النص العربي (بدون نصوص إنجليزية)
  v.name_ar, v.description,
  -- التصنيف يُحلّ بالاسم العربي (LIMIT 1 = دفاع ضد أي صف مكرر قديم)
  (SELECT id FROM public.categories WHERE name_ar = v.category LIMIT 1),
  -- الوحدة: كيس أو قطمة (القطب) بحسب نوع الصنف بدلاً من الكيلوجرام
  (SELECT id FROM public.units
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  v.cost, v.price, 0, 0,
  v.is_service,
  true,
  -- قيم VALUES تُستنتج كنص في PostgreSQL، فالأعمدة من نوع ENUM تحتاج تحويلًا صريحًا.
  'ACTIVE'::public.item_status,
  v.nature::public.item_nature,
  v.policy::public.inventory_policy,
  v.tracking::public.item_tracking,
  v.costing::public.costing_method,
  v.sellable, v.purchasable,
  v.item_class::public.item_class,
  NULL,        -- package_type_id
  v.weight::numeric,
  (v.policy = 'CUSTOMER_OWNED') -- الخدمة ليست صنف أمانات
FROM (VALUES
  -- ── حبتان خام × ثلاث نسخ (50 / 25 / 10) — مخزون الشركة؛ قابل للشراء فقط ────────
  ('حبوب بر الكبوس كيس 50 كجم',
   'حبوب بر الكبوس — منتج خام مخزون للشركة قابِل للشراء.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 50),
  ('حبوب بر الكبوس قطمة 25 كجم',
   'حبوب بر الكبوس — نسخة نصف قطمة.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 25),
  ('حبوب بر الكبوس قطمة 10 كجم',
   'حبوب بر الكبوس — نسخة قطمة 10 كجم.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 10),

  ('حبوب بر السعيد كيس 50 كجم',
   'حبوب بر السعيد — منتج خام مخزون للشركة قابِل للشراء.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 50),
  ('حبوب بر السعيد قطمة 25 كجم',
   'حبوب بر السعيد — نسخة نصف قطمة.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 25),
  ('حبوب بر السعيد قطمة 10 كجم',
   'حبوب بر السعيد — نسخة قطمة 10 كجم.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 10),

  ('حبوب بر الخريف كيس 50 كجم',
   'حبوب بر الخريف — منتج خام مخزون للشركة قابِل للشراء.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 50),
  ('حبوب بر الخريف قطمة 25 كجم',
   'حبوب بر الخريف — نسخة نصف قطمة.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 25),
  ('حبوب بر الخريف قطمة 10 كجم',
   'حبوب بر الخريف — نسخة قطمة 10 كجم.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 10),

  ('حبوب بر الحصان كيس 50 كجم',
   'حبوب بر الحصان — منتج خام مخزون للشركة قابِل للشراء.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 50),
  ('حبوب بر الحصان قطمة 25 كجم',
   'حبوب بر الحصان — نسخة نصف قطمة.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 25),
  ('حبوب بر الحصان قطمة 10 كجم',
   'حبوب بر الحصان — نسخة قطمة 10 كجم.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 10),

  ('حبوب بر الخيول كيس 50 كجم',
   'حبوب بر الخيول — منتج خام مخزون للشركة قابِل للشراء.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 50),
  ('حبوب بر الخيول قطمة 25 كجم',
   'حبوب بر الخيول — نسخة نصف قطمة.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 25),
  ('حبوب بر الخيول قطمة 10 كجم',
   'حبوب بر الخيول — نسخة قطمة 10 كجم.', 'بر حبوب',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', false, true, 'RAW_MATERIAL', 10),

  -- ── منتجات تامة × ثلاث نسخ (50 / 25 / 10) — مخزون الشركة؛ قابل للبيع فقط ─────
  -- الصيغة: «بر مطحون <الصنف> <العبوة> <الوزن> كجم» — النوع أولًا والعبوة في النهاية،
  -- مثل صيغة الحبوب «حبوب بر <الصنف> <العبوة> <الوزن> كجم».
  ('بر مطحون الكبوس كيس 50 كجم',
   'بر مطحون الكبوس — منتج نهائي مخزون للشركة قابِل للبيع.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 50),
  ('بر مطحون الكبوس قطمة 25 كجم',
   'بر مطحون الكبوس — نسخة نصف قطمة.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 25),
  ('بر مطحون الكبوس قطمة 10 كجم',
   'بر مطحون الكبوس — نسخة قطمة 10 كجم.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 10),

  ('بر مطحون السعيد كيس 50 كجم',
   'بر مطحون السعيد — منتج نهائي مخزون للشركة قابِل للبيع.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 50),
  ('بر مطحون السعيد قطمة 25 كجم',
   'بر مطحون السعيد — نسخة نصف قطمة.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 25),
  ('بر مطحون السعيد قطمة 10 كجم',
   'بر مطحون السعيد — نسخة قطمة 10 كجم.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 10),

  ('بر مطحون الخريف كيس 50 كجم',
   'بر مطحون الخريف — منتج نهائي مخزون للشركة قابِل للبيع.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 50),
  ('بر مطحون الخريف قطمة 25 كجم',
   'بر مطحون الخريف — نسخة نصف قطمة.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 25),
  ('بر مطحون الخريف قطمة 10 كجم',
   'بر مطحون الخريف — نسخة قطمة 10 كجم.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 10),

  ('بر مطحون الحصان كيس 50 كجم',
   'بر مطحون الحصان — منتج نهائي مخزون للشركة قابِل للبيع.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 50),
  ('بر مطحون الحصان قطمة 25 كجم',
   'بر مطحون الحصان — نسخة نصف قطمة.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 25),
  ('بر مطحون الحصان قطمة 10 كجم',
   'بر مطحون الحصان — نسخة قطمة 10 كجم.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 10),

  ('بر مطحون الخيول كيس 50 كجم',
   'بر مطحون الخيول — منتج نهائي مخزون للشركة قابِل للبيع.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 50),
  ('بر مطحون الخيول قطمة 25 كجم',
   'بر مطحون الخيول — نسخة نصف قطمة.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 25),
  ('بر مطحون الخيول قطمة 10 كجم',
   'بر مطحون الخيول — نسخة قطمة 10 كجم.', 'بر مطحون',
   0, 0, false, 'GOOD', 'TRACKED', 'NONE', 'MOVING_AVERAGE', true, false, 'FINISHED_GOOD', 10),

  -- ── الخدمة الوحيدة: أجور طحن وتجهيز (ق5 — البساطة المطلقة) ────────────────
  -- سطر واحد في فاتورة الأجور، والسعر من هذا الصنف (مصدر السعر الوحيد).
  -- ليست منتج أمانات (is_custody_item = false) — تظهر فقط في فاتورة الأجور.
  ('أجور طحن وتجهيز',
   'أجرة الخدمة الوحيدة للطحن والتجهيز — سعرها من هذا الصنف ولا يُدخل في مكان آخر.', 'بر مطحون',
   0, 500, true, 'SERVICE', 'UNTRACKED', 'NONE', 'NONE', true, false, 'SERVICE', NULL)

) AS v(name_ar, description, category, cost, price, is_service,
       nature, policy, tracking, costing, sellable, purchasable, item_class, weight)
WHERE NOT EXISTS (
  SELECT 1 FROM public.products p
  WHERE p.name_ar = v.name_ar
    AND p.item_class = v.item_class::public.item_class
    AND p.item_nature = v.nature::public.item_nature
    AND p.inventory_policy = v.policy::public.inventory_policy
    AND p.is_custody_item = (v.policy = 'CUSTOMER_OWNED')
);

-- ============================================================================
-- القسم 3ب — أصناف العميل (مملوكة للعميل / لا تعتمد على البيع والشراء)
-- ============================================================================
-- هذه المنتجات تُظهر في صفحة «أصناف العميل» فقط لأنّها تحمل:
--   is_custody_item = true
--   inventory_policy = 'CUSTOMER_OWNED'
--   item_class IN ('RAW_MATERIAL', 'FINISHED_GOOD', 'BY_PRODUCT')
-- وتخضع لقيود قاعدة البيانات التي تمنع دخولها في الفواتير التجارية.

-- تحديث أسماء الأصناف المنشأة سابقًا: تزال «أمانة» من اسم المنتج مع إبقاء
-- ملكية العميل وسياسة المخزون كما هي.
UPDATE public.products
SET name = regexp_replace(name, '^أمانة[[:space:]]+', ''),
    name_ar = regexp_replace(name_ar, '^أمانة[[:space:]]+', ''),
    description = replace(
      replace(
        replace(description, 'أمانة' || ' حبوب', 'حبوب العميل'),
        'أمانة' || ' بر مطحون', 'بر مطحون'
      ),
      'أمانة', 'ملكية العميل'
    )
WHERE is_custody_item = true
  AND item_class IN ('RAW_MATERIAL'::public.item_class, 'FINISHED_GOOD'::public.item_class)
  AND (
    name_ar LIKE 'أمانة' || ' حبوب بر %'
    OR name_ar LIKE 'أمانة' || ' بر مطحون %'
    OR name_ar LIKE 'حبوب بر %'
    OR name_ar LIKE 'بر مطحون %'
  );

INSERT INTO public.products (
  name, name_ar, description,
  category_id, unit_id, base_uom_id, sales_uom_id, purchase_uom_id,
  cost_price, sale_price, tax_rate, min_stock,
  is_service, is_active, status,
  item_nature, inventory_policy, tracking, costing_method,
  is_sellable, is_purchasable,
  item_class, package_type_id, package_weight_kg,
  is_custody_item
)
SELECT
  v.name_ar,   -- name: تعبئة تلقائية من النص العربي (بدون نصوص إنجليزية)
  v.name_ar, v.description,
  (SELECT id FROM public.categories WHERE name_ar = v.category LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  0, 0, 0, 0,
  false,
  true,
  'ACTIVE'::public.item_status,
  'GOOD'::public.item_nature,
  'CUSTOMER_OWNED'::public.inventory_policy,
  'NONE'::public.item_tracking,
  'NONE'::public.costing_method,
  false,
  false,
  v.item_class::public.item_class,
  NULL,
  v.weight::numeric,
  true
FROM (VALUES
  ('حبوب بر السعيد كيس 50 كجم',
   'حبوب بر السعيد — حبوب خام مستلمة من العميل لدى المطحنة.', 'بر حبوب', 'RAW_MATERIAL', 50),
  ('حبوب بر السعيد قطمة 25 كجم',
   'حبوب بر السعيد — نسخة نصف قطمة من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 25),
  ('حبوب بر السعيد قطمة 10 كجم',
   'حبوب بر السعيد — نسخة قطمة 10 كجم من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 10),

  ('حبوب بر الكبوس كيس 50 كجم',
   'حبوب بر الكبوس — حبوب خام مستلمة من العميل لدى المطحنة.', 'بر حبوب', 'RAW_MATERIAL', 50),
  ('حبوب بر الكبوس قطمة 25 كجم',
   'حبوب بر الكبوس — نسخة نصف قطمة من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 25),
  ('حبوب بر الكبوس قطمة 10 كجم',
   'حبوب بر الكبوس — نسخة قطمة 10 كجم من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 10),

  ('حبوب بر الخريف كيس 50 كجم',
   'حبوب بر الخريف — حبوب خام مستلمة من العميل لدى المطحنة.', 'بر حبوب', 'RAW_MATERIAL', 50),
  ('حبوب بر الخريف قطمة 25 كجم',
   'حبوب بر الخريف — نسخة نصف قطمة من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 25),
  ('حبوب بر الخريف قطمة 10 كجم',
   'حبوب بر الخريف — نسخة قطمة 10 كجم من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 10),

  ('حبوب بر الحصان كيس 50 كجم',
   'حبوب بر الحصان — حبوب خام مستلمة من العميل لدى المطحنة.', 'بر حبوب', 'RAW_MATERIAL', 50),
  ('حبوب بر الحصان قطمة 25 كجم',
   'حبوب بر الحصان — نسخة نصف قطمة من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 25),
  ('حبوب بر الحصان قطمة 10 كجم',
   'حبوب بر الحصان — نسخة قطمة 10 كجم من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 10),

  ('حبوب بر الخيول كيس 50 كجم',
   'حبوب بر الخيول — حبوب خام مستلمة من العميل لدى المطحنة.', 'بر حبوب', 'RAW_MATERIAL', 50),
  ('حبوب بر الخيول قطمة 25 كجم',
   'حبوب بر الخيول — نسخة نصف قطمة من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 25),
  ('حبوب بر الخيول قطمة 10 كجم',
   'حبوب بر الخيول — نسخة قطمة 10 كجم من الحبوب المستلمة.', 'بر حبوب', 'RAW_MATERIAL', 10)
) AS v(name_ar, description, category, item_class, weight)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.products p
  WHERE p.name_ar = v.name_ar
    AND p.is_custody_item = true
    AND p.item_class = v.item_class::public.item_class
);

-- ============================================================================
-- القسم 3ج — نواتج أمانات الطحن (صنفات نواتج العميل في المطحنة)
-- ============================================================================
-- هذه الأصناف تتبع نفس المبدأ: أمانة العميل، لا تدخل في المبيعات أو الشراء
-- التجاري، كل اسم يبدأ بـ «أمانة» للتمييز في صفحة الأصناف.

INSERT INTO public.products (
  name, name_ar, description,
  category_id, unit_id, base_uom_id, sales_uom_id, purchase_uom_id,
  cost_price, sale_price, tax_rate, min_stock,
  is_service, is_active, status,
  item_nature, inventory_policy, tracking, costing_method,
  is_sellable, is_purchasable,
  item_class, package_type_id, package_weight_kg,
  is_custody_item
)
SELECT
  v.name_ar,   -- name: تعبئة تلقائية من النص العربي (بدون نصوص إنجليزية)
  v.name_ar, v.description,
  (SELECT id FROM public.categories WHERE name_ar = v.category LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  (SELECT id FROM public.units 
   WHERE (v.name_ar LIKE '%قطمة%' AND (name_ar = 'قطمة' OR name = 'قطمة'))
      OR (v.name_ar NOT LIKE '%قطمة%' AND (name_ar = 'كيس' OR name = 'كيس' OR name = 'Bag'))
   LIMIT 1),
  0, 0, 0, 0,
  false,
  true,
  'ACTIVE'::public.item_status,
  'GOOD'::public.item_nature,
  'CUSTOMER_OWNED'::public.inventory_policy,
  'NONE'::public.item_tracking,
  'NONE'::public.costing_method,
  false,
  false,
  v.item_class::public.item_class,
  NULL,
  v.weight::numeric,
  true
FROM (VALUES
  ('بر مطحون الحصان كيس 50 كجم',
   'بر مطحون الحصان — ناتج طحن مستلم من العميل المملوك للعميل.', 'بر مطحون', 'FINISHED_GOOD', 50),
  ('بر مطحون الحصان قطمة 25 كجم',
   'بر مطحون الحصان — نسخة نصف قطمة من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 25),
  ('بر مطحون الحصان قطمة 10 كجم',
   'بر مطحون الحصان — نسخة قطمة 10 كجم من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 10),

  ('بر مطحون الخريف كيس 50 كجم',
   'بر مطحون الخريف — ناتج طحن مستلم من العميل المملوك للعميل.', 'بر مطحون', 'FINISHED_GOOD', 50),
  ('بر مطحون الخريف قطمة 25 كجم',
   'بر مطحون الخريف — نسخة نصف قطمة من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 25),
  ('بر مطحون الخريف قطمة 10 كجم',
   'بر مطحون الخريف — نسخة قطمة 10 كجم من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 10),

  ('بر مطحون الخيول كيس 50 كجم',
   'بر مطحون الخيول — ناتج طحن مستلم من العميل المملوك للعميل.', 'بر مطحون', 'FINISHED_GOOD', 50),
  ('بر مطحون الخيول قطمة 25 كجم',
   'بر مطحون الخيول — نسخة نصف قطمة من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 25),
  ('بر مطحون الخيول قطمة 10 كجم',
   'بر مطحون الخيول — نسخة قطمة 10 كجم من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 10),

  ('بر مطحون السعيد كيس 50 كجم',
   'بر مطحون السعيد — ناتج طحن مستلم من العميل المملوك للعميل.', 'بر مطحون', 'FINISHED_GOOD', 50),
  ('بر مطحون السعيد قطمة 25 كجم',
   'بر مطحون السعيد — نسخة نصف قطمة من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 25),
  ('بر مطحون السعيد قطمة 10 كجم',
   'بر مطحون السعيد — نسخة قطمة 10 كجم من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 10),

  ('بر مطحون الكبوس كيس 50 كجم',
   'بر مطحون الكبوس — ناتج طحن مستلم من العميل المملوك للعميل.', 'بر مطحون', 'FINISHED_GOOD', 50),
  ('بر مطحون الكبوس قطمة 25 كجم',
   'بر مطحون الكبوس — نسخة نصف قطمة من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 25),
  ('بر مطحون الكبوس قطمة 10 كجم',
   'بر مطحون الكبوس — نسخة قطمة 10 كجم من ناتج الطحن.', 'بر مطحون', 'FINISHED_GOOD', 10)
) AS v(name_ar, description, category, item_class, weight)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.products p
  WHERE p.name_ar = v.name_ar
    AND p.is_custody_item = true
    AND p.item_class = v.item_class::public.item_class
);

COMMIT;
