BEGIN;

-- Remove only invalid setup rows that have never been used by an expense.
-- Any category referenced by current or legacy expense records is preserved.
DELETE FROM public.expense_categories c
 USING public.accounts a
 WHERE a.id = c.account_id
   AND (
     a.code IN ('5111', '5611', '5811', '5911', '5921')
     OR (
       a.costing_scope = 'MANUFACTURING'
       AND (c.name IS DISTINCT FROM a.name_ar OR c.name_ar IS DISTINCT FROM a.name_ar)
     )
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.expense_lines l WHERE l.category_id = c.id
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.expenses e WHERE e.category_id = c.id
   );

COMMIT;
