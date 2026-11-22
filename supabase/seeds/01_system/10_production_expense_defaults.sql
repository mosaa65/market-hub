-- Directly attributable production and milling expense categories.
-- Eligibility comes from the dedicated chart-of-accounts branch, never a user flag.

BEGIN;

INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, notes)
SELECT a.name_ar, a.name_ar, seed.sort_order, true, a.id, seed.notes
  FROM (VALUES
    ('5251', 120, 'أجور قابلة للتحديد مباشرة لتشغيلة إنتاج واحدة.'),
    ('5252', 130, 'وقود مقاس ومستخدم مباشرة في تشغيلة إنتاج واحدة.'),
    ('5253', 140, 'مواد تعبئة غير مخزنية مخصصة لتشغيلة واحدة.'),
    ('5351', 150, 'عمالة يمكن تحديدها مباشرة لخدمة الطحن.'),
    ('5352', 160, 'طاقة أو وقود مقاس لنشاط خدمة الطحن.'),
    ('5353', 170, 'صيانة مخصصة لمعدات خدمة الطحن فقط.'),
    ('5354', 180, 'مواد تشغيل مباشرة لخدمة الطحن.')
  ) AS seed(account_code, sort_order, notes)
  JOIN public.accounts a ON a.code = seed.account_code
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active AND a.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       sort_order = EXCLUDED.sort_order,
       is_active = true,
       account_id = EXCLUDED.account_id,
       notes = EXCLUDED.notes;

DO $verify$
DECLARE
  v_missing text[];
BEGIN
  SELECT array_agg(seed.account_code)
    INTO v_missing
    FROM (VALUES ('5251'), ('5252'), ('5253'), ('5351'), ('5352'), ('5353'), ('5354')) seed(account_code)
    LEFT JOIN public.accounts a ON a.code = seed.account_code
    LEFT JOIN public.expense_categories c ON c.account_id = a.id AND c.is_active
   WHERE a.id IS NULL OR c.id IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Direct expense category setup is incomplete for accounts: %', array_to_string(v_missing, ', ');
  END IF;
END;
$verify$;

COMMIT;