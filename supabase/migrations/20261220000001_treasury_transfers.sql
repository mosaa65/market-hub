-- ============================================================================
-- التحويلات المالية بين الأوعية (صندوق ↔ بنك ↔ محفظة)
-- ----------------------------------------------------------------------------
-- قبل هذا الترحيل لم يكن في النظام أي مستند لنقل النقدية بين الأوعية المالية،
-- وكان زر «التحويلات المالية» يفتح شاشة تحويل المخزون بالخطأ.
-- بعده:
--   • جدول treasury_transfers: مستند تحويل واحد = وعاء مصدر + وعاء وجهة + مبلغ.
--   • ترقيم مركزي treasury_transfer بصيغة {PREFIX}-{YYYY}-{MM}-{SEQ} (TRF).
--   • القيد المحاسبي (مدين الوجهة / دائن المصدر) يُنشئه الخادم ضمن نفس المعاملة.
-- ============================================================================
BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.treasury_transfer_seq;

CREATE OR REPLACE FUNCTION public.fn_document_numbering_sequence_name(p_document_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE p_document_type
    WHEN 'sales_invoice'          THEN 'public.sales_invoice_seq'
    WHEN 'purchase_invoice'       THEN 'public.purchase_invoice_seq'
    WHEN 'sales_return'           THEN 'public.sales_return_seq'
    WHEN 'purchase_return'        THEN 'public.purchase_return_seq'
    WHEN 'stock_transfer'         THEN 'public.stock_transfer_seq'
    WHEN 'stock_adjustment'       THEN 'public.stock_adjustment_seq'
    WHEN 'expense'                THEN 'public.expense_reference_seq'
    WHEN 'quotation'              THEN 'public.quotation_seq'
    WHEN 'purchase_order'         THEN 'public.purchase_order_seq'
    WHEN 'goods_receipt'          THEN 'public.goods_receipt_seq'
    WHEN 'sales_order'            THEN 'public.sales_order_seq'
    WHEN 'customer_payment'       THEN 'public.customer_payment_seq'
    WHEN 'supplier_payment'       THEN 'public.supplier_payment_seq'
    WHEN 'milling_intake'         THEN 'public.milling_intake_seq'
    WHEN 'milling_service'        THEN 'public.milling_service_seq'
    WHEN 'journal_entry'          THEN 'public.journal_entry_seq'
    WHEN 'customer_receipt'       THEN 'public.customer_receipt_seq'
    WHEN 'supplier_voucher'       THEN 'public.supplier_voucher_seq'
    WHEN 'custody_receipt'        THEN 'public.custody_receipt_seq'
    WHEN 'production_order'       THEN 'public.production_order_seq'
    WHEN 'treasury_receipt_voucher' THEN 'public.treasury_receipt_voucher_seq'
    WHEN 'treasury_payment_voucher' THEN 'public.treasury_payment_voucher_seq'
    WHEN 'opening_balance'        THEN 'public.opening_balance_seq'
    WHEN 'landed_cost_voucher'    THEN 'public.landed_cost_voucher_seq'
    WHEN 'hr_advance'             THEN 'public.hr_advance_seq'
    WHEN 'hr_loan'                THEN 'public.hr_loan_seq'
    WHEN 'hr_salary_payment'      THEN 'public.hr_salary_payment_seq'
    WHEN 'hr_bonus'               THEN 'public.hr_bonus_seq'
    WHEN 'hr_deduction'           THEN 'public.hr_deduction_seq'
    WHEN 'hr_payroll_payment'     THEN 'public.hr_payroll_payment_seq'
    WHEN 'treasury_transfer'      THEN 'public.treasury_transfer_seq'
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('treasury_transfer', 'treasury', 'سند تحويل مالي', 'Treasury Transfer Voucher', 'TRF', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

CREATE TABLE IF NOT EXISTS public.treasury_transfers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_number       text NOT NULL UNIQUE,
  transfer_date         date NOT NULL DEFAULT current_date,
  amount                numeric(18,2) NOT NULL CHECK (amount > 0),
  from_cashbox_id       uuid REFERENCES public.cashboxes(id),
  from_bank_account_id  uuid REFERENCES public.company_bank_accounts(id),
  to_cashbox_id         uuid REFERENCES public.cashboxes(id),
  to_bank_account_id    uuid REFERENCES public.company_bank_accounts(id),
  reference             text,
  notes                 text,
  status                text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  journal_entry_id      uuid,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT treasury_transfers_one_source
    CHECK ((from_cashbox_id IS NULL) <> (from_bank_account_id IS NULL)),
  CONSTRAINT treasury_transfers_one_target
    CHECK ((to_cashbox_id IS NULL) <> (to_bank_account_id IS NULL)),
  CONSTRAINT treasury_transfers_distinct_vessels
    CHECK (
      from_cashbox_id IS DISTINCT FROM to_cashbox_id
      OR from_bank_account_id IS DISTINCT FROM to_bank_account_id
    )
);

CREATE INDEX IF NOT EXISTS treasury_transfers_date_idx
  ON public.treasury_transfers (transfer_date DESC, created_at DESC);

ALTER TABLE public.treasury_transfers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS treasury_transfers_read_finance ON public.treasury_transfers;
CREATE POLICY treasury_transfers_read_finance
  ON public.treasury_transfers FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

-- الكتابة حصراً عبر خادم Nest (endpoint treasury/transfers) لضمان القيد المحاسبي.
GRANT SELECT ON public.treasury_transfers TO authenticated;

COMMIT;
