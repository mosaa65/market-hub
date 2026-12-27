-- استعادة واجهة الإقرار والتسوية الضريبية التي تعتمد عليها الشاشة.
-- كانت الدوال موجودة في baseline مؤرشف فقط، لذلك يفشل أول استدعاء من الواجهة.
BEGIN;

CREATE OR REPLACE FUNCTION public.generate_tax_declaration(p_start_date date, p_end_date date)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_output numeric(18,2) := 0;
  v_input numeric(18,2) := 0;
  v_sales numeric(18,2) := 0;
  v_purchases numeric(18,2) := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date THEN
    RAISE EXCEPTION 'Tax declaration dates are invalid' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(sum(jl.credit - jl.debit), 0) INTO v_output
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id
    JOIN public.accounts a ON a.id = jl.account_id
   WHERE a.code = '2311' AND je.status = 'POSTED'
     AND je.source_type <> 'tax_settlement'
     AND je.entry_date BETWEEN p_start_date AND p_end_date;
  SELECT coalesce(sum(jl.debit - jl.credit), 0) INTO v_input
    FROM public.journal_lines jl
    JOIN public.journal_entries je ON je.id = jl.entry_id
    JOIN public.accounts a ON a.id = jl.account_id
   WHERE a.code = '1316' AND je.status = 'POSTED'
     AND je.source_type <> 'tax_settlement'
     AND je.entry_date BETWEEN p_start_date AND p_end_date;
  SELECT coalesce(sum(subtotal), 0) INTO v_sales FROM public.sales_invoices
   WHERE status = 'confirmed' AND created_at >= p_start_date::timestamptz
     AND created_at < (p_end_date + 1)::timestamptz;
  SELECT coalesce(sum(subtotal), 0) INTO v_purchases FROM public.purchase_invoices
   WHERE status = 'confirmed' AND created_at >= p_start_date::timestamptz
     AND created_at < (p_end_date + 1)::timestamptz;

  RETURN jsonb_build_object(
    'start_date', p_start_date, 'end_date', p_end_date,
    'taxable_sales', v_sales, 'output_tax', v_output,
    'taxable_purchases', v_purchases, 'input_tax', v_input,
    'net_tax_payable', v_output - v_input
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_tax_period(
  p_start_date date, p_end_date date, p_period_number text,
  p_settlement_date date DEFAULT CURRENT_DATE
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_decl jsonb;
  v_id uuid;
  v_entry uuid;
  v_output numeric(18,2);
  v_input numeric(18,2);
  v_net numeric(18,2);
  v_lines jsonb := '[]'::jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF NOT (public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager') OR public.has_role(v_user, 'accountant')) THEN
    RAISE EXCEPTION 'Only finance users may settle taxes' USING ERRCODE = '42501';
  END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_end_date < p_start_date
     OR nullif(btrim(p_period_number), '') IS NULL THEN
    RAISE EXCEPTION 'Tax settlement data is invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tax_settlement_periods WHERE period_number = btrim(p_period_number)) THEN
    RAISE EXCEPTION 'Tax period already exists' USING ERRCODE = '23505';
  END IF;
  PERFORM public.assert_period_open(p_settlement_date);
  v_decl := public.generate_tax_declaration(p_start_date, p_end_date);
  v_output := (v_decl->>'output_tax')::numeric;
  v_input := (v_decl->>'input_tax')::numeric;
  v_net := v_output - v_input;
  IF coalesce(v_output, 0) = 0 AND coalesce(v_input, 0) = 0 THEN
    RAISE EXCEPTION 'No posted tax movements exist for this period' USING ERRCODE = '22023';
  END IF;
  IF v_output > 0 THEN v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','2311','debit',v_output,'credit',0,'memo','Tax output settlement')); END IF;
  IF v_input > 0 THEN v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','1316','debit',0,'credit',v_input,'memo','Tax input settlement')); END IF;
  IF v_net >= 0 THEN v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','2321','debit',0,'credit',v_net,'memo','Net tax payable'));
  ELSE v_lines := v_lines || jsonb_build_array(jsonb_build_object('account_code','2321','debit',-v_net,'credit',0,'memo','Tax credit')); END IF;
  v_entry := public.create_journal_entry('Tax settlement ' || btrim(p_period_number), p_settlement_date, 'tax_settlement', NULL, true, v_lines, false);
  INSERT INTO public.tax_settlement_periods
    (period_number,start_date,end_date,total_taxable_sales,output_tax_amount,total_taxable_purchases,input_tax_amount,net_tax_payable,status,journal_entry_id,settled_at,settled_by)
  VALUES (btrim(p_period_number),p_start_date,p_end_date,(v_decl->>'taxable_sales')::numeric,v_output,(v_decl->>'taxable_purchases')::numeric,v_input,v_net,'SETTLED',v_entry,now(),v_user)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.pay_tax_settlement(
  p_settlement_id uuid, p_payment_date date DEFAULT CURRENT_DATE,
  p_payment_account text DEFAULT '1101'
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_settlement public.tax_settlement_periods%ROWTYPE;
  v_entry uuid;
  v_lines jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF NOT (public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager') OR public.has_role(v_user, 'accountant')) THEN
    RAISE EXCEPTION 'Only finance users may pay taxes' USING ERRCODE = '42501';
  END IF;
  PERFORM public.assert_period_open(p_payment_date);
  SELECT * INTO v_settlement FROM public.tax_settlement_periods WHERE id = p_settlement_id FOR UPDATE;
  IF NOT FOUND OR v_settlement.status <> 'SETTLED' THEN RAISE EXCEPTION 'Tax settlement is not payable' USING ERRCODE = '22023'; END IF;
  IF v_settlement.net_tax_payable <= 0 THEN RAISE EXCEPTION 'Tax settlement has no payable balance' USING ERRCODE = '22023'; END IF;
  v_lines := jsonb_build_array(
    jsonb_build_object('account_code','2321','debit',v_settlement.net_tax_payable,'credit',0,'memo','Tax payment'),
    jsonb_build_object('account_code',coalesce(nullif(btrim(p_payment_account),''),'1101'),'debit',0,'credit',v_settlement.net_tax_payable,'memo','Tax payment source')
  );
  v_entry := public.create_journal_entry('Tax payment ' || v_settlement.period_number, p_payment_date, 'tax_payment', p_settlement_id, true, v_lines, false);
  UPDATE public.tax_settlement_periods SET status='PAID', paid_at=now(), payment_journal_entry_id=v_entry WHERE id=p_settlement_id;
  RETURN v_entry;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_tax_declaration(date,date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.settle_tax_period(date,date,text,date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pay_tax_settlement(uuid,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_tax_declaration(date,date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_tax_period(date,date,text,date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pay_tax_settlement(uuid,date,text) TO authenticated, service_role;

COMMIT;
