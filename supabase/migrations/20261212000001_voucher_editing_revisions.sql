-- ============================================================================
-- Migration: 20261211000001_voucher_editing_revisions.sql
-- Description:
--   تعديل سندات القبض (العملاء) وسندات الصرف (الموردين) والسندات العامة المرحّلة
--   بنفس نمط تعديل الفواتير: عكس القيد وإعادة الترحيل (Reverse & Re-post).
--
--   1. أعمدة تتبع المراجعات على جداول السندات الثلاثة.
--   2. رقم سند قبض محفوظ على customer_payments (كان يُولَّد ولا يُحفظ).
--   3. جدول supplier_payment_allocations لتوثيق فواتير المشتريات التي سددها كل سند صرف
--      حتى يمكن عكسها بدقة عند التعديل.
--   4. جدول voucher_revisions (لقطة قبل/بعد + القيد المعكوس والقيد الجديد).
--   5. حماية أرقام السندات من التغيير بعد الإنشاء.
--
--   كل التغييرات إضافية: لا يُحذف أو يُعاد كتابة أي سند أو قيد أو حركة دفتر قائمة.
-- ============================================================================

BEGIN;

-- 1. أعمدة تتبع التعديلات
ALTER TABLE public.customer_payments
  ADD COLUMN IF NOT EXISTS receipt_number text,
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

ALTER TABLE public.supplier_payments
  ADD COLUMN IF NOT EXISTS allocation_tracking boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

ALTER TABLE public.treasury_vouchers
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

COMMENT ON COLUMN public.customer_payments.receipt_number IS
  'رقم سند القبض الرسمي المولّد من fn_next_document_number(customer_receipt)؛ لا يتغير بعد الإنشاء.';
COMMENT ON COLUMN public.supplier_payments.allocation_tracking IS
  'True فقط لسندات الصرف التي حُفظت تخصيصاتها في supplier_payment_allocations؛ السندات الأقدم تقبل التعديل الوصفي فقط.';

-- 2. تخصيصات سندات الصرف على فواتير المشتريات
CREATE TABLE IF NOT EXISTS public.supplier_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES public.supplier_payments(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES public.purchase_invoices(id) ON DELETE RESTRICT,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT supplier_payment_allocations_payment_invoice_key UNIQUE (payment_id, invoice_id)
);

CREATE INDEX IF NOT EXISTS supplier_payment_allocations_supplier_idx
  ON public.supplier_payment_allocations (supplier_id, created_at, id);
CREATE INDEX IF NOT EXISTS supplier_payment_allocations_invoice_idx
  ON public.supplier_payment_allocations (invoice_id, created_at, id);

ALTER TABLE public.supplier_payment_allocations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS supplier_payment_allocations_read ON public.supplier_payment_allocations;
CREATE POLICY supplier_payment_allocations_read
  ON public.supplier_payment_allocations FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

GRANT SELECT ON public.supplier_payment_allocations TO authenticated;
GRANT ALL ON public.supplier_payment_allocations TO service_role;

COMMENT ON TABLE public.supplier_payment_allocations IS
  'تخصيصات سندات الصرف على فواتير المشتريات؛ تُكتب ذرياً عند إنشاء السند أو تعديله وتُستخدم لعكس السداد بدقة.';

-- 3. سجل مراجعات السندات
CREATE TABLE IF NOT EXISTS public.voucher_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type text NOT NULL
    CHECK (document_type IN ('customer_payment', 'supplier_payment', 'treasury_voucher')),
  document_id uuid NOT NULL,
  document_number text NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number >= 2),
  edit_kind text NOT NULL CHECK (edit_kind IN ('descriptive', 'financial')),
  edit_reason text NOT NULL,
  edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  edited_at timestamptz NOT NULL DEFAULT now(),
  before_snapshot jsonb NOT NULL,
  after_snapshot jsonb NOT NULL,
  reversed_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  new_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  CONSTRAINT uq_voucher_revisions_doc_rev UNIQUE (document_type, document_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_voucher_revisions_doc_lookup
  ON public.voucher_revisions (document_type, document_id, revision_number DESC);
CREATE INDEX IF NOT EXISTS idx_voucher_revisions_edited_at
  ON public.voucher_revisions (edited_at DESC);

ALTER TABLE public.voucher_revisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voucher_revisions_read_finance ON public.voucher_revisions;
CREATE POLICY voucher_revisions_read_finance
  ON public.voucher_revisions FOR SELECT TO authenticated
  USING (
    public.can_read_finance(auth.uid())
    OR public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

GRANT SELECT ON public.voucher_revisions TO authenticated;
GRANT ALL ON public.voucher_revisions TO service_role;

-- 4. حماية أرقام السندات من التغيير بعد الإنشاء
CREATE OR REPLACE FUNCTION public.tg_prevent_voucher_number_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_col text := TG_ARGV[0];
  v_old text := to_jsonb(OLD) ->> v_col;
  v_new text := to_jsonb(NEW) ->> v_col;
BEGIN
  -- يُسمح بتعبئة الرقم مرة واحدة إذا كان فارغاً، ويُمنع تغييره بعد ذلك
  IF v_old IS NOT NULL AND v_new IS DISTINCT FROM v_old THEN
    RAISE EXCEPTION 'Voucher number cannot be modified after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customer_payments_lock_number ON public.customer_payments;
CREATE TRIGGER trg_customer_payments_lock_number
  BEFORE UPDATE ON public.customer_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_voucher_number_change('receipt_number');

DROP TRIGGER IF EXISTS trg_supplier_payments_lock_number ON public.supplier_payments;
CREATE TRIGGER trg_supplier_payments_lock_number
  BEFORE UPDATE ON public.supplier_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_voucher_number_change('voucher_number');

DROP TRIGGER IF EXISTS trg_treasury_vouchers_lock_number ON public.treasury_vouchers;
CREATE TRIGGER trg_treasury_vouchers_lock_number
  BEFORE UPDATE ON public.treasury_vouchers
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_prevent_voucher_number_change('voucher_number');

REVOKE ALL ON FUNCTION public.tg_prevent_voucher_number_change() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tg_prevent_voucher_number_change() TO service_role;

-- 5. البث الفوري لسجل المراجعات إن وُجد
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.voucher_revisions;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
