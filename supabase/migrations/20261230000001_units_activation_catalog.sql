-- ============================================================================
-- 20261230000001_units_activation_catalog.sql — كتالوج وحدات القياس النظامي + التفعيل
-- ============================================================================
--
-- الهدف:
--   1. وحدات القياس المعيارية يضيفها النظام كلها مسبقًا (كتالوج نظامي ثابت)،
--      وتصل «غير مفعّلة»؛ المستخدم يفعّل ما يحتاجه فقط بدل إنشائها يدويًا.
--   2. فصل واضح بين:
--        • الوحدة المرجعية (معامل 1 في نوعها: جرام، مليلتر، مليمتر، متر مربع، ثانية، قطعة)،
--        • الوحدات القياسية النظامية المشتقة منها (كيلوجرام = 1000 جرام)،
--        • الوحدات التي ينشئها المستخدم فوق المرجع (شوال 50 كجم = 50000 جرام)،
--        • وحدات التعبئة والمخصصة (محتواها يُحدَّد داخل كل صنف).
--   3. حماية سلامة البيانات:
--        • لا تُحذف وحدة نظامية، ولا يُغيَّر نوعها أو معاملها من الواجهة.
--        • لا تُلغى وحدة مستخدمة في صنف، ولا تُحذف وحدة لها مراجع.
--
-- الأعمدة الجديدة:
--   is_active  — تظهر الوحدة في قوائم الاختيار الجديدة فقط إذا كانت مفعّلة.
--   is_system  — الوحدة من كتالوج النظام (مقفلة: لا حذف ولا تعديل للنوع/المعامل).
--   sort_order — ترتيب العرض داخل النوع (من الأصغر إلى الأكبر).
--
-- القواعد القائمة: كل وحدة مستخدمة في أي مستند أو صنف تبقى مفعّلة؛ الوحدات
-- التي أنشأها المستخدم تبقى مفعّلة؛ الوحدات النظامية غير المستخدمة تُلغى.
-- ============================================================================

BEGIN;

ALTER TABLE public.units
  ADD COLUMN IF NOT EXISTS is_base_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_system boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.units.is_active IS
  'Only active units are offered in new selections; deactivating a unit used by an item is blocked.';
COMMENT ON COLUMN public.units.is_system IS
  'System catalogue unit: cannot be deleted, and its dimension/factor are locked for app users.';
COMMENT ON COLUMN public.units.sort_order IS
  'Display order inside the unit dimension (smallest to largest).';

