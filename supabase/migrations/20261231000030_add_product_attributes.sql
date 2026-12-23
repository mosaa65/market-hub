-- `20261231000024_accounting_audit_fixes.sql` references NEW.attributes from
-- the product policy trigger, and purchasing reads it to preserve item class.
-- The column was missing from the base schema, so existing products need an
-- empty JSON value without changing any other product data.
BEGIN;

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS attributes jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMIT;
