BEGIN;

CREATE OR REPLACE FUNCTION public.post_opening_balance(_document_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_doc record;
  v_debit numeric;
  v_credit numeric;
  v_capital numeric;
  v_lines jsonb := '[]'::jsonb;
  v_journal uuid;
  v_account text;
  v_balance numeric;
  l record;
BEGIN
  IF v_user IS NULL OR NOT (
    public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')
    OR public.has_role(v_user, 'accountant')
  ) THEN
    RAISE EXCEPTION 'Only an owner, manager or accountant may post opening balances';
  END IF;

  SELECT * INTO v_doc
    FROM public.opening_balance_documents
   WHERE id = _document_id
     FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Opening document not found'; END IF;
  IF v_doc.status <> 'DRAFT' THEN
    RAISE EXCEPTION 'Document % is already %', v_doc.document_number, v_doc.status;
  END IF;

  SELECT coalesce(sum(amount) FILTER (WHERE side = 'DEBIT'), 0),
         coalesce(sum(amount) FILTER (WHERE side = 'CREDIT'), 0),
         coalesce(sum(amount) FILTER (WHERE section = 'CAPITAL' AND side = 'CREDIT'), 0)
    INTO v_debit, v_credit, v_capital
    FROM public.opening_balance_lines
   WHERE document_id = _document_id;

  IF v_debit <= 0 OR v_debit <> v_credit THEN
    RAISE EXCEPTION 'Opening entry must be non-zero and balanced: debits % vs credits %',
      round(v_debit, 2)::text, round(v_credit, 2)::text;
  END IF;

  FOR l IN
    SELECT * FROM public.opening_balance_lines
     WHERE document_id = _document_id
     ORDER BY id
  LOOP
    IF l.section = 'STOCK' THEN
      IF l.side <> 'DEBIT' OR l.quantity IS NULL OR l.quantity <= 0 THEN
        RAISE EXCEPTION 'Stock opening lines require a positive debit quantity';
      END IF;
      PERFORM public.post_stock_delta(
        p_product_id => l.product_id,
        p_warehouse_id => l.warehouse_id,
        p_signed_qty => l.quantity,
        p_unit_cost => coalesce(l.unit_cost, 0),
        p_movement_kind => 'OPENING',
        p_movement_type_legacy => 'opening',
        p_source_type => 'opening_balance',
        p_source_id => _document_id,
        p_note => 'رصيد افتتاحي ' || v_doc.document_number,
        p_owner_type => 'COMPANY',
        p_owner_id => NULL
      );
      PERFORM public.apply_cost_movement(
        p_product_id => l.product_id,
        p_warehouse_id => l.warehouse_id,
        p_signed_qty => l.quantity,
        p_incoming_cost => l.unit_cost,
        p_source_type => 'opening_balance',
        p_source_id => _document_id,
        p_note => 'رصيد افتتاحي ' || v_doc.document_number
      );
      SELECT coalesce(l.ledger_account_code,
        CASE p.item_class
          WHEN 'RAW_MATERIAL' THEN '1311'
          WHEN 'BY_PRODUCT' THEN '1314'
          ELSE '1313'
        END)
        INTO v_account
        FROM public.products p
       WHERE p.id = l.product_id;
      v_lines := v_lines || jsonb_build_object(
        'account_code', v_account,
        'debit', round(l.amount, 2),
        'memo', 'رصيد افتتاحي — ' || l.description
      );

    ELSIF l.section = 'RECEIVABLE' THEN
      IF l.customer_id IS NULL THEN RAISE EXCEPTION 'Customer receivable line requires a customer'; END IF;
      IF l.side = 'DEBIT' THEN
        INSERT INTO public.customer_ledger
          (customer_id, entry_type, debit, credit, reference_id, reference_type,
           occurred_at, created_by, note)
        VALUES
          (l.customer_id, 'adjustment', l.amount, 0, _document_id, 'opening_balance',
           v_doc.effective_date::timestamptz, v_user, 'رصيد افتتاحي ' || v_doc.document_number);
        v_account := coalesce(l.ledger_account_code, '1211');
        v_lines := v_lines || jsonb_build_object(
          'account_code', v_account,
          'debit', round(l.amount, 2),
          'memo', 'رصيد مدين افتتاحي للعميل — ' || l.description
        );
      ELSE
        INSERT INTO public.customer_ledger
          (customer_id, entry_type, debit, credit, reference_id, reference_type,
           occurred_at, created_by, note)
        VALUES
          (l.customer_id, 'adjustment', 0, l.amount, _document_id, 'opening_balance',
           v_doc.effective_date::timestamptz, v_user, 'دفعة مقدمة افتتاحية ' || v_doc.document_number);
        v_lines := v_lines || jsonb_build_object(
          'account_code', '2121',
          'credit', round(l.amount, 2),
          'memo', 'دفعة مقدمة افتتاحية من العميل — ' || l.description
        );
      END IF;

    ELSIF l.section = 'PAYABLE' THEN
      IF l.supplier_id IS NULL THEN RAISE EXCEPTION 'Supplier payable line requires a supplier'; END IF;
      SELECT coalesce(round(sum(credit - debit), 2), 0)
        INTO v_balance
        FROM public.supplier_ledger
       WHERE supplier_id = l.supplier_id;

      IF l.side = 'CREDIT' THEN
        INSERT INTO public.supplier_ledger
          (supplier_id, entry_type, debit, credit, balance_after, reference_type,
           reference_id, occurred_at, source_key, note, created_by)
        VALUES
          (l.supplier_id, 'OPENING_BALANCE', 0, l.amount, v_balance + l.amount,
           'opening_balance', _document_id, v_doc.effective_date::timestamptz,
           'OB-' || _document_id::text || '-' || l.id::text,
           'رصيد افتتاحي ' || v_doc.document_number, v_user)
        ON CONFLICT (source_key) DO NOTHING;
        v_account := coalesce(l.ledger_account_code, '2111');
        v_lines := v_lines || jsonb_build_object(
          'account_code', v_account,
          'credit', round(l.amount, 2),
          'memo', 'رصيد دائن افتتاحي للمورد — ' || l.description
        );
      ELSE
        INSERT INTO public.supplier_ledger
          (supplier_id, entry_type, debit, credit, balance_after, reference_type,
           reference_id, occurred_at, source_key, note, created_by)
        VALUES
          (l.supplier_id, 'OPENING_BALANCE', l.amount, 0, v_balance - l.amount,
           'opening_balance', _document_id, v_doc.effective_date::timestamptz,
           'OB-' || _document_id::text || '-' || l.id::text,
           'دفعة مقدمة افتتاحية للمورد ' || v_doc.document_number, v_user)
        ON CONFLICT (source_key) DO NOTHING;
        v_lines := v_lines || jsonb_build_object(
          'account_code', '1132',
          'debit', round(l.amount, 2),
          'memo', 'دفعة مقدمة افتتاحية للمورد — ' || l.description
        );
      END IF;

    ELSE
      v_account := coalesce(
        l.ledger_account_code,
        CASE l.section
          WHEN 'CASH' THEN '1101'
          WHEN 'BANK' THEN '1111'
          WHEN 'ASSET' THEN '1411'
          WHEN 'LIABILITY' THEN '2111'
          WHEN 'CAPITAL' THEN '3111'
          ELSE NULL
        END
      );
      IF v_account IS NULL THEN
        RAISE EXCEPTION 'No ledger account mapping for section %', l.section;
      END IF;
      v_lines := v_lines || jsonb_build_object(
        'account_code', v_account,
        CASE WHEN l.side = 'DEBIT' THEN 'debit' ELSE 'credit' END,
        round(l.amount, 2),
        'memo', 'رصيد افتتاحي — ' || l.description
      );
    END IF;
  END LOOP;

  v_journal := public.create_journal_entry(
    'رصيد افتتاحي ' || v_doc.document_number,
    v_doc.effective_date,
    'opening_balance',
    _document_id,
    true,
    v_lines
  );

  UPDATE public.opening_balance_documents
     SET total_assets = v_debit,
         total_liabilities = v_credit - v_capital,
         capital_required = v_debit - v_credit + v_capital,
         status = 'POSTED',
         posted_by = v_user,
         posted_at = now()
   WHERE id = _document_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (
    v_user,
    'opening_balance.posted',
    'opening_balance',
    _document_id,
    jsonb_build_object(
      'document_number', v_doc.document_number,
      'debits', v_debit,
      'credits', v_credit,
      'journal_entry_id', v_journal
    )
  );

  RETURN _document_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_opening_balance(_document_id uuid, _reason text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_doc record;
  v_new uuid;
  v_journal uuid;
  v_balance numeric;
  l record;
BEGIN
  IF v_user IS NULL OR NOT (
    public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')
    OR public.has_role(v_user, 'accountant')
  ) THEN
    RAISE EXCEPTION 'Only an owner, manager or accountant may reverse opening balances';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Reversing an opening entry requires a reason';
  END IF;

  SELECT * INTO v_doc
    FROM public.opening_balance_documents
   WHERE id = _document_id
     FOR UPDATE;
  IF NOT FOUND OR v_doc.status <> 'POSTED' THEN
    RAISE EXCEPTION 'Only a posted opening document can be reversed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customer_opening_credit_allocations
     WHERE opening_balance_id = _document_id
  ) THEN
    RAISE EXCEPTION 'Opening customer credit has been applied to invoices and cannot be reversed';
  END IF;

  INSERT INTO public.opening_balance_documents
    (document_number, effective_date, status, fiscal_year, reverses_document_id,
     notes, created_by, posted_at, posted_by)
  VALUES
    ('OBR-' || v_doc.document_number, v_doc.effective_date, 'POSTED', v_doc.fiscal_year,
     _document_id, 'عكس القيد الافتتاحي ' || v_doc.document_number || ': ' || btrim(_reason),
     v_user, now(), v_user)
  RETURNING id INTO v_new;

  INSERT INTO public.opening_balance_lines
    (document_id, section, side, ref_type, ref_id, product_id, warehouse_id,
     customer_id, supplier_id, cashbox_id, bank_account_id, description,
     quantity, unit_cost, amount, ledger_account_code)
  SELECT
    v_new, section, CASE WHEN side = 'DEBIT' THEN 'CREDIT' ELSE 'DEBIT' END,
    ref_type, ref_id, product_id, warehouse_id, customer_id, supplier_id,
    cashbox_id, bank_account_id, 'عكس: ' || description,
    quantity, unit_cost, amount, ledger_account_code
    FROM public.opening_balance_lines
   WHERE document_id = _document_id;

  FOR l IN
    SELECT * FROM public.opening_balance_lines
     WHERE document_id = _document_id
     ORDER BY id
  LOOP
    IF l.section = 'STOCK' THEN
      PERFORM public.post_stock_delta(
        p_product_id => l.product_id,
        p_warehouse_id => l.warehouse_id,
        p_signed_qty => -l.quantity,
        p_unit_cost => coalesce(l.unit_cost, 0),
        p_movement_kind => 'ADJUSTMENT',
        p_movement_type_legacy => 'opening',
        p_source_type => 'opening_balance_reversal',
        p_source_id => v_new,
        p_note => 'عكس رصيد افتتاحي ' || v_doc.document_number,
        p_owner_type => 'COMPANY',
        p_owner_id => NULL
      );
      PERFORM public.apply_cost_movement(
        p_product_id => l.product_id,
        p_warehouse_id => l.warehouse_id,
        p_signed_qty => -l.quantity,
        p_incoming_cost => NULL,
        p_source_type => 'opening_balance_reversal',
        p_source_id => v_new,
        p_note => 'عكس رصيد افتتاحي ' || v_doc.document_number
      );

    ELSIF l.section = 'RECEIVABLE' THEN
      INSERT INTO public.customer_ledger
        (customer_id, entry_type, debit, credit, reference_id, reference_type,
         occurred_at, created_by, note)
      VALUES (
        l.customer_id,
        'adjustment',
        CASE WHEN l.side = 'CREDIT' THEN l.amount ELSE 0 END,
        CASE WHEN l.side = 'DEBIT' THEN l.amount ELSE 0 END,
        v_new,
        'opening_balance_reversal',
        now(),
        v_user,
        'عكس رصيد افتتاحي ' || v_doc.document_number || ': ' || btrim(_reason)
      );

    ELSIF l.section = 'PAYABLE' THEN
      SELECT coalesce(round(sum(credit - debit), 2), 0)
        INTO v_balance
        FROM public.supplier_ledger
       WHERE supplier_id = l.supplier_id;

      INSERT INTO public.supplier_ledger
        (supplier_id, entry_type, debit, credit, balance_after, reference_type,
         reference_id, occurred_at, source_key, note, created_by)
      VALUES (
        l.supplier_id,
        'OPENING_BALANCE',
        CASE WHEN l.side = 'CREDIT' THEN l.amount ELSE 0 END,
        CASE WHEN l.side = 'DEBIT' THEN l.amount ELSE 0 END,
        v_balance + CASE WHEN l.side = 'DEBIT' THEN -l.amount ELSE l.amount END,
        'opening_balance_reversal',
        v_new,
        now(),
        'OBR-' || _document_id::text || '-' || l.id::text,
        'عكس رصيد افتتاحي ' || v_doc.document_number || ': ' || btrim(_reason),
        v_user
      )
      ON CONFLICT (source_key) DO NOTHING;
    END IF;
  END LOOP;

  SELECT id INTO v_journal
    FROM public.journal_entries
   WHERE source_type = 'opening_balance'
     AND source_id = _document_id
     AND status = 'POSTED'
     FOR UPDATE;
  IF v_journal IS NULL THEN
    RAISE EXCEPTION 'Posted opening balance has no posted journal entry';
  END IF;
  PERFORM public.reverse_journal_entry(v_journal, btrim(_reason));

  UPDATE public.opening_balance_documents
     SET status = 'REVERSED'
   WHERE id = _document_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (
    v_user,
    'opening_balance.reversed',
    'opening_balance',
    _document_id,
    jsonb_build_object(
      'reversal_document_id', v_new,
      'journal_entry_id', v_journal,
      'reason', btrim(_reason)
    )
  );

  RETURN v_new;
END;
$$;

REVOKE ALL ON FUNCTION public.post_opening_balance(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.post_opening_balance(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.reverse_opening_balance(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reverse_opening_balance(uuid, text) TO authenticated, service_role;

COMMIT;