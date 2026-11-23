-- Keep an immutable trace when opening credit is applied to old or new sales
-- invoices. These allocations annotate already-posted opening credit and do
-- not create another customer-ledger movement.
CREATE TABLE public.customer_opening_credit_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  opening_balance_id uuid NOT NULL REFERENCES public.opening_balance_documents(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES public.sales_invoices(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT customer_opening_credit_allocation_source_invoice_key
    UNIQUE (opening_balance_id, invoice_id)
);

CREATE INDEX customer_opening_credit_allocations_customer_idx
  ON public.customer_opening_credit_allocations(customer_id, created_at, id);
CREATE INDEX customer_opening_credit_allocations_invoice_idx
  ON public.customer_opening_credit_allocations(invoice_id, created_at, id);

ALTER TABLE public.customer_opening_credit_allocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY customer_opening_credit_allocations_read
  ON public.customer_opening_credit_allocations FOR SELECT TO authenticated
  USING (
    public.can_read_finance(auth.uid())
    OR public.has_role(auth.uid(), 'cashier'::public.app_role)
  );

GRANT SELECT ON public.customer_opening_credit_allocations TO authenticated;
GRANT ALL ON public.customer_opening_credit_allocations TO service_role;

COMMENT ON TABLE public.customer_opening_credit_allocations IS
  'Opening-credit source allocation to customer invoices. Records which opening credit covered each invoice without posting a second ledger movement.';
