BEGIN;

-- The 5252 production category was inherited from the old shared
-- "electricity and fuel" category. There are no expense lines on this
-- category yet, so clarify its direct-use purpose without changing history.
UPDATE public.expense_categories c
   SET name = 'Production direct measured fuel',
       name_ar = 'وقود وديزل مقاس للتشغيلة',
       notes = 'وقود يمكن قياسه وربطه مباشرة بتشغيلة إنتاج واحدة؛ الكهرباء المشتركة تسجل ضمن المصروفات العامة.'
  FROM public.accounts a
 WHERE a.id = c.account_id
   AND a.code = '5252'
   AND c.is_active;

COMMIT;
