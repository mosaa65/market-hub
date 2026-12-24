BEGIN;

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS allow_negative_production boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_settings.allow_negative_production IS
  'Allows tracked company production material issues to create negative stock only for non-batch-tracked materials; does not affect sales, customer-owned stock, milling fuel, transfers, or adjustments.';

COMMIT;
