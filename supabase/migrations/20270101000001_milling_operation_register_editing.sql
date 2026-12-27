-- سجلات الطحن: تعديل عملية الطحن وعكسها الكامل مع سجل نسخ.
--   1. أعمدة النسخ/آخر تعديل على milling_operation_costs (قفل تفاؤلي + شارة V2+).
--   2. توسيع invoice_revisions لنوع milling_operation مع سياسة قراءة لمخوّلي المطحنة.
BEGIN;

ALTER TABLE public.milling_operation_costs
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1 CHECK (revision_count >= 1),
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text,
  ADD COLUMN IF NOT EXISTS notes text;

COMMENT ON COLUMN public.milling_operation_costs.revision_count IS
  'Operation version (1 = original). Incremented on every audited edit from the milling runs register.';

DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname
    INTO v_conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
   WHERE n.nspname = 'public'
     AND t.relname = 'invoice_revisions'
     AND c.contype = 'c'
     AND pg_get_constraintdef(c.oid) ILIKE '%document_type%'
   LIMIT 1;

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.invoice_revisions DROP CONSTRAINT %I', v_conname);
  END IF;
END $$;

ALTER TABLE public.invoice_revisions
  ADD CONSTRAINT invoice_revisions_document_type_check
  CHECK (
    document_type IN (
      'sales_invoice',
      'purchase_invoice',
      'milling_intake',
      'milling_delivery',
      'milling_operation',
      'production_order'
    )
  );

DROP POLICY IF EXISTS invoice_revisions_read_finance ON public.invoice_revisions;
CREATE POLICY invoice_revisions_read_finance
  ON public.invoice_revisions
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_finance(auth.uid())
    OR public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
    OR (
      document_type IN ('milling_intake', 'milling_delivery', 'milling_operation')
      AND public.can_view_milling()
    )
    OR (
      document_type = 'production_order'
      AND (
        public.has_role(auth.uid(), 'warehouse'::public.app_role)
        OR public.is_staff(auth.uid())
      )
    )
  );

COMMIT;
