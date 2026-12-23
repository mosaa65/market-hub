-- ============================================================================
-- 04_units.sql — وحدات القياس
-- ============================================================================
--
-- ما هذا الملف؟
--   وحدات القياس التي يقيس بها النظام الكميات. كل منتج في النظام يحمل وحدة،
--   لذا لا يعمل النظام بدون هذه الصفوف.
--
-- لماذا هو ملف نظام (يُشغَّل تلقائيًا)؟
--   لأن الوحدات الفيزيائية ثابتة في كل العالم: الكيلوجرام كيلوجرام في أي منشأة،
--   سواء كانت مطحنة أو قرطاسية أو صيدلية. لا معنى لترك كل عميل يعرّفها بنفسه.
--
-- ── قرار مهم: الفرق بين الوحدة والعبوة ──────────────────────────────────────
--   الوحدة  : مقدار قياسي — كيلوجرام، لتر، متر، حبة، ساعة.
--   العبوة  : كيس أو علبة أو كرتون؛ محتواها يختلف من منتج لآخر.
--
--   كانت النسخة السابقة تخلط الاثنين: كانت تحتوي «كيس 10 كجم» و«شوال 50 كجم»
--   كأنهما وحدتا قياس. وهذا خطأ من ثلاثة أوجه:
--     1. «كيس 10 كجم» ليست وحدة — إنها عبوة بوزن محدّد.
--     2. كان فيه «Sack 50 kg» و«Sack 50kg» — نفس العبوة باسمين، تُنشئ صفين.
--     3. العبوة تخصّ منشأة بعينها (مطحنة تشتري شوالات، متجر لا يشتريها).
--
--   الوحدات المشتركة هنا، أما معامل تحويل العبوة وسعرها وباركودها فتُحدَّد
--   لكل منتج في product_uoms / product_uom_prices / product_uom_barcodes.
--   مثلًا: كرتون هذا المنتج = 24 حبة، بينما كرتون منتج آخر = 12 حبة.
--
-- ── الرموز ──────────────────────────────────────────────────────────────────
--   short_name هو الرمز الذي يظهر في الفواتير وأعمدة الطباعة والتقارير،
--   والاسم العربي مكانه name_ar.
--
-- ── التفعيل ─────────────────────────────────────────────────────────────────
--   كل الوحدات هنا «نظامية» (is_system) وتُضاف «غير مفعّلة»؛ المستخدم يفعّل ما
--   يحتاجه من شاشة «وحدات القياس». لا تغيّر البذرة حالة تفعيل وحدة موجودة،
--   ولا اسمها العربي أو رمزها إذا عدّلهما المستخدم.
--   الوحدة المرجعية في كل نوع هي صاحبة المعامل 1؛ بقية الوحدات تُعرَّف بالنسبة لها.
--
-- ثابت (Idempotent): يُشغَّل أكثر من مرة بأمان، ولا يكرر وحدة موجودة باسم آخر.
-- المرجع: supabase/docs/2026-10-12_guide_migrations-rules.md — القاعدة R-19.
-- ============================================================================

BEGIN;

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
  ('Set',              'طقم',     'طقم',             'CUSTOM',    NULL,           false, 20)
;

UPDATE public.units u
   SET is_system = true,
       short_name = s.short_name,
       name_ar = s.name_ar,
       dimension_code = s.dimension_code,
       factor_to_reference = s.factor_to_reference,
       is_base_eligible = s.is_base_eligible,
       sort_order = s.sort_order
  FROM _system_units s
 WHERE u.name = s.name;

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

COMMIT;
