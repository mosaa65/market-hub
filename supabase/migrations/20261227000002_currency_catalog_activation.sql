-- تفعيل كتالوج العملات النظامية عند تجهيز عميل جديد.
-- العملات الجانبية موجودة مسبقاً في الكتالوج، لكن بعض مسارات التهيئة القديمة
-- كانت تتركها غير نشطة، فيظهر للعميل الريال فقط حتى يفعّلها يدوياً.
BEGIN;

INSERT INTO public.currencies
  (code, name_ar, name_en, symbol, decimal_places, is_active, is_system, sort_order)
VALUES
  ('YER', 'ريال يمني', 'Yemeni Rial', 'ر.ي', 2, true, true, 10),
  ('USD', 'دولار أمريكي', 'US Dollar', '$', 2, true, true, 20),
  ('SAR', 'ريال سعودي', 'Saudi Riyal', 'ر.س', 2, true, true, 30),
  ('AED', 'درهم إماراتي', 'UAE Dirham', 'د.إ', 2, true, true, 40),
  ('EUR', 'يورو', 'Euro', '€', 2, true, true, 50),
  ('GBP', 'جنيه إسترليني', 'British Pound', '£', 2, true, true, 60),
  ('CNY', 'يوان صيني', 'Chinese Yuan', '¥', 2, true, true, 70),
  ('OMR', 'ريال عماني', 'Omani Rial', 'ر.ع', 3, true, true, 80),
  ('KWD', 'دينار كويتي', 'Kuwaiti Dinar', 'د.ك', 3, true, true, 90),
  ('QAR', 'ريال قطري', 'Qatari Riyal', 'ر.ق', 2, true, true, 100),
  ('BHD', 'دينار بحريني', 'Bahraini Dinar', 'د.ب', 3, true, true, 110),
  ('JOD', 'دينار أردني', 'Jordanian Dinar', 'د.أ', 3, true, true, 120),
  ('EGP', 'جنيه مصري', 'Egyptian Pound', 'ج.م', 2, true, true, 130),
  ('TRY', 'ليرة تركية', 'Turkish Lira', '₺', 2, true, true, 140),
  ('INR', 'روبية هندية', 'Indian Rupee', '₹', 2, true, true, 150),
  ('JPY', 'ين ياباني', 'Japanese Yen', '¥', 0, true, true, 160),
  ('CHF', 'فرنك سويسري', 'Swiss Franc', 'CHF', 2, true, true, 170),
  ('CAD', 'دولار كندي', 'Canadian Dollar', 'C$', 2, true, true, 180),
  ('AUD', 'دولار أسترالي', 'Australian Dollar', 'A$', 2, true, true, 190)
ON CONFLICT (code) DO UPDATE
  SET is_active = true,
      is_system = true,
      updated_at = now();

COMMIT;
