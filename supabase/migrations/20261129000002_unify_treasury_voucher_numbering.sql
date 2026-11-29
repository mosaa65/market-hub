BEGIN;

-- ترقيم ذري موحد لسندات الخزينة العامة للقبض والصرف.
-- يزيل الاعتماد على count(*) ويستخدم تسلسلات PostgreSQL مستقلة لكل نوع.

CREATE SEQUENCE IF NOT EXISTS public.treasury_receipt_voucher_seq;
CREATE SEQUENCE IF NOT EXISTS public.treasury_payment_voucher_seq;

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
    WHEN 'expense'                THEN 'public.expense_reference_seq'
    WHEN 'quotation'              THEN 'public.quotation_seq'
    WHEN 'purchase_order'         THEN 'public.purchase_order_seq'
    WHEN 'goods_receipt'          THEN 'public.goods_receipt_seq'
    WHEN 'sales_order'            THEN 'public.sales_order_seq'
    WHEN 'customer_payment'       THEN 'public.customer_payment_seq'
    WHEN 'supplier_payment'       THEN 'public.supplier_payment_seq'
    WHEN 'stock_adjustment'       THEN 'public.stock_adjustment_seq'
    WHEN 'milling_intake'         THEN 'public.milling_intake_seq'
    WHEN 'milling_service'        THEN 'public.milling_service_seq'
    WHEN 'journal_entry'          THEN 'public.journal_entry_seq'
    WHEN 'customer_receipt'       THEN 'public.customer_receipt_seq'
    WHEN 'supplier_voucher'       THEN 'public.supplier_voucher_seq'
    WHEN 'custody_receipt'        THEN 'public.custody_receipt_seq'
    WHEN 'production_order'       THEN 'public.production_order_seq'
    WHEN 'treasury_receipt_voucher' THEN 'public.treasury_receipt_voucher_seq'
    WHEN 'treasury_payment_voucher' THEN 'public.treasury_payment_voucher_seq'
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('treasury_receipt_voucher', 'treasury', 'سند قبض عام', 'General Receipt Voucher', 'RV', '-', '{PREFIX}-{YYYY}-{SEQ}', 4, 'year'),
  ('treasury_payment_voucher', 'treasury', 'سند صرف عام', 'General Payment Voucher', 'PV', '-', '{PREFIX}-{YYYY}-{SEQ}', 4, 'year')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

-- مزامنة التسلسلات الجديدة مع أرقام السندات العامة الحالية قبل الانتقال للمحرّك الذري.
DO $$
DECLARE
  v_receipt_max bigint;
  v_payment_max bigint;
BEGIN
  SELECT coalesce(max(
    nullif(regexp_replace(voucher_number, '^[^0-9]*([0-9]+)[^0-9]*$', '\1'), '')::bigint
  ), 0)
  INTO v_receipt_max
  FROM public.treasury_vouchers
  WHERE voucher_type = 'RECEIPT';

  SELECT coalesce(max(
    nullif(regexp_replace(voucher_number, '^[^0-9]*([0-9]+)[^0-9]*$', '\1'), '')::bigint
  ), 0)
  INTO v_payment_max
  FROM public.treasury_vouchers
  WHERE voucher_type = 'PAYMENT';

  PERFORM setval(
    'public.treasury_receipt_voucher_seq',
    greatest(v_receipt_max, (select last_value from public.treasury_receipt_voucher_seq)),
    true
  );
  PERFORM setval(
    'public.treasury_payment_voucher_seq',
    greatest(v_payment_max, (select last_value from public.treasury_payment_voucher_seq)),
    true
  );
END $$;

CREATE OR REPLACE FUNCTION public.next_treasury_voucher_number(p_type text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF p_type = 'RECEIPT' THEN
    RETURN public.fn_next_document_number('treasury_receipt_voucher');
  ELSIF p_type = 'PAYMENT' THEN
    RETURN public.fn_next_document_number('treasury_payment_voucher');
  END IF;
  RAISE EXCEPTION 'Invalid voucher type: %', p_type;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_document_numbering_sequence_name(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.next_treasury_voucher_number(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_treasury_voucher_number(text) TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.treasury_receipt_voucher_seq TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.treasury_payment_voucher_seq TO authenticated, service_role;

COMMIT;
