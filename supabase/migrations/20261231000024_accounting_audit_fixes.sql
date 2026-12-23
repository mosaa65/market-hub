-- ============================================================================
-- Accounting Audit Fixes (C-01, C-04, M-07)
-- ----------------------------------------------------------------------------
-- 1) C-01 / M-07: post_opening_balance delegates inventory account resolution
--    to public.production_inventory_account_code(p.item_class) so PACKAGING
--    opening balances post to 1315 instead of 1313.
-- 2) C-04: tg_guard_item_policy_change blocks direct item_class changes on
--    items that already have stock history (unless app.allow_policy_change='on').
-- 3) C-04: sync_item_class_from_policy preserves intrinsic item_class
--    (RAW_MATERIAL, BY_PRODUCT, PACKAGING) in attributes.previous_item_class
--    when switching to UNTRACKED so switching back to TRACKED restores it
--    instead of overwriting PACKAGING with FINISHED_GOOD.
-- ============================================================================

BEGIN;

-- 1) C-01 / M-07: patch post_opening_balance to use production_inventory_account_code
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
      SELECT coalesce(
        l.ledger_account_code,
        public.production_inventory_account_code(p.item_class)
      )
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

-- 2) C-04: guard item_class changes on items with stock history
CREATE OR REPLACE FUNCTION public.tg_guard_item_policy_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_allow text := current_setting('app.allow_policy_change', true);
BEGIN
  IF v_allow = 'on' THEN
    RETURN NEW;
  END IF;

  -- Nature, policy, costing method, and item_class changes are all restricted once history exists.
  IF NEW.inventory_policy IS DISTINCT FROM OLD.inventory_policy
     OR NEW.item_nature IS DISTINCT FROM OLD.item_nature
     OR NEW.costing_method IS DISTINCT FROM OLD.costing_method
     OR NEW.item_class IS DISTINCT FROM OLD.item_class
  THEN
    IF public.item_has_stock_history(OLD.id) THEN
      RAISE EXCEPTION
        'Item % has inventory history; policy or item_class changes must be reclassified explicitly',
        OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Rule 2 enforced again at the transition point: an item with history can
  -- never become a SERVICE, because that would retroactively re-label real
  -- stock movements as a non-stock service.
  IF NEW.item_nature = 'SERVICE' AND OLD.item_nature <> 'SERVICE' THEN
    IF public.item_has_stock_history(OLD.id) THEN
      RAISE EXCEPTION
        'Item % has inventory history and cannot be converted to SERVICE', OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;

-- 3) C-04: preserve intrinsic item_class (RAW_MATERIAL / BY_PRODUCT / PACKAGING)
--    across UNTRACKED <-> TRACKED transitions using attributes.previous_item_class
CREATE OR REPLACE FUNCTION public.sync_item_class_from_policy() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
DECLARE
  v_prev_class text;
