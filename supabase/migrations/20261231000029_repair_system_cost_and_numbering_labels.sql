-- Repair system-owned production/milling accounts and Arabic labels on existing databases.
-- Customer rows, journal lines, document numbers, prefixes, and sequence values are untouched.
BEGIN;

-- Reconcile system production and milling cost accounts while preserving their IDs.
-- If the parent chart has not been seeded yet (fresh install), the regular system
-- seed pass creates these rows after migrations.
INSERT INTO public.accounts AS existing_account
  (code, name_ar, account_type, parent_id, is_system, is_postable,
   is_active, requires_reconciliation, costing_scope, notes)
SELECT seed.code, seed.name_ar, 'EXPENSE', parent.id,
       true, false, true, false, seed.costing_scope, seed.notes
  FROM (VALUES
    ('5250', 'تكاليف التصنيع والإنتاج', '5100', 'MANUFACTURING', 'حساب تجميعي للتكاليف المباشرة القابلة للإسناد إلى إنتاج مخزون المنشأة.'),
    ('5350', 'تكاليف خدمة الطحن', '5300', 'MILLING_SERVICE', 'حساب تجميعي للتكاليف المقاسة لنشاط خدمة الطحن.')
  ) AS seed(code, name_ar, parent_code, costing_scope, notes)
  JOIN public.accounts parent ON parent.code = seed.parent_code AND parent.is_system
ON CONFLICT (code) DO UPDATE
   SET parent_id = EXCLUDED.parent_id,
       name_ar = EXCLUDED.name_ar,
       account_type = EXCLUDED.account_type,
       is_system = true,
       is_postable = false,
       is_active = true,
       requires_reconciliation = false,
       costing_scope = EXCLUDED.costing_scope,
       notes = EXCLUDED.notes
 WHERE existing_account.is_system;

INSERT INTO public.accounts AS existing_account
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
  JOIN public.accounts parent ON parent.code = seed.parent_code AND parent.is_system
ON CONFLICT (code) DO UPDATE
   SET parent_id = EXCLUDED.parent_id,
       name_ar = EXCLUDED.name_ar,
       account_type = EXCLUDED.account_type,
       is_system = true,
       is_postable = true,
       is_active = true,
       requires_reconciliation = false,
       costing_scope = EXCLUDED.costing_scope,
       notes = EXCLUDED.notes
 WHERE existing_account.is_system;

UPDATE public.expense_categories category
   SET name = CASE
         WHEN NOT EXISTS (
           SELECT 1 FROM public.expense_categories other_category
            WHERE other_category.name = account.name_ar
              AND other_category.id <> category.id
         ) THEN account.name_ar
         ELSE category.name
       END,
       name_ar = account.name_ar,
       sort_order = seed.sort_order,
       is_active = true,
       notes = seed.notes
  FROM public.accounts account
  JOIN (VALUES
    ('5251', 120, 'أجور قابلة للتحديد مباشرة لتشغيلة إنتاج واحدة.'),
    ('5252', 130, 'وقود مقاس ومستخدم مباشرة في تشغيلة إنتاج واحدة.'),
    ('5253', 140, 'مواد تعبئة غير مخزنية مخصصة لتشغيلة واحدة.'),
    ('5351', 150, 'عمالة يمكن تحديدها مباشرة لخدمة الطحن.'),
    ('5352', 160, 'طاقة أو وقود خدمة الطحن.'),
    ('5353', 170, 'صيانة مخصصة لمعدات خدمة الطحن.'),
    ('5354', 180, 'مواد تشغيل مباشرة لخدمة الطحن.')
  ) AS seed(account_code, sort_order, notes) ON seed.account_code = account.code
 WHERE category.account_id = account.id
   AND account.is_system
   AND account.account_type::text = 'EXPENSE'
   AND account.is_active
   AND account.is_postable;

INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, notes)
SELECT account.name_ar, account.name_ar, seed.sort_order, true, account.id, seed.notes
  FROM (VALUES
    ('5251', 120, 'أجور قابلة للتحديد مباشرة لتشغيلة إنتاج واحدة.'),
    ('5252', 130, 'وقود مقاس ومستخدم مباشرة في تشغيلة إنتاج واحدة.'),
    ('5253', 140, 'مواد تعبئة غير مخزنية مخصصة لتشغيلة واحدة.'),
    ('5351', 150, 'عمالة يمكن تحديدها مباشرة لخدمة الطحن.'),
    ('5352', 160, 'طاقة أو وقود خدمة الطحن.'),
    ('5353', 170, 'صيانة مخصصة لمعدات خدمة الطحن.'),
    ('5354', 180, 'مواد تشغيل مباشرة لخدمة الطحن.')
  ) AS seed(account_code, sort_order, notes)
  JOIN public.accounts account ON account.code = seed.account_code
   AND account.is_system
   AND account.account_type::text = 'EXPENSE'
   AND account.is_active
   AND account.is_postable
 WHERE NOT EXISTS (
   SELECT 1 FROM public.expense_categories category
    WHERE category.account_id = account.id
 )
ON CONFLICT (name) DO NOTHING;

-- Store canonical UTF-8 text as hex so the repair itself remains transport-safe.
-- Update only values showing common encoding damage; valid customer labels survive.
UPDATE public.document_numbering AS numbering
   SET label_ar = repair.label_ar
  FROM (VALUES
    ('hr_advance', convert_from(decode('d8b3d986d8af20d8b3d984d981d8a920d8b1d8a7d8aad8a8', 'hex'), 'UTF8')),
    ('hr_bonus', convert_from(decode('d8b3d986d8af20d985d983d8a7d981d8a3d8a920d985d988d8b8d981', 'hex'), 'UTF8')),
    ('hr_deduction', convert_from(decode('d8b3d986d8af20d8aed8b5d98520d8b1d8a7d8aad8a8', 'hex'), 'UTF8')),
    ('hr_loan', convert_from(decode('d8b3d986d8af20d982d8b1d8b620d985d988d8b8d981', 'hex'), 'UTF8')),
    ('hr_payroll_payment', convert_from(decode('d8b3d986d8af20d8afd981d8b9d8a920d8b1d988d8a7d8aad8a8', 'hex'), 'UTF8')),
    ('hr_salary_payment', convert_from(decode('d8b3d986d8af20d8b5d8b1d98120d8b1d8a7d8aad8a8', 'hex'), 'UTF8')),
    ('owner_drawing', convert_from(decode('d8b3d986d8af20d985d8b3d8add988d8a8d8a7d8aa20d8a7d984d985d8a7d984d983', 'hex'), 'UTF8')),
    ('treasury_transfer', convert_from(decode('d8b3d986d8af20d8aad8add988d98ad98420d985d8a7d984d98a', 'hex'), 'UTF8'))
  ) AS repair(document_type, label_ar)
 WHERE numbering.document_type = repair.document_type
   AND numbering.scope = 'global'
   AND numbering.label_ar IS DISTINCT FROM repair.label_ar
   AND (
     numbering.label_ar LIKE '%?%'
     OR position(chr(65533) IN numbering.label_ar) > 0
     OR position(chr(194) IN numbering.label_ar) > 0
     OR position(chr(195) IN numbering.label_ar) > 0
     OR position(chr(216) IN numbering.label_ar) > 0
     OR position(chr(217) IN numbering.label_ar) > 0
   );

COMMIT;
