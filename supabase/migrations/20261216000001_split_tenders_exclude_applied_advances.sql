-- ============================================================================
-- Migration: 20261216000001_split_tenders_exclude_applied_advances.sql
-- Description:
--   Compare split tender rows with cash paid, excluding supplier/customer
--   advances already applied to the document. The document's paid field
--   includes both cash and applied advances.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.assert_payment_splits_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_split_total numeric := 0;
  v_paid numeric;
  v_total numeric;
  v_document_type text;
  v_document_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_document_type := OLD.document_type;
    v_document_id := OLD.document_id;
  ELSE
    v_document_type := NEW.document_type;
    v_document_id := NEW.document_id;
  END IF;

  SELECT round(coalesce(sum(amount), 0), 2)
    INTO v_split_total
    FROM public.payment_splits
   WHERE document_type = v_document_type
     AND document_id = v_document_id;

  IF v_document_type = 'purchase_invoice' THEN
    SELECT round(greatest(coalesce(pi.paid, 0) - coalesce(pi.advance_applied, 0), 0), 2),
           pi.total
      INTO v_paid, v_total
      FROM public.purchase_invoices pi
     WHERE pi.id = v_document_id;
  ELSE
    SELECT round(greatest(coalesce(si.paid, 0) - coalesce(si.advance_applied, 0), 0), 2),
           si.total
      INTO v_paid, v_total
      FROM public.milling_service_documents d
      JOIN public.sales_invoices si ON si.id = d.sales_invoice_id
     WHERE d.id = v_document_id;
  END IF;

  IF v_total IS NULL THEN
    RAISE EXCEPTION 'Record the document before its payment split';
  END IF;
  IF v_split_total > round(v_total, 2) THEN
    RAISE EXCEPTION 'Payment split total (%) exceeds the document total (%)',
      v_split_total, round(v_total, 2);
  END IF;
  IF v_split_total <> round(coalesce(v_paid, 0), 2) THEN
    RAISE EXCEPTION 'Payment split total (%) does not match the paid amount (%)',
      v_split_total, round(coalesce(v_paid, 0), 2);
  END IF;

  RETURN NULL;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