BEGIN
  IF TG_OP = 'INSERT'
     OR NEW.item_nature IS DISTINCT FROM OLD.item_nature
     OR NEW.inventory_policy IS DISTINCT FROM OLD.inventory_policy THEN

    -- الطبيعة تحكم أولاً: الخدمة خدمة.
    IF NEW.item_nature = 'SERVICE' THEN
      NEW.item_class := 'SERVICE';

    ELSIF NEW.item_nature = 'GOOD' THEN
      -- استعادة الفئة الجوهرية السابقة عند العودة إلى TRACKED إذا كانت محفوظة
      IF NEW.inventory_policy = 'TRACKED'
         AND (NEW.item_class IS NULL OR NEW.item_class = 'NON_STOCK_ITEM')
      THEN
        v_prev_class := NEW.attributes->>'previous_item_class';
        IF v_prev_class IN ('RAW_MATERIAL', 'BY_PRODUCT', 'PACKAGING', 'FINISHED_GOOD') THEN
          NEW.item_class := v_prev_class::public.item_class;
          NEW.attributes := coalesce(NEW.attributes, '{}'::jsonb) - 'previous_item_class';
        END IF;
      END IF;

      -- الأصناف التي تصنيفها *خاصية جوهرية* لا تُدهَس بالمنتج النهائي:
      -- خام قابل للاستهلاك، ناتج جانبي، وتعبئة تُشترى وتُستهلك.
      IF NEW.item_class IS NULL
         OR NEW.item_class NOT IN ('RAW_MATERIAL', 'BY_PRODUCT', 'PACKAGING') THEN
        NEW.item_class := 'FINISHED_GOOD';
      END IF;
    END IF;

    -- السياسة تحدّ الحالة التي لا تُمسك رصيداً.
    IF NEW.inventory_policy = 'CUSTOMER_OWNED' THEN
      -- أمانات العميل ليست مخزوناً تجارياً؛ تبقى ماديّةً في تصنيفها الأصلي.
      IF NEW.item_class IS NULL THEN
        NEW.item_class := 'NON_STOCK_ITEM';
      END IF;
    ELSIF NEW.inventory_policy = 'UNTRACKED' AND NEW.item_nature = 'GOOD' THEN
      -- حفظ الفئة الأصلية قبل التحويل إلى NON_STOCK_ITEM لتفادي فقدان PACKAGING/RAW_MATERIAL/BY_PRODUCT.
      IF TG_OP = 'UPDATE' AND OLD.item_class IN ('RAW_MATERIAL', 'BY_PRODUCT', 'PACKAGING') THEN
        NEW.attributes := coalesce(NEW.attributes, '{}'::jsonb)
          || jsonb_build_object('previous_item_class', OLD.item_class::text);
      ELSIF NEW.item_class IN ('RAW_MATERIAL', 'BY_PRODUCT', 'PACKAGING') THEN
        NEW.attributes := coalesce(NEW.attributes, '{}'::jsonb)
          || jsonb_build_object('previous_item_class', NEW.item_class::text);
      END IF;
      -- صنف مادي غير متتبَّع: لا رصيد له مهما كان نوعه.
      NEW.item_class := 'NON_STOCK_ITEM';
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMIT;

-- ============================================================================
-- One-time Diagnostic Queries (RUN MANUALLY ON LIVE DATA BEFORE RECLASSIFYING)
-- ----------------------------------------------------------------------------
-- 1) C-01: Packaging opening balances previously posted to 1313 instead of 1315:
-- SELECT coalesce(sum(obl.amount), 0) AS misclassified_packaging_opening
--   FROM public.opening_balance_lines obl
--   JOIN public.opening_balance_documents obd ON obd.id = obl.document_id
--   JOIN public.products p ON p.id = obl.product_id
--  WHERE obd.status = 'POSTED'
--    AND obl.section = 'STOCK'
--    AND obl.ledger_account_code IS NULL
--    AND p.item_class = 'PACKAGING';
-- -- If > 0, post a balanced manual journal entry in an open period:
-- --   DR 1315 (مخزون مواد التعبئة) / CR 1313 (منتجات تامة) for that exact amount.
--
-- 2) GL vs Cost Layers per inventory account (1311-1315):
-- SELECT public.production_inventory_account_code(p.item_class) AS account_code,
--        round(coalesce(sum(l.total_value), 0), 2) AS layers_value
--   FROM public.item_cost_layers l
--   JOIN public.products p ON p.id = l.product_id
--  WHERE l.owner_type = 'COMPANY'
--  GROUP BY 1 ORDER BY 1;
--
-- 3) C-05: Historical purchase discounts credited to 4911:
-- SELECT coalesce(sum(jl.credit - jl.debit), 0) AS purchase_discounts_in_4911
--   FROM public.journal_lines jl
--   JOIN public.journal_entries je ON je.id = jl.entry_id
--   JOIN public.accounts a ON a.id = jl.account_id
--  WHERE a.code = '4911' AND je.source_type = 'purchase_invoice' AND je.status IN ('POSTED', 'REVERSED');
--
-- 4) C-02: Historical stock conversion variances in 5921:
-- SELECT coalesce(sum(jl.debit - jl.credit), 0) AS conversion_variance_in_5921
--   FROM public.journal_lines jl
--   JOIN public.journal_entries je ON je.id = jl.entry_id
--   JOIN public.accounts a ON a.id = jl.account_id
--  WHERE a.code = '5921' AND je.source_type = 'stock_conversion' AND je.status IN ('POSTED', 'REVERSED');
-- ============================================================================
