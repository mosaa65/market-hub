-- ============================================================================
-- 03_milling_product_uoms.sql — وحدات منتجات المطحنة (كيس ↔ قطمة)
-- ============================================================================
--
-- ما المشكلة التي يحلها؟
--   بذرة 01_milling_catalog.sql تنشئ أصناف المطحنة بوحدة أساس واحدة فقط
--   (كيس أو قطمة) دون أي صفوف في product_uoms، فلا يستطيع المستخدم بيع أو
--   شراء صنف بالوحدة الأخرى، وتظهر تفاصيل المخزون بوحدة وحيدة.
--
-- ماذا تفعل هذه البذرة؟
--   لكل صنف من أصناف المطحنة (حبوب بر % / بر مطحون % — مخزون الشركة وأمانات):
--     1. يضمن وجود صف الوحدة الأساس في product_uoms (معامل 1، is_base = true،
--        وهو الافتراضي للبيع والشراء بحسب قابلية الصنف).
--     2. يضيف الوحدة العبوية الأخرى كوحدة بديلة بمعامل تحويل محسوب من الوزن:
--          كيس   = 50 كجم (ثابت في أسماء أصناف المطحنة)
--          قطمة  = وزن الصنف نفسه (25 كجم أو 10 كجم حسب الاسم)
--        فمثلًا: صنف أساسه «كيس 50» → قطمة 25 معاملها 0.5 كيس،
--        وصنف أساسه «قطمة 10» → كيس 50 معاملها 5 قطمة.
--     3. الصلاحيات (can_sell / can_purchase) تورَّث من قابلية الصنف نفسه،
--        والأمانات (is_custody_item) تبقى غير قابلة للبيع ولا الشراء.
--
-- ثابت (Idempotent): ON CONFLICT على المفتاح الفريد (product_id, unit_id)
--   يحدّث المعامل والأعلام بدل تكرار الصفوف — فلا وحدات مكررة أبدًا.
-- ============================================================================

BEGIN;

WITH u AS (
  SELECT id, name, name_ar FROM public.units
   WHERE name IN ('كيس', 'قطمة') OR name_ar IN ('كيس', 'قطمة')
),
mill AS (
  -- أصناف المطحنة فقط: وحدتها الأساس عبوة (كيس أو قطمة) وليست وزنية
  SELECT p.*,
         (SELECT u.name FROM u WHERE u.id = p.base_uom_id) AS base_name,
         (SELECT u.name FROM u WHERE u.id <> p.base_uom_id LIMIT 1) AS alt_name
  FROM public.products p
  JOIN u ON u.id = p.base_uom_id
  WHERE p.is_service = false
    AND (p.name_ar LIKE 'حبوب بر %' OR p.name_ar LIKE 'بر مطحون %')
),
calc AS (
  SELECT
    mill.id AS product_id,
    mill.base_uom_id AS unit_id,
    1::numeric AS factor,
    true AS is_base,
    mill.is_sellable AS is_default_sale,   -- الافتراضي لا يكون إلا لوحدة قابلة للبيع فعلاً
    mill.is_purchasable AS is_default_purchase,
    mill.is_sellable AS can_sell,
    mill.is_purchasable AS can_purchase,
    'وحدة الأساس' AS note
  FROM mill
  UNION ALL
  SELECT
    mill.id,
    (SELECT u.id FROM u WHERE u.name = mill.alt_name LIMIT 1),
    -- 1 وحدة بديلة = (وزن البديلة / وزن الأساس) من وحدة الأساس
    -- الأساس كيس 50 كجم → البديلة قطمة = نصف الكيس (25 كجم) معاملها 0.5.
    -- الأساس قطمة بوزن الصنف (25 أو 10 كجم) → البديلة كيس 50 كجم:
    --   كيس = 50 / وزن الصنف من القطمة (2 أو 5).
    CASE mill.base_name
      WHEN 'كيس'  THEN 0.5
      ELSE (50.0 / mill.package_weight_kg)
    END,
    false, false, false,
    mill.is_sellable,
    mill.is_purchasable,
    'معامل تحويل من وزن العبوة: ' || mill.alt_name || ' = ' ||
      CASE mill.base_name
        WHEN 'كيس' THEN '0.5 كيس (قطمة 25 كجم = نصف كيس 50 كجم)'
        ELSE (50.0 / mill.package_weight_kg)::text || ' قطمة (كيس 50 كجم ← الأساس قطمة ' || mill.package_weight_kg || ' كجم)'
      END
  FROM mill
  WHERE (SELECT u.id FROM u WHERE u.name = mill.alt_name LIMIT 1) IS NOT NULL
)
INSERT INTO public.product_uoms (
  product_id, unit_id, factor_to_base, conversion_basis, conversion_note,
  is_base, is_default_sale, is_default_purchase,
  can_sell, can_purchase, is_active
)
SELECT
  product_id, unit_id, factor,
  'ITEM_SPECIFIC'::text,
  note,
  is_base, is_default_sale, is_default_purchase,
  can_sell, can_purchase, true
FROM calc
ON CONFLICT (product_id, unit_id) DO UPDATE
  SET factor_to_base     = EXCLUDED.factor_to_base,
      conversion_basis   = EXCLUDED.conversion_basis,
      conversion_note    = EXCLUDED.conversion_note,
      is_base            = EXCLUDED.is_base,
      is_default_sale    = EXCLUDED.is_default_sale,
      is_default_purchase = EXCLUDED.is_default_purchase,
      can_sell           = EXCLUDED.can_sell,
      can_purchase       = EXCLUDED.can_purchase,
      is_active          = true,
      updated_at         = now();

COMMIT;
