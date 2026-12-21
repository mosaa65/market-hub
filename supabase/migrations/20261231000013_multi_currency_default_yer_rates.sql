-- Multi-currency catalog bootstrap only.
-- The existing company base currency is historical accounting data and must
-- not be changed by a catalog migration. Exchange rates must be supplied by
-- an approved central source or an authorized audited manual entry; this
-- migration intentionally does not invent market rates.

BEGIN;

INSERT INTO public.currencies
  (code, name_ar, name_en, symbol, decimal_places, is_active, is_system, sort_order)
VALUES
  ('YER', 'الريال اليمني', 'Yemeni Rial', 'ر.ي', 2, true, true, 10)
ON CONFLICT (code) DO UPDATE
  SET is_active = true,
      is_system = true,
      sort_order = LEAST(public.currencies.sort_order, 10),
      updated_at = now();

COMMIT;