-- ── مراجع الوحدة ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.unit_product_usage_count(p_unit_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::integer
    FROM (
      SELECT p.id
        FROM public.products p
       WHERE p_unit_id IN (p.unit_id, p.base_uom_id, p.purchase_uom_id, p.sales_uom_id)
      UNION
      SELECT pu.product_id
        FROM public.product_uoms pu
       WHERE pu.unit_id = p_unit_id
    ) used_by;
$$;

CREATE OR REPLACE FUNCTION public.unit_is_referenced(p_unit_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.unit_product_usage_count(p_unit_id) > 0
      OR EXISTS (SELECT 1 FROM public.sales_invoice_items WHERE uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.sales_return_items WHERE uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.purchase_invoice_items WHERE uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.purchase_return_items WHERE uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.production_order_materials
                  WHERE uom_id = p_unit_id OR base_uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.production_order_outputs
                  WHERE uom_id = p_unit_id OR base_uom_id = p_unit_id)
      OR EXISTS (SELECT 1 FROM public.production_order_losses WHERE uom_id = p_unit_id);
$$;

REVOKE ALL ON FUNCTION public.unit_product_usage_count(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unit_is_referenced(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unit_product_usage_count(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unit_is_referenced(uuid) TO authenticated, service_role;

-- ── كتالوج النظام ──────────────────────────────────────────────────────────
CREATE TEMP TABLE _system_units (
  name text PRIMARY KEY,
  short_name text NOT NULL,
  name_ar text NOT NULL,
  dimension_code text NOT NULL,
  factor_to_reference numeric(30,12),
  is_base_eligible boolean NOT NULL,
  sort_order integer NOT NULL
) ON COMMIT DROP;

INSERT INTO _system_units
  (name, short_name, name_ar, dimension_code, factor_to_reference, is_base_eligible, sort_order)
VALUES
  -- العدد — المرجع: قطعة.
  ('Piece',            'pcs',     'قطعة',            'COUNT',     1,              true,  10),
  ('Pair',             'pr',      'زوج',             'COUNT',     2,              true,  20),
  ('HalfDozen',        'hdz',     'نصف دستة',        'COUNT',     6,              true,  30),
  ('Dozen',            'dz',      'دستة',            'COUNT',     12,             true,  40),
  ('Gross',            'gr',      'جروس',            'COUNT',     144,            true,  50),
  -- الكتلة — المرجع: جرام.
  ('Milligram',        'mg',      'ملليجرام',        'MASS',      0.001,          true,  10),
  ('Carat',            'ct',      'قيراط',           'MASS',      0.2,            true,  20),
  ('Gram',             'g',       'جرام',            'MASS',      1,              true,  30),
  ('Ounce',            'oz',      'أونصة',           'MASS',      28.349523125,   true,  40),
  ('Pound',            'lb',      'رطل',             'MASS',      453.59237,      true,  50),
  ('Kilogram',         'kg',      'كيلوجرام',        'MASS',      1000,           true,  60),
  ('Quintal',          'q',       'قنطار',           'MASS',      100000,         true,  70),
  ('MetricTonne',      't',       'طن متري',         'MASS',      1000000,        true,  80),
  -- الحجم — المرجع: مليلتر.
  ('Millilitre',       'mL',      'مليلتر',          'VOLUME',    1,              true,  10),
  ('Centilitre',       'cL',      'سنتيلتر',         'VOLUME',    10,             true,  20),
  ('USFluidOunce',     'fl oz',   'أونصة سائلة',     'VOLUME',    29.5735295625,  true,  30),
  ('Litre',            'L',       'لتر',             'VOLUME',    1000,           true,  40),
  ('USGallon',         'US gal',  'غالون أمريكي',    'VOLUME',    3785.411784,    true,  50),
  ('ImperialGallon',   'imp gal', 'غالون إمبراطوري', 'VOLUME',    4546.09,        true,  60),
  ('Barrel',           'bbl',     'برميل نفطي',      'VOLUME',    158987.294928,  true,  70),
  ('CubicMetre',       'm3',      'متر مكعب',        'VOLUME',    1000000,        true,  80),
  -- الطول — المرجع: مليمتر.
  ('Millimetre',       'mm',      'مليمتر',          'LENGTH',    1,              true,  10),
  ('Centimetre',       'cm',      'سنتيمتر',         'LENGTH',    10,             true,  20),
  ('Inch',             'in',      'بوصة',            'LENGTH',    25.4,           true,  30),
  ('Foot',             'ft',      'قدم',             'LENGTH',    304.8,          true,  40),
  ('Yard',             'yd',      'ياردة',           'LENGTH',    914.4,          true,  50),
  ('Metre',            'm',       'متر',             'LENGTH',    1000,           true,  60),
  ('Kilometre',        'km',      'كيلومتر',         'LENGTH',    1000000,        true,  70),
  -- المساحة — المرجع: متر مربع.
  ('SquareCentimetre', 'cm2',     'سنتيمتر مربع',    'AREA',      0.0001,         true,  10),
  ('SquareFoot',       'ft2',     'قدم مربع',        'AREA',      0.09290304,     true,  20),
  ('SquareMetre',      'm2',      'متر مربع',        'AREA',      1,              true,  30),
  ('Dunam',            'dn',      'دونم',            'AREA',      1000,           true,  40),
  ('Acre',             'ac',      'فدان (أكر)',      'AREA',      4046.8564224,   true,  50),
  ('Hectare',          'ha',      'هكتار',           'AREA',      10000,          true,  60),
  ('SquareKilometre',  'km2',     'كيلومتر مربع',    'AREA',      1000000,        true,  70),
  -- الزمن — المرجع: ثانية.
  ('Second',           's',       'ثانية',           'TIME',      1,              true,  10),
  ('Minute',           'min',     'دقيقة',           'TIME',      60,             true,  20),
  ('Hour',             'h',       'ساعة',            'TIME',      3600,           true,  30),
  ('Day',              'd',       'يوم',             'TIME',      86400,          true,  40),
  ('Week',             'wk',      'أسبوع',           'TIME',      604800,         true,  50),
  -- التعبئة — بلا معامل عام؛ محتواها يُحدَّد داخل كل صنف.
  ('كيس',              'كيس',     'كيس',             'PACKAGING', NULL,           false, 10),
  ('قطمة',             'قطمة',    'قطمة',            'PACKAGING', NULL,           false, 20),
  ('Box',              'صندوق',   'صندوق',           'PACKAGING', NULL,           false, 30),
  ('Carton',           'كرتون',   'كرتون',           'PACKAGING', NULL,           false, 40),
  ('Case',             'علبة',    'علبة',            'PACKAGING', NULL,           false, 50),
  ('Bottle',           'زجاجة',   'زجاجة',           'PACKAGING', NULL,           false, 60),
  ('Canister',         'جالون',   'جالون',           'PACKAGING', NULL,           false, 70),
  ('Packet',           'باكت',    'باكت',            'PACKAGING', NULL,           false, 80),
  ('Jar',              'برطمان',  'برطمان',          'PACKAGING', NULL,           false, 90),
  ('Tray',             'طبق',     'طبق',             'PACKAGING', NULL,           false, 100),
  ('Roll',             'لفة',     'لفة',             'PACKAGING', NULL,           false, 110),
  ('Pallet',           'طبلية',   'طبلية',           'PACKAGING', NULL,           false, 120),
  -- مخصصة — تحويلها خاص بكل صنف.
  ('Bundle',           'ربطة',    'ربطة',            'CUSTOM',    NULL,           false, 10),
  ('Set',              'طقم',     'طقم',             'CUSTOM',    NULL,           false, 20);

-- 1) الصفوف القائمة بالمفتاح اللاتيني نفسه تصبح نظامية؛ يبقى اسمها العربي ورمزها كما
--    عدّلهما المستخدم، ولا تتغير حالة تفعيلها هنا.
UPDATE public.units u
   SET is_system = true,
       dimension_code = s.dimension_code,
       factor_to_reference = s.factor_to_reference,
       is_base_eligible = s.is_base_eligible,
       sort_order = s.sort_order
  FROM _system_units s
 WHERE u.name = s.name;

-- 2) ما لا يوجد يُضاف من النظام «غير مفعّل».
INSERT INTO public.units
  (name, short_name, name_ar, dimension_code, factor_to_reference,
   is_base_eligible, is_system, is_active, sort_order)
SELECT s.name, s.short_name, s.name_ar, s.dimension_code, s.factor_to_reference,
       s.is_base_eligible, true, false, s.sort_order
  FROM _system_units s
 WHERE NOT EXISTS (
   SELECT 1
     FROM public.units u
    WHERE u.name = s.name
       OR (lower(btrim(coalesce(u.name_ar, u.name))) = lower(s.name_ar)
           AND u.dimension_code = s.dimension_code)
 );

-- 3) الوحدات النظامية غير المستخدمة في أي صنف أو مستند تصبح غير مفعّلة.
UPDATE public.units u
   SET is_active = false
 WHERE u.is_system
   AND u.is_active
   AND NOT public.unit_is_referenced(u.id);

-- 4) الوحدة نفسها مسجلة باسم آخر (الاسم العربي والنوع والمعامل متطابقة): تُعتمد
--    نظامية بدل إضافة نسخة مكررة، وتبقى حالة تفعيلها كما اختارها المستخدم.
UPDATE public.units u
   SET is_system = true,
       is_base_eligible = s.is_base_eligible,
       sort_order = s.sort_order
  FROM _system_units s
 WHERE NOT u.is_system
   AND u.name <> s.name
   AND lower(btrim(coalesce(u.name_ar, u.name))) = lower(s.name_ar)
   AND u.dimension_code = s.dimension_code
   AND u.factor_to_reference IS NOT DISTINCT FROM s.factor_to_reference
   AND NOT EXISTS (SELECT 1 FROM public.units x WHERE x.name = s.name);

-- 5) ترتيب الوحدات القديمة التي أنشأها المستخدم داخل نوعها بحسب المعامل.
UPDATE public.units u
   SET sort_order = 1000 + ranked.rn
  FROM (
    SELECT id, row_number() OVER (
             PARTITION BY dimension_code
             ORDER BY factor_to_reference NULLS LAST, coalesce(name_ar, name)
           )::integer AS rn
      FROM public.units
     WHERE NOT is_system
  ) ranked
 WHERE ranked.id = u.id;

