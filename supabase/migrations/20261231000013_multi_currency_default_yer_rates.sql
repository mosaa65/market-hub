-- Multi-currency defaults for the single-company installation.
-- Idempotent: preserve existing currency metadata and rates entered by users.

BEGIN;

INSERT INTO public.currencies
  (code, name_ar, name_en, symbol, decimal_places, is_active, is_system, sort_order)
VALUES
  ('YER', 'ريال يمني', 'Yemeni Rial', 'ر.ي', 2, true, true, 10)
ON CONFLICT (code) DO UPDATE
  SET is_active = true,
      is_system = true,
      sort_order = LEAST(public.currencies.sort_order, 10),
      updated_at = now();

-- Keep the legacy company setting and the currency catalog aligned.
UPDATE public.company_settings
   SET currency = 'YER',
       currency_symbol = COALESCE(NULLIF(btrim(currency_symbol), ''), 'ر.ي'),
       updated_at = now()
 WHERE id = 1;

-- Defaults mean: one unit of the foreign currency equals this many Yemeni Rials.
-- Do not overwrite a rate already entered for today; the rate history is append-only.
INSERT INTO public.exchange_rates
  (from_currency, to_currency, rate, effective_date, source, company_id)
SELECT v.from_currency, 'YER', v.rate, CURRENT_DATE, 'DEFAULT', NULL
  FROM (VALUES
    ('SAR'::char(3), 140::numeric),
    ('USD'::char(3), 520::numeric)
  ) AS v(from_currency, rate)
 WHERE EXISTS (SELECT 1 FROM public.currencies c WHERE c.code = v.from_currency)
   AND NOT EXISTS (
     SELECT 1
       FROM public.exchange_rates er
      WHERE er.from_currency = v.from_currency
        AND er.to_currency = 'YER'
        AND er.effective_date = CURRENT_DATE
        AND er.company_id IS NULL
   );

COMMIT;
