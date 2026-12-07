BEGIN;

-- Compatibility guard for databases whose 009 ledger migration was already
-- applied before costing_scope existed in the live schema.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS costing_scope text;

UPDATE public.accounts
   SET costing_scope = 'GENERAL'
 WHERE costing_scope IS NULL;

ALTER TABLE public.accounts
  ALTER COLUMN costing_scope SET DEFAULT 'GENERAL',
  ALTER COLUMN costing_scope SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'accounts_costing_scope_check'
      AND conrelid = 'public.accounts'::regclass
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_costing_scope_check
      CHECK (costing_scope IN ('GENERAL', 'MANUFACTURING', 'MILLING_SERVICE'));
  END IF;
END $$;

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
