BEGIN;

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
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('landed_cost_voucher', 'purchase', 'سند تكلفة إضافية', 'Landed Cost Voucher', 'LCV', '-', '{PREFIX}-{YYYY}{MM}{DD}-{SEQ}', 4, 'full')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

DO $$
DECLARE
  v_max bigint;
BEGIN
  SELECT coalesce(max(
    nullif(regexp_replace(voucher_number, '\D', '', 'g'), '')::bigint
  ), 0)
  INTO v_max
  FROM public.landed_cost_vouchers;

  PERFORM setval(
    'public.landed_cost_voucher_seq',
    greatest(v_max, (SELECT last_value FROM public.landed_cost_voucher_seq)),
    true
  );
END $$;

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_document_numbering_sequence_name(text) TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.landed_cost_voucher_seq TO authenticated, service_role;

COMMIT;
