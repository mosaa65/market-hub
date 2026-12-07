-- ============================================================================
-- Migration: 20261206000001_invoice_editing_revisions.sql
-- Description:
--   Add revision tracking and audit snapshots for editing sales and purchase
--   invoices (reverse & re-post pattern) with immutable invoice numbers and
--   strict split-payment balance validation on update.
-- ============================================================================

BEGIN;

-- 1. أعمدة تتبع التعديلات على جدولي الفواتير
ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

ALTER TABLE public.purchase_invoices
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

-- 2. جدول سجل مراجعات وتعديلات الفواتير (قبل / بعد + ربط القيود)
CREATE TABLE IF NOT EXISTS public.invoice_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type text NOT NULL CHECK (document_type IN ('sales_invoice', 'purchase_invoice')),
  document_id uuid NOT NULL,
  document_number text NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number >= 2),
  edit_reason text NOT NULL,
  edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  edited_at timestamptz NOT NULL DEFAULT now(),
  before_snapshot jsonb NOT NULL,
  after_snapshot jsonb NOT NULL,
  reversed_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  new_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  CONSTRAINT uq_invoice_revisions_doc_rev UNIQUE (document_type, document_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_invoice_revisions_doc_lookup
  ON public.invoice_revisions (document_type, document_id, revision_number DESC);

CREATE INDEX IF NOT EXISTS idx_invoice_revisions_edited_at
  ON public.invoice_revisions (edited_at DESC);

ALTER TABLE public.invoice_revisions ENABLE ROW LEVEL SECURITY;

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
  );

GRANT SELECT ON public.invoice_revisions TO authenticated;
GRANT ALL ON public.invoice_revisions TO service_role;

-- 3. حماية رقم الفاتورة من التغيير بعد الإنشاء
CREATE OR REPLACE FUNCTION public.tg_prevent_invoice_number_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
    RAISE EXCEPTION 'Invoice number cannot be modified after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_invoices_lock_number ON public.sales_invoices;
CREATE TRIGGER trg_sales_invoices_lock_number
  BEFORE UPDATE ON public.sales_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_invoice_number_change();

DROP TRIGGER IF EXISTS trg_purchase_invoices_lock_number ON public.purchase_invoices;
CREATE TRIGGER trg_purchase_invoices_lock_number
  BEFORE UPDATE ON public.purchase_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_invoice_number_change();

-- 4. التأكد من إعادة فحص توازن الدفع المجزأ إذا تغيّر المبلغ المدفوع عند التعديل
CREATE OR REPLACE FUNCTION public.assert_split_payment_document_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_document_id uuid := (to_jsonb(NEW) ->> 'id')::uuid;
  v_method text := to_jsonb(NEW) ->> 'payment_method';
  v_paid numeric := round(
    greatest(
      0,
      coalesce((to_jsonb(NEW) ->> 'paid')::numeric, 0) -
      coalesce((to_jsonb(NEW) ->> 'advance_applied')::numeric, 0)
    ),
    2
  );
  v_old_paid numeric := CASE
    WHEN TG_OP = 'UPDATE' THEN round(
      greatest(
        0,
        coalesce((to_jsonb(OLD) ->> 'paid')::numeric, 0) -
        coalesce((to_jsonb(OLD) ->> 'advance_applied')::numeric, 0)
      ),
      2
    )
    ELSE NULL
  END;
  v_count integer;
  v_split_total numeric;
  v_single_method text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(OLD) ->> 'payment_method') IS NOT DISTINCT FROM v_method
     AND v_old_paid IS NOT DISTINCT FROM v_paid
     AND v_method IS DISTINCT FROM 'split' THEN
    RETURN NEW;
  END IF;

  IF TG_ARGV[0] = 'sales' THEN
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.customer_payment_splits
     WHERE invoice_id = v_document_id;
  ELSIF TG_ARGV[0] = 'purchases' THEN
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.payment_splits
     WHERE document_type = 'purchase_invoice'
       AND document_id = v_document_id;
  ELSE
    RAISE EXCEPTION 'Unknown split payment document type: %', TG_ARGV[0]
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_method = 'split' AND v_count < 2 THEN
    RAISE EXCEPTION 'A split payment document requires at least two tender rows'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_method = 'split' AND v_split_total <> v_paid THEN
    RAISE EXCEPTION 'Split tender total (%) must equal document paid amount (%)',
      v_split_total, v_paid
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_method IS DISTINCT FROM 'split' AND v_count = 1
     AND v_split_total = v_paid AND v_single_method = v_method THEN
    RETURN NEW;
  END IF;
  IF v_method IS DISTINCT FROM 'split' AND v_count > 0 THEN
    RAISE EXCEPTION 'Tender rows require the document payment method to be split'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- 5. إضافة جدول المراجعات إلى البث الفوري إن أمكن
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.invoice_revisions;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

COMMIT;
