-- ============================================================================
-- ترقيم مستندات الموارد البشرية عبر محرك الترقيم المركزي
-- ----------------------------------------------------------------------------
-- قبل هذا الترحيل:
--   • السلف والقروض كانت تُرقّم بعدّ الصفوف (count(*)+1) بصيغة ADV-YYYY-0001
--     بلا شهر، وعرضة للتكرار عند التزامن، وغير ظاهرة في إعدادات الترقيم.
--   • دفعات الرواتب PAYV-YYYY-0001 بنفس الأسلوب.
--   • المكافآت والخصومات بلا أي رقم سند محفوظ.
-- بعده:
--   • ستة أنواع مستندات HR مسجّلة في document_numbering (قسم «hr») وقابلة
--     للتعديل من إعدادات ترقيم المستندات.
--   • التخصيص ذري عبر sequences، بصيغة شهرية افتراضية {PREFIX}-{YYYY}-{MM}-{SEQ}.
--   • عمود adjustment_number للمكافآت والخصومات مع ترقيم السجلات السابقة.
-- ============================================================================
BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.hr_advance_seq;
CREATE SEQUENCE IF NOT EXISTS public.hr_loan_seq;
CREATE SEQUENCE IF NOT EXISTS public.hr_salary_payment_seq;
CREATE SEQUENCE IF NOT EXISTS public.hr_bonus_seq;
CREATE SEQUENCE IF NOT EXISTS public.hr_deduction_seq;
CREATE SEQUENCE IF NOT EXISTS public.hr_payroll_payment_seq;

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
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('hr_advance',         'hr', 'سند سحب / سلفة من الراتب', 'Salary Advance Voucher',  'ADV',  '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month'),
  ('hr_salary_payment',  'hr', 'سند صرف راتب',              'Salary Payment Voucher',  'SAL',  '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month'),
  ('hr_loan',            'hr', 'سند قرض موظف',              'Employee Loan Voucher',   'LOAN', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month'),
  ('hr_bonus',           'hr', 'سند مكافأة موظف',           'Employee Bonus Voucher',  'BON',  '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month'),
  ('hr_deduction',       'hr', 'سند خصم من الراتب',         'Salary Deduction Voucher','DED',  '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month'),
  ('hr_payroll_payment', 'hr', 'سند دفعة رواتب',            'Payroll Payment Voucher', 'PAYV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

-- رقم سند المكافأة / الخصم
ALTER TABLE public.hr_payroll_adjustments
  ADD COLUMN IF NOT EXISTS adjustment_number text;

CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_adjustments_number_unique
  ON public.hr_payroll_adjustments (adjustment_number)
  WHERE adjustment_number IS NOT NULL;

-- ترقيم المكافآت والخصومات السابقة بترتيب إنشائها وبشهر إنشائها.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT a.id, a.created_at, c.type::text AS component_type
      FROM public.hr_payroll_adjustments a
      JOIN public.hr_salary_components c ON c.id = a.component_id
     WHERE a.adjustment_number IS NULL
     ORDER BY a.created_at, a.id
  LOOP
    UPDATE public.hr_payroll_adjustments
       SET adjustment_number = public.fn_next_document_number(
             CASE WHEN r.component_type = 'DEDUCTION' THEN 'hr_deduction' ELSE 'hr_bonus' END,
             NULL::uuid, NULL::uuid, NULL::uuid, r.created_at)
     WHERE id = r.id;
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_document_numbering_sequence_name(text) TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE
  public.hr_advance_seq,
  public.hr_loan_seq,
  public.hr_salary_payment_seq,
  public.hr_bonus_seq,
  public.hr_deduction_seq,
  public.hr_payroll_payment_seq
TO authenticated, service_role;

COMMIT;
