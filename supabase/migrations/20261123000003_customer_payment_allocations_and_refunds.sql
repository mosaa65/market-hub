-- Persist customer receipt-to-invoice allocations and identify cash refunds.
-- This is additive: it keeps every existing payment, ledger, and journal row.

ALTER TABLE public.customer_payments
  ADD COLUMN transaction_type text NOT NULL DEFAULT 'receipt';
ALTER TABLE public.customer_payments
  ADD COLUMN allocation_tracking boolean NOT NULL DEFAULT false;

ALTER TABLE public.customer_payments
  ADD CONSTRAINT customer_payments_transaction_type_check
  CHECK (transaction_type IN ('receipt', 'advance', 'refund'));

-- Tag old refunds from their existing audit marker. Amounts and ledger entries
-- are intentionally not rewritten by this schema migration.
UPDATE public.customer_payments p
   SET transaction_type = 'refund'
 WHERE EXISTS (
   SELECT 1 FROM public.customer_ledger l
    WHERE l.reference_type = 'customer_payment'
      AND l.reference_id = p.id
      AND l.source_key = 'customer_refund:' || p.id::text
 );

-- Legacy refund code wrote its customer-ledger side as a credit, although the
-- posted journal already debited customer advances and credited cash/bank.
-- Preserve the original row and append a debit of twice the amount. Its net
-- effect with the old credit equals the correct refund debit, without rewriting
-- historical rows or changing the already-correct journal.
INSERT INTO public.customer_ledger (
  customer_id, entry_type, debit, credit, reference_id, reference_type,
  occurred_at, created_by, source_key, note
)
SELECT l.customer_id, 'adjustment', l.credit * 2, 0, l.reference_id,
       'customer_payment', l.occurred_at, l.created_by,
       'customer_refund_sign_fix:' || p.id::text,
       'تصحيح إشارة استرداد قديم: عكس القيد الدائن الخاطئ وإثبات أثر السحب'
  FROM public.customer_payments p
  JOIN public.customer_ledger l
    ON l.reference_type = 'customer_payment'
   AND l.reference_id = p.id
   AND l.source_key = 'customer_refund:' || p.id::text
 WHERE p.transaction_type = 'refund'
   AND l.credit > 0
   AND NOT EXISTS (
     SELECT 1 FROM public.customer_ledger fix
      WHERE fix.source_key = 'customer_refund_sign_fix:' || p.id::text
   );

UPDATE public.customers c
   SET balance = coalesce(ledger.balance, 0), updated_at = now()
  FROM (
    SELECT l.customer_id, round(sum(l.debit - l.credit), 2) AS balance
      FROM public.customer_ledger l
     WHERE l.customer_id IN (
       SELECT fixed.customer_id FROM public.customer_ledger fixed
        WHERE fixed.source_key LIKE 'customer_refund_sign_fix:%'
     )
     GROUP BY l.customer_id
  ) ledger
 WHERE c.id = ledger.customer_id;

CREATE UNIQUE INDEX customer_payments_id_customer_uidx
  ON public.customer_payments(id, customer_id);
CREATE UNIQUE INDEX sales_invoices_id_customer_uidx
  ON public.sales_invoices(id, customer_id);

CREATE TABLE public.customer_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES public.customer_payments(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES public.sales_invoices(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT customer_payment_allocations_payment_invoice_key UNIQUE (payment_id, invoice_id),
  CONSTRAINT customer_payment_allocations_payment_party_fkey
    FOREIGN KEY (payment_id, customer_id)
    REFERENCES public.customer_payments(id, customer_id) ON DELETE RESTRICT,
  CONSTRAINT customer_payment_allocations_invoice_party_fkey
    FOREIGN KEY (invoice_id, customer_id)
    REFERENCES public.sales_invoices(id, customer_id) ON DELETE RESTRICT
);

CREATE INDEX customer_payment_allocations_customer_idx
  ON public.customer_payment_allocations(customer_id, created_at, id);
CREATE INDEX customer_payment_allocations_invoice_idx
  ON public.customer_payment_allocations(invoice_id, created_at, id);

-- Existing customer_payment rows are real receipts too. Track their unused
-- credit so a later sale can consume it and preserve which voucher funded it.
UPDATE public.customer_payments
   SET allocation_tracking = true
 WHERE transaction_type <> 'refund';

ALTER TABLE public.customer_payment_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS customer_payment_allocations_read
  ON public.customer_payment_allocations;
CREATE POLICY customer_payment_allocations_read
  ON public.customer_payment_allocations FOR SELECT TO authenticated
  USING (
    public.can_read_finance(auth.uid())
    OR public.has_role(auth.uid(), 'cashier'::public.app_role)
  );

GRANT SELECT ON public.customer_payment_allocations TO authenticated;
GRANT ALL ON public.customer_payment_allocations TO service_role;

-- Preserve only explicit historical links. We do not infer allocations from
-- today's invoice balances, since that makes old voucher links change over time.
INSERT INTO public.customer_payment_allocations
  (customer_id, payment_id, invoice_id, amount, created_at, created_by)
SELECT p.customer_id, p.id, p.invoice_id, p.amount, p.created_at, p.created_by
  FROM public.customer_payments p
  JOIN public.sales_invoices i ON i.id = p.invoice_id AND i.customer_id = p.customer_id
 WHERE p.transaction_type <> 'refund'
ON CONFLICT (payment_id, invoice_id) DO NOTHING;

COMMENT ON TABLE public.customer_payment_allocations IS
  'Immutable customer receipt allocations to invoices; profile views use these rows instead of recalculating FIFO from current balances.';
