-- ============================================================================
-- Migration: 20261207000003_milling_document_editing_revisions.sql
-- Description:
--   Add revision tracking, immutable document-number guards, and audit snapshot
--   support on public.invoice_revisions for editing milling intake vouchers
--   (milling_service_documents + custody_ledger + linked fee sales_invoice)
--   and milling delivery vouchers (custody_ledger DELIVERY vouchers).
-- ============================================================================

BEGIN;

-- 1. أعمدة تتبع التعديلات على مستندات استلام المطحنة وسجل الأمانات
ALTER TABLE public.milling_service_documents
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

ALTER TABLE public.custody_ledger
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

-- 2. توسيع أنواع المستندات في جدول المراجعات الموحّد لتشمل سندات المطحنة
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
      'milling_delivery'
    )
  );

-- فهرس مساعد لقراءة تعديلات سندات التسليم حسب رقم السند أو معرفه
CREATE INDEX IF NOT EXISTS idx_custody_ledger_entry_doc_number
  ON public.custody_ledger (entry_type, doc_number)
  WHERE doc_number IS NOT NULL;

-- 3. توسيع سياسة القراءة على جدول المراجعات لتشمل مخوّلي عرض المطحنة لأنواع المطحنة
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
      document_type IN ('milling_intake', 'milling_delivery')
      AND public.can_view_milling()
    )
  );

-- 4. حماية أرقام مستندات المطحنة وسندات الأمانات من التغيير بعد الإنشاء
CREATE OR REPLACE FUNCTION public.tg_prevent_milling_doc_number_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.document_number IS DISTINCT FROM OLD.document_number THEN
    RAISE EXCEPTION 'Milling document number cannot be modified after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_milling_service_docs_lock_number ON public.milling_service_documents;
CREATE TRIGGER trg_milling_service_docs_lock_number
  BEFORE UPDATE ON public.milling_service_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_milling_doc_number_change();

CREATE OR REPLACE FUNCTION public.tg_prevent_custody_doc_number_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.doc_number IS NOT NULL AND NEW.doc_number IS DISTINCT FROM OLD.doc_number THEN
    RAISE EXCEPTION 'Custody voucher number cannot be modified after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_custody_ledger_lock_number ON public.custody_ledger;
CREATE TRIGGER trg_custody_ledger_lock_number
  BEFORE UPDATE ON public.custody_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_custody_doc_number_change();

COMMIT;