-- ── حراسة التعديل والحذف ──────────────────────────────────────────────────
-- تُطبَّق القيود على مستخدمي التطبيق (authenticated/anon)؛ الترحيلات والبذور
-- تعمل بدور المالك فتُحدّث الكتالوج بأمان.
CREATE OR REPLACE FUNCTION public.units_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_app_user boolean := current_user IN ('authenticated', 'anon');
  v_used integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_system THEN
      RAISE EXCEPTION 'UNIT_SYSTEM_LOCKED: system units cannot be deleted; deactivate them instead'
        USING ERRCODE = 'P0001';
    END IF;
    IF public.unit_is_referenced(OLD.id) THEN
      RAISE EXCEPTION 'UNIT_IN_USE: this unit is referenced by items or documents'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_app_user THEN
      NEW.is_system := false;
    END IF;
    RETURN NEW;
  END IF;

  IF v_app_user AND OLD.is_system AND (
       NEW.is_system IS DISTINCT FROM OLD.is_system
    OR NEW.name IS DISTINCT FROM OLD.name
    OR NEW.dimension_code IS DISTINCT FROM OLD.dimension_code
    OR NEW.factor_to_reference IS DISTINCT FROM OLD.factor_to_reference
    OR NEW.is_base_eligible IS DISTINCT FROM OLD.is_base_eligible
  ) THEN
    RAISE EXCEPTION 'UNIT_SYSTEM_LOCKED: the type and conversion of a system unit are fixed'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_app_user AND NOT OLD.is_system AND NEW.is_system THEN
    RAISE EXCEPTION 'UNIT_SYSTEM_LOCKED: app users cannot mark units as system units'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.is_active AND NOT NEW.is_active THEN
    v_used := public.unit_product_usage_count(OLD.id);
    IF v_used > 0 THEN
      RAISE EXCEPTION 'UNIT_IN_USE: this unit is used by % item(s) and cannot be deactivated', v_used
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS units_guard ON public.units;
CREATE TRIGGER units_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.units
  FOR EACH ROW EXECUTE FUNCTION public.units_guard();

-- ── عدد الأصناف لكل وحدة (لشاشة وحدات القياس) ─────────────────────────────
CREATE OR REPLACE VIEW public.unit_usage_summary
WITH (security_invoker = true) AS
SELECT u.id AS unit_id,
       public.unit_product_usage_count(u.id) AS product_count
  FROM public.units u;

REVOKE ALL ON public.unit_usage_summary FROM PUBLIC, anon;
GRANT SELECT ON public.unit_usage_summary TO authenticated, service_role;

CREATE INDEX IF NOT EXISTS units_dimension_sort_idx
  ON public.units (dimension_code, sort_order);

NOTIFY pgrst, 'reload schema';

COMMIT;
