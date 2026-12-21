-- ============================================================================
-- 14_currencies.sql — كتالوج العملات النظامي (ISO 4217)
-- ============================================================================
-- ما هذا الملف؟
--   العملات التي قد يتعامل بها أي عميل. كل العملات تُضاف ككتالوج نظامي حتى
--   يستطيع العميل تفعيل ما يحتاجه فوراً من شاشة «العملات» دون انتظار مسؤول.
--
-- لماذا هو ملف نظام (يُشغَّل تلقائياً)؟
--   لأن رمز العملة (USD, YER, SAR...) معيار دولي ثابت: الدولار دولار في أي
--   منشأة. العملة الأساسية للمنشأة ليست هنا — تُضبط لكل شركة في
--   company_settings.currency (لا نضع هوية عميل في البذور).
--
-- ملاحظات:
--   * is_system = true: لا تُحذف من الواجهة، ولا تُغيَّر رموزها.
--   * is_active: نضيفها مفعّلة للعملات الشائعة؛ يمكن للمنشأة تعطيل ما لا تستخدمه
--     (العملات المستخدمة في مستندات لا يجب تعطيلها — القرار في الواجهة/الخادم).
--   * decimal_places: عدد الكسور العشرية للعرض. التقريب المحاسبي للأساسي يبقى 2.
--   * ثابت (Idempotent): ON CONFLICT ON (code) DO NOTHING — لا يدهس تعديلات المستخدم.
--
-- المرجع: supabase/MIGRATIONS_RULES.md، و04_units.sql كسابقة.
-- ============================================================================

BEGIN;

INSERT INTO public.currencies
  (code, name_ar, name_en, symbol, decimal_places, is_active, is_system, sort_order)
VALUES
  -- العملات الأكثر استخداماً في منطقة اليمن والخليج والتجارة الخارجية (مفعّلة)
  ('YER', 'ريال يمني',        'Yemeni Rial',       'ر.ي', 2, true,  true, 10),
  ('USD', 'دولار أمريكي',     'US Dollar',         '$',   2, true,  true, 20),
  ('SAR', 'ريال سعودي',       'Saudi Riyal',       '﷼',   2, true,  true, 30),
  ('AED', 'درهم إماراتي',     'UAE Dirham',        'د.إ', 2, true,  true, 40),
  ('EUR', 'يورو',             'Euro',              '€',   2, true,  true, 50),
  ('GBP', 'جنيه إسترليني',    'British Pound',     '£',   2, true,  true, 60),
  ('CNY', 'يوان صيني',        'Chinese Yuan',      '¥',   2, true,  true, 70),
  ('OMR', 'ريال عماني',       'Omani Rial',        'ر.ع', 3, true,  true, 80),
  ('KWD', 'دينار كويتي',      'Kuwaiti Dinar',     'د.ك', 3, true,  true, 90),
  ('QAR', 'ريال قطري',        'Qatari Riyal',      'ر.ق', 2, true,  true, 100),
  ('BHD', 'دينار بحريني',     'Bahraini Dinar',    'د.ب', 3, true,  true, 110),
  ('JOD', 'دينار أردني',      'Jordanian Dinar',   'د.أ', 3, true,  true, 120),
  ('EGP', 'جنيه مصري',        'Egyptian Pound',    'ج.م', 2, true,  true, 130),
  ('TRY', 'ليرة تركية',       'Turkish Lira',      '₺',   2, true,  true, 140),
  ('INR', 'روبية هندية',      'Indian Rupee',      '₹',   2, true,  true, 150),
  ('JPY', 'ين ياباني',        'Japanese Yen',      '¥',   0, true,  true, 160),
  ('CHF', 'فرنك سويسري',      'Swiss Franc',       'CHF', 2, true,  true, 170),
  ('CAD', 'دولار كندي',       'Canadian Dollar',   'C$',  2, true,  true, 180),
  ('AUD', 'دولار أسترالي',    'Australian Dollar', 'A$',  2, true,  true, 190)
ON CONFLICT (code) DO NOTHING;

-- تحقق ذاتي: العملات الشائعة موجودة ومعرّفة صحيحاً.
DO $verify_currencies$
DECLARE
  v_missing text[];
BEGIN
  SELECT array_agg(c ORDER BY c)
    INTO v_missing
    FROM unnest(ARRAY['YER','USD','SAR','EUR','CNY']) AS c
   WHERE NOT EXISTS (
     SELECT 1 FROM public.currencies cur
      WHERE cur.code = c AND cur.is_system AND cur.code = upper(btrim(cur.code))
   );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Currency catalog seed is missing required currencies: %',
      array_to_string(v_missing, ', ');
  END IF;
END;
$verify_currencies$;

COMMIT;
