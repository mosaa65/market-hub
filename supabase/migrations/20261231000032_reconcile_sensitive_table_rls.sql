-- Reapply the sensitive-table RLS policy set on databases whose version 28
-- was already used by the milling-packaging migration before the version
-- collision was resolved in the source tree.
BEGIN;

ALTER TABLE public.expense_approval_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_approval_rules_staff_read ON public.expense_approval_rules;
CREATE POLICY expense_approval_rules_staff_read
  ON public.expense_approval_rules FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS expense_approval_rules_manage ON public.expense_approval_rules;
CREATE POLICY expense_approval_rules_manage
  ON public.expense_approval_rules FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.expense_ledger_account_mappings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_ledger_account_mappings_staff_read ON public.expense_ledger_account_mappings;
CREATE POLICY expense_ledger_account_mappings_staff_read
  ON public.expense_ledger_account_mappings FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS expense_ledger_account_mappings_manage ON public.expense_ledger_account_mappings;
CREATE POLICY expense_ledger_account_mappings_manage
  ON public.expense_ledger_account_mappings FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.purchase_return_item_batch_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS purchase_return_item_batch_allocations_staff_read ON public.purchase_return_item_batch_allocations;
CREATE POLICY purchase_return_item_batch_allocations_staff_read
  ON public.purchase_return_item_batch_allocations FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

ALTER TABLE public.sales_invoice_item_batch_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sales_invoice_item_batch_allocations_staff_read ON public.sales_invoice_item_batch_allocations;
CREATE POLICY sales_invoice_item_batch_allocations_staff_read
  ON public.sales_invoice_item_batch_allocations FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

ALTER TABLE public.sales_return_item_batch_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sales_return_item_batch_allocations_staff_read ON public.sales_return_item_batch_allocations;
CREATE POLICY sales_return_item_batch_allocations_staff_read
  ON public.sales_return_item_batch_allocations FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

COMMIT;
