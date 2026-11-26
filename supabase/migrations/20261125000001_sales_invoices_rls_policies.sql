-- Re-grant full DML to authenticated for sales_invoices and sales_invoice_items
-- with proper RLS policies for staff, matching purchase_invoices and other core tables.

DO $$
BEGIN
  -- 1. Ensure authenticated has full table rights
  GRANT SELECT, INSERT, UPDATE ON TABLE public.sales_invoices TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sales_invoice_items TO authenticated;

  -- 2. Drop existing insert/manage policies if any
  DROP POLICY IF EXISTS "sale_staff_manage" ON public.sales_invoices;
  DROP POLICY IF EXISTS "sale_staff_insert" ON public.sales_invoices;
  DROP POLICY IF EXISTS "sale_staff_update" ON public.sales_invoices;

  -- 3. Create RLS policies for sales_invoices
  CREATE POLICY "sale_staff_insert" ON public.sales_invoices
    FOR INSERT TO authenticated
    WITH CHECK (public.is_staff(auth.uid()));

  CREATE POLICY "sale_staff_update" ON public.sales_invoices
    FOR UPDATE TO authenticated
    USING (public.is_staff(auth.uid()))
    WITH CHECK (public.is_staff(auth.uid()));

  -- 4. Create RLS policies for sales_invoice_items
  DROP POLICY IF EXISTS "sale_item_staff_insert" ON public.sales_invoice_items;
  DROP POLICY IF EXISTS "sale_item_staff_update" ON public.sales_invoice_items;
  DROP POLICY IF EXISTS "sale_item_staff_delete" ON public.sales_invoice_items;

  CREATE POLICY "sale_item_staff_insert" ON public.sales_invoice_items
    FOR INSERT TO authenticated
    WITH CHECK (public.is_staff(auth.uid()));

  CREATE POLICY "sale_item_staff_update" ON public.sales_invoice_items
    FOR UPDATE TO authenticated
    USING (public.is_staff(auth.uid()))
    WITH CHECK (public.is_staff(auth.uid()));

  CREATE POLICY "sale_item_staff_delete" ON public.sales_invoice_items
    FOR DELETE TO authenticated
    USING (public.is_staff(auth.uid()));

END $$;
