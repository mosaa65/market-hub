-- Link every tender row in one customer split receipt to the same receipt
-- group and the single journal entry posted for that receipt.
BEGIN;

ALTER TABLE public.customer_payments
  ADD COLUMN IF NOT EXISTS payment_group_id uuid,
  ADD COLUMN IF NOT EXISTS journal_entry_id uuid REFERENCES public.journal_entries(id);

CREATE INDEX IF NOT EXISTS ix_customer_payments_payment_group
  ON public.customer_payments (payment_group_id);

CREATE INDEX IF NOT EXISTS ix_customer_payments_journal_entry
  ON public.customer_payments (journal_entry_id);

COMMENT ON COLUMN public.customer_payments.payment_group_id IS
  'Shared receipt identifier for all tender rows in one split customer receipt.';
COMMENT ON COLUMN public.customer_payments.journal_entry_id IS
  'The single journal entry posted for the receipt group.';

COMMIT;
