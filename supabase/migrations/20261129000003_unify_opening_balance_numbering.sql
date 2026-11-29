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
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('opening_balance', 'opening', 'رصيد افتتاحي', 'Opening Balance', 'OB', '-', '{PREFIX}-{YYYY}{MM}{DD}-{SEQ}', 3, 'full')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

-- مزامنة التسلسل مع آخر رقم افتتاحي فعلي محفوظ.
DO $$
DECLARE
  v_max bigint;
BEGIN
  SELECT coalesce(max(
    nullif(split_part(document_number, '-', 3), '')::bigint
  ), 0)
  INTO v_max
  FROM public.opening_balance_documents;

  PERFORM setval(
    'public.opening_balance_seq',
    greatest(v_max, (select last_value from public.opening_balance_seq)),
    true
  );
END $$;

-- جعل مسار RPC القديم يستخدم المحرّك المركزي نفسه أيضاً.
CREATE OR REPLACE FUNCTION public.create_opening_balance(
  _effective_date date,
  _lines jsonb,
  _notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_num text;
  v_id uuid;
  v_line jsonb;
BEGIN
  IF v_user IS NULL OR NOT (
    public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager') OR public.has_role(v_user, 'accountant')
  ) THEN
    RAISE EXCEPTION 'Only an owner, manager or accountant may open the books';
  END IF;
  IF _effective_date IS NULL THEN RAISE EXCEPTION 'Effective date is required'; END IF;
  IF _lines IS NULL OR jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'An opening entry needs at least one line';
  END IF;

  v_num := public.fn_next_document_number(
    'opening_balance', NULL::uuid, NULL::uuid, NULL::uuid, _effective_date::timestamp with time zone
  );

  INSERT INTO public.opening_balance_documents
    (document_number, effective_date, status, fiscal_year, notes, created_by)
  VALUES
    (v_num, _effective_date, 'DRAFT', EXTRACT(YEAR FROM _effective_date)::int, _notes, v_user)
  RETURNING id INTO v_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(_lines)
  LOOP
    INSERT INTO public.opening_balance_lines
      (document_id, section, side, amount, description, product_id, warehouse_id,
       customer_id, supplier_id, quantity, unit_cost, ledger_account_code)
    VALUES
      (v_id,
       v_line->>'section',
       v_line->>'side',
       coalesce((v_line->>'amount')::numeric, 0),
       coalesce(v_line->>'description', v_line->>'section'),
       nullif(v_line->>'product_id','')::uuid,
       nullif(v_line->>'warehouse_id','')::uuid,
       nullif(v_line->>'customer_id','')::uuid,
       nullif(v_line->>'supplier_id','')::uuid,
       nullif(v_line->>'quantity','')::numeric,
       nullif(v_line->>'unit_cost','')::numeric,
       nullif(v_line->>'ledger_account_code',''));
  END LOOP;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_document_numbering_sequence_name(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_opening_balance(date, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_opening_balance(date, jsonb, text) TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.opening_balance_seq TO authenticated, service_role;

COMMIT;
