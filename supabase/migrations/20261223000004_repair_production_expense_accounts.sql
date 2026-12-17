-- Restore system production and milling expense accounts/categories.
-- Assign costing_scope explicitly because some live databases may lack the
-- account-scope trigger. Safe to re-run; preserves existing account IDs.
BEGIN;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable,
   is_active, requires_reconciliation, costing_scope, notes)
SELECT seed.code, seed.name_ar, 'EXPENSE', parent.id,
       true, false, true, false, seed.costing_scope, seed.notes
  FROM (VALUES
    ('5250', 'تكاليف التصنيع والإنتاج', '5100', 'MANUFACTURING', 'حساب تجميعي للتكاليف المباشرة القابلة للإسناد إلى إنتاج مخزون المنشأة.'),
    ('5350', 'تكاليف خدمة الطحن', '5300', 'MILLING_SERVICE', 'حساب تجميعي للتكاليف المقاسة لنشاط خدمة الطحن.')
  ) AS seed(code, name_ar, parent_code, costing_scope, notes)
  JOIN public.accounts parent ON parent.code = seed.parent_code
ON CONFLICT (code) DO UPDATE
   SET parent_id = EXCLUDED.parent_id,
       name_ar = EXCLUDED.name_ar,
       account_type = EXCLUDED.account_type,
       is_system = true,
       is_postable = false,
       is_active = true,
       costing_scope = EXCLUDED.costing_scope,
       notes = EXCLUDED.notes;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable,
   is_active, requires_reconciliation, costing_scope, notes)
SELECT seed.code, seed.name_ar, 'EXPENSE', parent.id,
       true, true, true, false, seed.costing_scope, seed.notes
  FROM (VALUES
    ('5251', 'أجور عمالة الإنتاج', '5250', 'MANUFACTURING', 'أجر يمكن تحديده مباشرة لتشغيلة إنتاج واحدة.'),
    ('5252', 'وقود وديزل مباشر للإنتاج', '5250', 'MANUFACTURING', 'وقود مقاس ومستخدم مباشرة لتشغيلة إنتاج واحدة.'),
    ('5253', 'مواد تعبئة غير مخزنية للإنتاج', '5250', 'MANUFACTURING', 'مواد تعبئة غير مدارة كمخزون ومخصصة لتشغيلة واحدة.'),
    ('5351', 'عمالة خدمة الطحن', '5350', 'MILLING_SERVICE', 'عمالة يمكن تحديدها مباشرة لخدمة الطحن.'),
    ('5352', 'طاقة ووقود خدمة الطحن', '5350', 'MILLING_SERVICE', 'طاقة أو وقود مقاس لنشاط خدمة الطحن.'),
    ('5353', 'صيانة معدات خدمة الطحن', '5350', 'MILLING_SERVICE', 'صيانة مخصصة لمعدات خدمة الطحن فقط.'),
    ('5354', 'مواد تشغيل خدمة الطحن', '5350', 'MILLING_SERVICE', 'مواد تشغيل مباشرة لخدمة الطحن.')
  ) AS seed(code, name_ar, parent_code, costing_scope, notes)
  JOIN public.accounts parent ON parent.code = seed.parent_code
ON CONFLICT (code) DO UPDATE
   SET parent_id = EXCLUDED.parent_id,
       name_ar = EXCLUDED.name_ar,
       account_type = EXCLUDED.account_type,
       is_system = true,
       is_postable = true,
       is_active = true,
       costing_scope = EXCLUDED.costing_scope,
       notes = EXCLUDED.notes;

INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, notes)
SELECT account.name_ar, account.name_ar, seed.sort_order, true, account.id, seed.notes
  FROM (VALUES
    ('5251', 120, 'أجور قابلة للتحديد مباشرة لتشغيلة إنتاج واحدة.'),
    ('5252', 130, 'وقود مقاس ومستخدم مباشرة في تشغيلة إنتاج واحدة.'),
    ('5253', 140, 'مواد تعبئة غير مخزنية مخصصة لتشغيلة واحدة.'),
    ('5351', 150, 'عمالة يمكن تحديدها مباشرة لخدمة الطحن.'),
    ('5352', 160, 'طاقة أو وقود مقاس لنشاط خدمة الطحن.'),
    ('5353', 170, 'صيانة مخصصة لمعدات خدمة الطحن.'),
    ('5354', 180, 'مواد تشغيل مباشرة لخدمة الطحن.')
  ) AS seed(account_code, sort_order, notes)
  JOIN public.accounts account ON account.code = seed.account_code
   AND account.account_type::text = 'EXPENSE'
   AND account.is_active AND account.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       sort_order = EXCLUDED.sort_order,
       is_active = true,
       account_id = EXCLUDED.account_id,
       notes = EXCLUDED.notes;

DO $verify$
DECLARE
  missing_codes text[];
BEGIN
  SELECT array_agg(required.code ORDER BY required.code)
    INTO missing_codes
    FROM (VALUES
      ('5251', 'MANUFACTURING'), ('5252', 'MANUFACTURING'), ('5253', 'MANUFACTURING'),
      ('5351', 'MILLING_SERVICE'), ('5352', 'MILLING_SERVICE'),
      ('5353', 'MILLING_SERVICE'), ('5354', 'MILLING_SERVICE')
    ) AS required(code, costing_scope)
    LEFT JOIN public.accounts account ON account.code = required.code
    LEFT JOIN public.expense_categories category
      ON category.account_id = account.id AND category.is_active
   WHERE account.id IS NULL
      OR account.account_type::text <> 'EXPENSE'
      OR NOT account.is_active
      OR NOT account.is_postable
      OR account.costing_scope <> required.costing_scope
      OR category.id IS NULL;

  IF missing_codes IS NOT NULL THEN
    RAISE EXCEPTION 'Production/milling expense account/category setup is incomplete: %',
      array_to_string(missing_codes, ', ');
  END IF;
END;
$verify$;

COMMIT;
