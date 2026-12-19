BEGIN;

ALTER TABLE public.units
  ADD COLUMN IF NOT EXISTS is_base_eligible boolean NOT NULL DEFAULT false;

UPDATE public.units
   SET is_base_eligible = dimension_code NOT IN ('PACKAGING', 'CUSTOM');

UPDATE public.units
   SET is_base_eligible = false
 WHERE lower(btrim(coalesce(name_ar, name))) IN (
   'علبة', 'كرتون', 'كرتونة', 'صندوق', 'كيس', 'زجاجة', 'قارورة', 'جالون',
   'box', 'carton', 'case', 'bag', 'sack', 'bottle', 'can', 'jar', 'pack'
 );

ALTER TABLE public.units
  ALTER COLUMN is_base_eligible SET DEFAULT false;

INSERT INTO public.units (name, short_name, name_ar, dimension_code, factor_to_reference, is_base_eligible) VALUES
  ('Piece',       'pcs',    'قطعة',        'COUNT',     1,           true),
  ('Pair',        'pr',     'زوج',         'COUNT',     2,           true),
  ('Dozen',       'dz',     'دستة',        'COUNT',     12,          true),
  ('Milligram',   'mg',     'ملليجرام',    'MASS',      0.001,       true),
  ('Gram',        'g',      'جرام',        'MASS',      1,           true),
  ('Kilogram',    'kg',     'كيلوجرام',    'MASS',      1000,        true),
  ('MetricTonne', 't',      'طن متري',     'MASS',      1000000,     true),
  ('Millilitre',  'mL',     'مليلتر',      'VOLUME',    1,           true),
  ('Centilitre',  'cL',     'سنتيلتر',     'VOLUME',    10,          true),
  ('Litre',       'L',      'لتر',         'VOLUME',    1000,        true),
  ('CubicMetre',  'm3',     'متر مكعب',    'VOLUME',    1000000,     true),
  ('USGallon',    'US gal', 'غالون أمريكي','VOLUME',    3785.411784, true),
  ('Millimetre',  'mm',     'مليمتر',      'LENGTH',    1,           true),
  ('Centimetre',  'cm',     'سنتيمتر',     'LENGTH',    10,          true),
  ('Metre',       'm',      'متر',         'LENGTH',    1000,        true),
  ('Kilometre',   'km',     'كيلومتر',     'LENGTH',    1000000,     true),
  ('SquareMetre', 'm2',     'متر مربع',    'AREA',      1,           true),
  ('SquareFoot',  'ft2',    'قدم مربع',    'AREA',      0.09290304,  true),
  ('Hectare',     'ha',     'هكتار',       'AREA',      10000,       true),
  ('Second',      's',      'ثانية',       'TIME',      1,           true),
  ('Minute',      'min',    'دقيقة',       'TIME',      60,          true),
  ('Hour',        'h',      'ساعة',        'TIME',      3600,        true),
  ('Day',         'd',      'يوم',         'TIME',      86400,       true),
  ('كيس',         'كيس',   'كيس',         'PACKAGING', NULL,        false),
  ('قطمة',        'قطمة',  'قطمة',        'PACKAGING', NULL,        false),
  ('Box',         'صندوق','صندوق',       'PACKAGING', NULL,        false),
  ('Carton',      'كرتون','كرتون',       'PACKAGING', NULL,        false),
  ('Case',        'علبة', 'علبة',        'PACKAGING', NULL,        false),
  ('Bottle',      'زجاجة','زجاجة',       'PACKAGING', NULL,        false),
  ('Canister',    'جالون','جالون',       'PACKAGING', NULL,        false)
ON CONFLICT (name) DO UPDATE
  SET short_name = EXCLUDED.short_name,
      name_ar = EXCLUDED.name_ar,
      dimension_code = EXCLUDED.dimension_code,
      factor_to_reference = EXCLUDED.factor_to_reference,
      is_base_eligible = EXCLUDED.is_base_eligible;

COMMENT ON COLUMN public.units.is_base_eligible IS
  'Whether this measurement unit can be selected as a product inventory base unit.';

COMMIT;