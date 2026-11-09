-- المرحلة 13.2 (جزء 2-ج) — استرجاع المساعدات التي أسقطها 032 بالخطأ
--
-- الخطأ: شرط الإسقاط في 032 استثنى الدوال التي لها **تبعيات صادرة** من الفحص
-- (`d.objid <> p.oid` على refobjid) بدل استثناء الدوال التي تتبعها كائنات أخرى.
-- النتيجة: أي دالة تستدعي غيرها (recalculate_customer_balance تستدعي نفسها،
-- post_stock_delta تستدعي apply_cost_movement، item_stock_effect تستدعي
-- item_effective_policy…) أُسقطت ولو كانت الباك اند تعتمد عليها.
--
-- هذا الترحيل يعيد بناءها **من تعريفاتها التاريخية** (آخر تعريف في
-- migrations_legacy)، بنفس التوقيعات والسلوك، مع CREATE OR REPLACE كي يبقى
-- 032/034 قابلين لإعادة التطبيق. ثم يمنح authenticated/service_role فقط
-- للدوال التي يحتاجها الباك اند داخل معاملاته.
--
-- الدرس الموثق في DECISIONS-LOG: قبل إسقاط أي دالة، اكبسها في الاتجاهين
--   (أ) من يستدعيها نصياً في pg_proc + views + policies،
--   (ب) ماذا تعتمد هي عليه (pg_depend.refobjid) — كلاهما يجب أن يكون فارغاً.
-- إسقاط دالة مساعدة للباك اند ليس جزءاً من "تقليم سطح PostgREST": السطح
-- هو ACL، والدالة تبقى للباك اند عبر منح صريح.

BEGIN;
-- ── recalculate_customer_balance(uuid, text, text): النسخة المركزية (9918) ──
CREATE OR REPLACE FUNCTION public.recalculate_customer_balance(
  p_customer_id uuid,
  p_reason text DEFAULT NULL,
  p_type text DEFAULT 'recalculation'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user        uuid := auth.uid();
  v_customer    record;
  v_ledger      numeric;
  v_previous    numeric;
  v_difference  numeric;
  v_entry_count integer;
  v_unposted    integer;
  v_orphans     integer;
  v_type        text := coalesce(nullif(btrim(coalesce(p_type, '')), ''), 'recalculation');
BEGIN
  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'A customer is required';
  END IF;
  IF v_type NOT IN ('recalculation', 'document_repost') THEN
    RAISE EXCEPTION 'Unknown correction type: %', v_type;
  END IF;

  -- قفل الصف: لا إعادة احتساب متوازية على نفس العميل.
  SELECT id, name, balance, updated_at
    INTO v_customer
    FROM public.customers
   WHERE id = p_customer_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer % does not exist', p_customer_id;
  END IF;

  -- 1) الرصيد المحاسبي = Σ(debit − credit). عمود الاسم debit/credit هو مصدر
  --    الحقيقة في هذا المخطط، ولا يُعتمد على entry_type في الحساب.
  SELECT round(coalesce(sum(l.debit - l.credit), 0), 2),
         count(*)
    INTO v_ledger, v_entry_count
    FROM public.customer_ledger l
   WHERE l.customer_id = p_customer_id;

  v_previous := round(coalesce(v_customer.balance, 0), 2);
  v_difference := round(v_previous - v_ledger, 2);

  -- 2) فحوص تشخيصية تُكشف في RETURN ولا تُصلَح عشوائيًا:
  --    حركات معلّقة تحت مستند مالي غير مرحلة/غير موجودة.
  SELECT count(*) INTO v_unposted
    FROM public.customer_ledger l
   WHERE l.customer_id = p_customer_id
     AND l.reference_type = 'customer_payment'
     AND NOT EXISTS (SELECT 1 FROM public.customer_payments p WHERE p.id = l.reference_id);

  SELECT count(*) INTO v_orphans
    FROM public.customer_ledger l
   WHERE l.customer_id = p_customer_id
     AND l.reference_type = 'sales_invoice'
     AND NOT EXISTS (SELECT 1 FROM public.sales_invoices s WHERE s.id = l.reference_id);

  -- 3) الكتابة — فقط عند وجود فرق فعلي، وبتسجيل من/إلى.
  IF abs(v_difference) >= 0.005 THEN
    UPDATE public.customers
       SET balance = v_ledger,
           updated_at = now()
     WHERE id = p_customer_id;

    INSERT INTO public.customer_balance_adjustments (
      customer_id, previous_balance, new_balance, ledger_balance,
      difference, reason, correction_type, actor_id, document_payload
    ) VALUES (
      p_customer_id, v_previous, v_ledger, v_ledger, v_difference,
      coalesce(nullif(btrim(coalesce(p_reason, '')), ''),
               'إعادة احتساب الرصيد المخزَّن من دفتر العميل'),
      v_type, v_user,
      jsonb_build_object('entry_count', v_entry_count,
                         'orphan_documents', v_orphans,
                         'missing_payment_documents', v_unposted)
    );
  END IF;

  RETURN jsonb_build_object(
    'customer_id',        p_customer_id,
    'customer_name',      v_customer.name,
    'ledger_balance',     v_ledger,
    'stored_balance',     v_previous,
    'corrected_balance',  CASE WHEN abs(v_difference) >= 0.005 THEN v_ledger ELSE v_previous END,
    'difference',         v_difference,
    'changed',            abs(v_difference) >= 0.005,
    'entry_count',        v_entry_count,
    'orphan_documents',   v_orphans,
    'missing_documents',  v_unposted,
    'status',
      CASE
        WHEN v_entry_count = 0 AND abs(v_previous) >= 0.005 THEN 'ledger_empty'
        WHEN v_entry_count > 0 AND abs(v_previous) < 0.005 AND abs(v_ledger) >= 0.005 THEN 'ledger_only'
        WHEN v_orphans > 0 OR v_unposted > 0 THEN 'broken_documents'
        WHEN abs(v_difference) >= 0.005 THEN 'mismatch'
        ELSE 'matched'
      END
  );
END;
$function$;



-- Helpers regenerated from historical migrations (last definition per name).
-- source: 007_sales_and_collections.sql
CREATE OR REPLACE FUNCTION public.recalculate_customer_balance(p_customer_id uuid) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.recalculate_customer_balance(p_customer_id, NULL, 'recalculation');
$$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.post_stock_delta(p_product_id uuid, p_warehouse_id uuid, p_signed_qty numeric, p_unit_cost numeric DEFAULT NULL::numeric, p_movement_kind public.stock_movement_kind DEFAULT 'ADJUSTMENT'::public.stock_movement_kind, p_source_type text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_owner_type public.owner_type DEFAULT 'COMPANY'::public.owner_type, p_owner_id uuid DEFAULT NULL::uuid, p_movement_type_legacy public.movement_type DEFAULT NULL::public.movement_type) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
  v_mt public.movement_type;
  v_policy public.inventory_policy;
  v_nature public.item_nature;
  v_before numeric;
  v_after numeric;
  v_val0 numeric;
  v_val1 numeric;
  v_value numeric;
  v_movement_id uuid;
  v_allow_negative_sales boolean := false;
  v_permitted_negative_issue boolean := false;
BEGIN
  IF v_user IS NOT NULL AND NOT public.is_staff(v_user) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_signed_qty IS NULL OR p_signed_qty = 0 THEN RETURN; END IF;
  IF p_signed_qty <> round(p_signed_qty, 3) THEN
    RAISE EXCEPTION 'Stock movement quantity exceeds the supported precision of three decimal places'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_product_id IS NULL OR p_warehouse_id IS NULL THEN
    RAISE EXCEPTION 'Item and warehouse are required for a stock movement';
  END IF;

  SELECT allow_negative_sales INTO v_allow_negative_sales
    FROM public.company_settings WHERE id = 1 FOR SHARE;
  v_allow_negative_sales := coalesce(v_allow_negative_sales, false);
  v_permitted_negative_issue := v_allow_negative_sales
    AND p_owner_type = 'COMPANY'::public.owner_type
    AND p_movement_kind = 'ISSUE'::public.stock_movement_kind
    AND p_source_type = 'sales_invoice';

  v_mt := coalesce(p_movement_type_legacy, CASE p_movement_kind
    WHEN 'RECEIPT' THEN 'purchase'::public.movement_type
    WHEN 'ISSUE' THEN 'sale'::public.movement_type
    WHEN 'TRANSFER_IN' THEN 'transfer_in'::public.movement_type
    WHEN 'TRANSFER_OUT' THEN 'transfer_out'::public.movement_type
    ELSE 'adjustment'::public.movement_type END);

  SELECT p.item_nature, public.item_effective_policy(p.id) INTO v_nature, v_policy
    FROM public.products p WHERE p.id = p_product_id;
  IF v_nature = 'SERVICE' OR v_policy <> 'TRACKED' THEN
    RAISE EXCEPTION 'Item % does not hold company stock (nature %, policy %)',
      p_product_id, coalesce(v_nature::text, '?'), coalesce(v_policy::text, '?');
  END IF;

  SELECT i.quantity INTO v_before FROM public.inventory i
   WHERE i.product_id = p_product_id AND i.warehouse_id = p_warehouse_id
     AND i.owner_type = p_owner_type AND i.owner_id IS NOT DISTINCT FROM p_owner_id FOR UPDATE;
  v_before := coalesce(v_before, 0);
  v_after := round(v_before + p_signed_qty, 3);
  IF v_after < 0 AND NOT v_permitted_negative_issue THEN
    RAISE EXCEPTION 'Insufficient stock for item % in warehouse %: available %, requested %',
      p_product_id, p_warehouse_id, v_before, abs(p_signed_qty) USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.inventory (product_id, warehouse_id, owner_type, owner_id, quantity)
  VALUES (p_product_id, p_warehouse_id, p_owner_type, p_owner_id, v_after)
  ON CONFLICT (product_id, warehouse_id, owner_type, owner_id)
  DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now();

  SELECT cl.total_value INTO v_val0 FROM public.item_cost_layers cl
   WHERE cl.product_id = p_product_id AND cl.warehouse_id = p_warehouse_id
     AND cl.owner_type = p_owner_type AND cl.owner_id IS NOT DISTINCT FROM p_owner_id;
  v_val0 := coalesce(v_val0, 0);

  PERFORM set_config('app.stock_engine', 'on', true);
  INSERT INTO public.stock_movements
    (product_id, warehouse_id, movement_type, quantity, unit_cost, reference, note, created_by,
     movement_kind, source_type, source_id, owner_type, owner_id, adjustment_reason)
  VALUES
    (p_product_id, p_warehouse_id, v_mt, p_signed_qty, p_unit_cost,
     coalesce(p_source_type, '') || coalesce(':' || p_source_id::text, ''), p_note, v_user,
     p_movement_kind, p_source_type, p_source_id, p_owner_type, p_owner_id,
     CASE WHEN v_mt = 'adjustment'::public.movement_type
       THEN coalesce(nullif(btrim(p_note), ''), nullif(btrim(p_source_type), ''), 'Stock adjustment') ELSE NULL END)
  RETURNING id INTO v_movement_id;

  PERFORM public.apply_cost_movement(p_product_id, p_warehouse_id, p_signed_qty, p_unit_cost,
    p_source_type, p_source_id, p_note, p_owner_type, p_owner_id);

  SELECT cl.total_value INTO v_val1 FROM public.item_cost_layers cl
   WHERE cl.product_id = p_product_id AND cl.warehouse_id = p_warehouse_id
     AND cl.owner_type = p_owner_type AND cl.owner_id IS NOT DISTINCT FROM p_owner_id;
  v_val1 := coalesce(v_val1, 0);
  v_value := CASE WHEN p_signed_qty > 0 THEN round(abs(v_val1 - v_val0), 2)
                  ELSE round(abs(v_val0 - v_val1), 2) END;
  UPDATE public.stock_movements SET total_cost = v_value,
    unit_cost = CASE WHEN p_signed_qty <> 0 THEN round(v_value / abs(p_signed_qty), 4) ELSE unit_cost END
   WHERE id = v_movement_id;
  PERFORM set_config('app.stock_engine', 'off', true);
END;
$$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.apply_cost_movement(p_product_id uuid, p_warehouse_id uuid, p_signed_qty numeric, p_incoming_cost numeric DEFAULT NULL::numeric, p_source_type text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text, p_owner_type public.owner_type DEFAULT 'COMPANY'::public.owner_type, p_owner_id uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user     uuid := auth.uid();
  v_method   public.costing_method := CASE
    WHEN p_owner_type = 'COMPANY'::public.owner_type
      THEN public.company_costing_method()
    ELSE 'MOVING_AVERAGE'::public.costing_method
  END;
  v_qty0     numeric := 0;
  v_val0     numeric := 0;
  v_in_cost  numeric;
  v_out_cost numeric;
  v_qty1     numeric;
  v_val1     numeric;
  v_tx_cost  numeric;
BEGIN
  IF p_signed_qty IS NULL OR p_signed_qty = 0 THEN RETURN; END IF;
  IF p_signed_qty <> round(p_signed_qty, 3) THEN
    RAISE EXCEPTION 'Stock movement quantity exceeds the supported precision of three decimal places'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_product_id IS NULL OR p_warehouse_id IS NULL THEN
    RAISE EXCEPTION 'Item and location are required to value a movement';
  END IF;
  IF p_owner_type = 'COMPANY'::public.owner_type
     AND v_method IS DISTINCT FROM 'MOVING_AVERAGE'::public.costing_method THEN
    RAISE EXCEPTION
      'Company stock posting is blocked because the saved costing method (%) is not supported. Switch to MOVING_AVERAGE in Stock Settings before posting stock documents.',
      v_method USING ERRCODE = '55000';
  END IF;

  SELECT cl.quantity, cl.total_value INTO v_qty0, v_val0
    FROM public.item_cost_layers cl
   WHERE cl.product_id = p_product_id AND cl.warehouse_id = p_warehouse_id
     AND cl.owner_type = p_owner_type AND cl.owner_id IS NOT DISTINCT FROM p_owner_id
   FOR UPDATE;
  v_qty0 := coalesce(v_qty0, 0);
  v_val0 := coalesce(v_val0, 0);
  v_qty1 := round(v_qty0 + p_signed_qty, 3);

  IF p_signed_qty > 0 THEN
    v_in_cost := coalesce(
      p_incoming_cost,
      CASE WHEN v_qty0 > 0 THEN round(v_val0 / v_qty0, 4) END,
      (SELECT p.cost_price FROM public.products p WHERE p.id = p_product_id), 0);
    v_val1 := v_val0 + round(p_signed_qty * v_in_cost, 2);
    v_tx_cost := coalesce(p_incoming_cost, v_in_cost, 0);
  ELSE
    v_out_cost := CASE WHEN v_qty0 > 0 THEN round(v_val0 / v_qty0, 4)
                       ELSE coalesce((SELECT p.cost_price FROM public.products p WHERE p.id = p_product_id), 0)
                  END;
    -- Do not clamp at zero: a negative value is the estimated cost of an
    -- oversold balance and is settled by the next receipt.
    v_val1 := v_val0 - round(abs(p_signed_qty) * v_out_cost, 2);
    v_tx_cost := coalesce(v_out_cost, 0);
  END IF;

  INSERT INTO public.item_cost_layers
    (product_id, warehouse_id, owner_type, owner_id, quantity, total_value,
     valuation_method, last_unit_cost, last_movement_at, updated_at)
  VALUES
    (p_product_id, p_warehouse_id, p_owner_type, p_owner_id, v_qty1, v_val1,
     v_method, coalesce(p_incoming_cost, v_in_cost, v_out_cost, 0), now(), now())
  ON CONFLICT (product_id, warehouse_id, owner_type, owner_id)
  DO UPDATE SET quantity = EXCLUDED.quantity, total_value = EXCLUDED.total_value,
                valuation_method = EXCLUDED.valuation_method,
                last_unit_cost = EXCLUDED.last_unit_cost, last_movement_at = now(), updated_at = now();

  INSERT INTO public.item_cost_transactions
    (product_id, warehouse_id, owner_type, owner_id, direction, quantity, unit_cost, value,
     method, quantity_before, value_before, quantity_after, value_after, source_type, source_id, note)
  VALUES
    (p_product_id, p_warehouse_id, p_owner_type, p_owner_id,
     CASE WHEN p_signed_qty > 0 THEN 'IN' ELSE 'OUT' END, abs(p_signed_qty), v_tx_cost,
     round(abs(p_signed_qty) * v_tx_cost, 2), v_method, v_qty0, v_val0, v_qty1, v_val1,
     p_source_type, p_source_id, p_note);

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (v_user, 'cost.movement_applied', 'product', p_product_id,
    jsonb_build_object('warehouse_id', p_warehouse_id, 'method', v_method,
      'direction', CASE WHEN p_signed_qty > 0 THEN 'IN' ELSE 'OUT' END,
      'quantity', abs(p_signed_qty), 'actual_purchase_cost', CASE WHEN p_signed_qty > 0 THEN p_incoming_cost ELSE NULL END,
      'valuation_unit_cost', CASE WHEN p_signed_qty > 0 THEN v_in_cost ELSE v_out_cost END,
      'quantity_after', v_qty1, 'value_after', v_val1, 'source_type', p_source_type, 'source_id', p_source_id));
END;
$$;

-- source: 004_partners_and_ledgers.sql
CREATE OR REPLACE FUNCTION public.customer_credit_limit_allows(p_customer_id uuid, p_new_due numeric) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.customers AS c
    LEFT JOIN public.company_settings AS s ON s.id = 1
    WHERE c.id = p_customer_id
      AND (
        coalesce(s.enforce_customer_credit_limit, FALSE) IS NOT TRUE
        OR coalesce(c.credit_limit, 0) = 0
        OR coalesce(c.balance, 0) + greatest(coalesce(p_new_due, 0), 0) <= c.credit_limit
      )
  )
$$;

-- source: 011_treasury_and_payment_methods.sql
CREATE OR REPLACE FUNCTION public.resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean DEFAULT true) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_id text;
  v_stored text;
  v_enabled boolean;
BEGIN
  v_id := public.payment_method_resolve_id(p_value);
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'طريقة دفع غير صالحة: %', coalesce(p_value, '(فارغ)')
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_id NOT IN ('cash', 'credit', 'bank_transfer', 'mobile_money') THEN
    RAISE EXCEPTION 'طريقة الدفع متوقفة. الخيارات المعتمدة: نقداً، آجل، تحويل بنكي، محفظة إلكترونية.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT coalesce(s.enabled, true) AND m.is_active
    INTO v_enabled
    FROM public.payment_methods m
    LEFT JOIN public.payment_method_settings s ON s.payment_method_id = m.id
   WHERE m.id = v_id;
  IF v_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'طريقة الدفع غير مفعّلة: %', p_value
      USING ERRCODE = 'check_violation';
  END IF;
  IF p_strict_context AND NOT public.payment_method_is_allowed(v_id, coalesce(p_context, 'pos')) THEN
    RAISE EXCEPTION 'طريقة الدفع غير مسموح بها في هذا القسم: %', p_value
      USING ERRCODE = 'check_violation';
  END IF;

  v_stored := public.payment_method_legacy_id(v_id);
  IF v_stored IS NULL THEN
    RAISE EXCEPTION 'تعذّر تحويل طريقة الدفع إلى قيمة قاعدة بيانات: %', p_value
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN v_stored;
END $$;

-- source: 011_treasury_and_payment_methods.sql
CREATE OR REPLACE FUNCTION public.payment_method_ledger_account(p_stored text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT CASE lower(btrim(coalesce(p_stored, '')))
    WHEN 'credit' THEN NULL
    WHEN 'split' THEN NULL
    WHEN 'cash' THEN '1101'
    WHEN 'bank' THEN '1111'
    WHEN 'bank_transfer' THEN '1111'
    WHEN 'card' THEN '1111'
    WHEN 'kuraimi_bank' THEN '1111'
    WHEN 'yemen_kuwait_bank' THEN '1111'
    WHEN 'cheque' THEN '1221'
    WHEN 'mobile_money' THEN '1131'
    WHEN 'wallet' THEN '1131'
    WHEN 'jawali' THEN '1131'
    WHEN 'jaib' THEN '1131'
    WHEN 'floosak' THEN '1131'
    WHEN 'one_cash' THEN '1131'
    ELSE m.default_account_code
  END
  FROM (SELECT 1) AS singleton
  LEFT JOIN public.payment_methods m ON m.id = public.payment_method_resolve_id(p_stored);
$$;

-- source: 011_treasury_and_payment_methods.sql
CREATE OR REPLACE FUNCTION public.resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid DEFAULT NULL::uuid, p_bank_account_id uuid DEFAULT NULL::uuid, p_payment_method_id text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_code text;
  v_norm_method text := lower(btrim(coalesce(p_payment_method, '')));
  v_norm_catalog_id text := lower(btrim(coalesce(p_payment_method_id, '')));
BEGIN
  -- 0. إذا كان الدفع آجل، فلا يوجد حساب تسوية نقدية (NULL)
  IF v_norm_method = 'credit' OR v_norm_catalog_id = 'credit' THEN
    RETURN NULL;
  END IF;

  -- 1. الصناديق: إذا تم تمرير صندوق محدد ومفعل
  IF p_cashbox_id IS NOT NULL THEN
    SELECT a.code INTO v_code
    FROM public.cashboxes c
    JOIN public.accounts a ON a.id = c.account_id
    WHERE c.id = p_cashbox_id AND c.is_active = true;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 2. البنوك والمحافظ: إذا تم تمرير حساب بنكي/محفظة محددة ومفعلة
  IF p_bank_account_id IS NOT NULL THEN
    SELECT a.code INTO v_code
    FROM public.company_bank_accounts b
    JOIN public.accounts a ON a.id = b.account_id
    WHERE b.id = p_bank_account_id AND b.is_active = true;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 3. الشيكات: تُسوّى محاسبياً على حساب أوراق القبض برسم التحصيل (1221)
  IF v_norm_method = 'cheque' OR v_norm_catalog_id = 'cheque' THEN
    SELECT a.code INTO v_code FROM public.accounts a WHERE a.code = '1221';
    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 4. فحص إعدادات المنشأة لطريقة الدفع (payment_method_settings.default_account_id)
  IF v_norm_catalog_id <> '' THEN
    SELECT a.code INTO v_code
    FROM public.payment_method_settings s
    JOIN public.accounts a ON a.id = s.default_account_id
    WHERE s.payment_method_id = v_norm_catalog_id;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;

    -- فحص كود الحساب الافتراضي بالكتالوج (default_account_code)
    SELECT m.default_account_code INTO v_code
    FROM public.payment_methods m
    WHERE m.id = v_norm_catalog_id;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 5. البديل المتوافق مع كتالوج طرق الدفع التاريخي
  RETURN public.ledger_account_code_for_payment_method(coalesce(nullif(v_norm_method, ''), v_norm_catalog_id));
END;
$$;

-- source: 011_treasury_and_payment_methods.sql
CREATE OR REPLACE FUNCTION public.derive_payment_status(p_paid numeric, p_total numeric) RETURNS public.payment_status
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE
    WHEN coalesce(p_total, 0) <= 0            THEN 'unpaid'::public.payment_status
    WHEN coalesce(p_paid, 0) <= 0             THEN 'unpaid'::public.payment_status
    WHEN p_paid >= p_total - 0.005            THEN 'paid'::public.payment_status
    ELSE 'partial'::public.payment_status
  END
$$;

-- source: 012_milling_and_custody.sql
CREATE OR REPLACE FUNCTION public.next_invoice_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('sales_invoice');
END $$;

-- source: 005_products_and_inventory.sql
CREATE OR REPLACE FUNCTION public.product_quantity_in_base(_product_id uuid, _quantity numeric, _unit_id uuid, _direction text) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_increment numeric;
  v_base_quantity numeric;
BEGIN
  IF _quantity IS NULL OR _quantity <= 0 THEN
    RAISE EXCEPTION 'Document quantity must be positive' USING ERRCODE = '22023';
  END IF;
  SELECT pu.quantity_increment
    INTO v_increment
    FROM public.product_uoms pu
   WHERE pu.product_id = _product_id
     AND pu.unit_id = coalesce(
       _unit_id,
       (SELECT coalesce(p.base_uom_id, p.unit_id)
          FROM public.products p WHERE p.id = _product_id)
     )
     AND pu.is_active;
  v_increment := coalesce(v_increment, 0.001);
  IF mod(_quantity, v_increment) <> 0 THEN
    RAISE EXCEPTION 'Quantity for item % must be a multiple of %',
      _product_id, v_increment USING ERRCODE = '22023';
  END IF;
  v_base_quantity := _quantity * public.product_uom_factor(_product_id, _unit_id, _direction);

  -- Current inventory, batch and cost tables store three decimal places.
  -- Refuse a conversion that would be silently rounded by those tables.
  IF v_base_quantity <> round(v_base_quantity, 3) THEN
    RAISE EXCEPTION
      'Converted quantity for item % exceeds current inventory precision (0.001); use a finer base unit',
      _product_id USING ERRCODE = '22023';
  END IF;
  RETURN v_base_quantity;
END;
$$;

-- source: 005_products_and_inventory.sql
CREATE OR REPLACE FUNCTION public.product_uom_price(_product_id uuid, _unit_id uuid, _direction text, _company_id integer DEFAULT 1) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_base_unit uuid;
  v_unit_id uuid;
  v_factor numeric;
  v_base_price numeric;
  v_unit_price numeric;
BEGIN
  IF coalesce(_direction, '') NOT IN ('SALE', 'PURCHASE') THEN
    RAISE EXCEPTION 'Unsupported product unit direction: %', _direction
      USING ERRCODE = '22023';
  END IF;
  v_factor := public.product_uom_factor(_product_id, _unit_id, _direction);

  SELECT coalesce(p.base_uom_id, p.unit_id),
         CASE WHEN _direction = 'SALE'
              THEN coalesce(ci.default_sale_price, p.sale_price)
              ELSE coalesce(ci.default_cost, p.cost_price)
          END
    INTO v_base_unit, v_base_price
    FROM public.products p
    LEFT JOIN public.company_items ci
      ON ci.item_id = p.id AND ci.company_id = _company_id AND ci.is_active
   WHERE p.id = _product_id AND p.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % is not available', _product_id;
  END IF;

  v_unit_id := coalesce(_unit_id, v_base_unit);
  IF v_unit_id IS NOT DISTINCT FROM v_base_unit THEN
    RETURN coalesce(v_base_price, 0);
  END IF;
  SELECT CASE WHEN _direction = 'SALE' THEN pr.sale_price ELSE pr.purchase_price END
    INTO v_unit_price
    FROM public.product_uoms pu
    LEFT JOIN public.product_uom_prices pr
      ON pr.product_uom_id = pu.id AND pr.company_id = _company_id
   WHERE pu.product_id = _product_id AND pu.unit_id = v_unit_id
     AND pu.is_active;

  RETURN coalesce(v_unit_price, coalesce(v_base_price, 0) * v_factor);
END;
$$;

-- source: 005_products_and_inventory.sql
CREATE OR REPLACE FUNCTION public.product_uom_factor(_product_id uuid, _unit_id uuid, _direction text) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_base_unit uuid;
  v_unit_id uuid;
  v_factor numeric;
  v_active boolean;
  v_allowed boolean;
BEGIN
  IF coalesce(_direction, '') NOT IN ('SALE', 'PURCHASE') THEN
    RAISE EXCEPTION 'Unsupported product unit direction: %', _direction
      USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(p.base_uom_id, p.unit_id)
    INTO v_base_unit
    FROM public.products p
   WHERE p.id = _product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % does not exist', _product_id;
  END IF;

  v_unit_id := coalesce(_unit_id, v_base_unit);
  IF v_unit_id IS NULL THEN
    IF _unit_id IS NULL THEN RETURN 1; END IF;
    RAISE EXCEPTION 'Item % has no base unit configured', _product_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT pu.factor_to_base, pu.is_active,
         CASE WHEN _direction = 'SALE' THEN pu.can_sell ELSE pu.can_purchase END
    INTO v_factor, v_active, v_allowed
    FROM public.product_uoms pu
   WHERE pu.product_id = _product_id AND pu.unit_id = v_unit_id;

  IF FOUND THEN
    IF v_active IS NOT TRUE OR v_allowed IS NOT TRUE THEN
      RAISE EXCEPTION 'Unit % is not enabled for % on item %',
        v_unit_id, lower(_direction), _product_id USING ERRCODE = 'check_violation';
    END IF;
    RETURN v_factor;
  END IF;

  -- Compatibility for existing products and existing callers: the old unit_id
  -- remains the base unit until the item-unit settings are explicitly saved.
  IF v_base_unit IS NOT NULL AND v_unit_id = v_base_unit THEN
    RETURN 1;
  END IF;

  RAISE EXCEPTION 'Unit % is not configured for item %', v_unit_id, _product_id
    USING ERRCODE = 'check_violation';
END;
$$;

-- source: 005_products_and_inventory.sql
CREATE OR REPLACE FUNCTION public.item_effective_policy(p_item_id uuid) RETURNS public.inventory_policy
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(ci.inventory_policy, p.inventory_policy)
  FROM public.products p
  LEFT JOIN public.company_items ci
    ON ci.item_id = p.id AND ci.company_id = 1 AND ci.is_active
  WHERE p.id = p_item_id
$$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.item_has_stock_history(p_item_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.product_id = p_item_id)
      OR EXISTS (SELECT 1 FROM public.inventory i WHERE i.product_id = p_item_id AND i.quantity <> 0)
$$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.resolve_unit_cost(p_product_id uuid, p_warehouse_id uuid DEFAULT NULL::uuid, p_as_of timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_method public.costing_method := public.company_costing_method();
  v_layer  record;
  v_cat    numeric;
  v_standard numeric;
BEGIN
  IF p_product_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Standard cost is a property of the item, not of the warehouse: the same
  -- standard applies everywhere, and that is what makes it a standard.
  IF v_method = 'STANDARD' THEN
    SELECT p.standard_cost
      INTO v_standard
      FROM public.products p
     WHERE p.id = p_product_id;

    IF v_standard IS NOT NULL THEN
      RETURN v_standard;
    END IF;
    -- No standard set yet: fall through to the layer, then to the catalogue.
    -- A zero would be worse than a reference, because zero margin hides a
    -- missing configuration instead of reporting it.
  END IF;

  -- Company-owned layer, optionally at a specific warehouse. Aggregated
  -- across warehouses when none is named, because a valuation belongs to the
  -- company unless the caller is asking about one silo.
  SELECT sum(cl.quantity)                                   AS qty,
         sum(cl.total_value)                                AS val,
         CASE WHEN sum(cl.quantity) <> 0
              THEN round(sum(cl.total_value) / sum(cl.quantity), 4)
              ELSE 0 END                                    AS avg_cost,
         bool_or(cl.valuation_method = 'STANDARD')          AS any_standard
    INTO v_layer
    FROM public.item_cost_layers cl
   WHERE cl.product_id = p_product_id
     AND cl.owner_type = 'COMPANY'::public.owner_type
     AND (p_warehouse_id IS NULL OR cl.warehouse_id = p_warehouse_id)
     AND (p_as_of IS NULL OR cl.updated_at <= p_as_of);

  IF v_layer.qty IS NOT NULL AND v_layer.qty <> 0 AND NOT v_layer.any_standard THEN
    RETURN v_layer.avg_cost;
  END IF;

  -- Last resort: the catalogue reference, clearly a reference and not an
  -- actual. Callers that report a margin must say so when this is what they
  -- used, which resolve_unit_cost signals by returning a cost with no
  -- supporting movement.
  SELECT p.cost_price INTO v_cat FROM public.products p WHERE p.id = p_product_id;
  RETURN coalesce(v_cat, 0);
END $$;

-- source: 005_products_and_inventory.sql
CREATE OR REPLACE FUNCTION public.approve_item_policy_change(_item_id uuid, _new_nature public.item_nature, _new_policy public.inventory_policy, _new_costing public.costing_method, _new_tracking public.item_tracking, _reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user    uuid := auth.uid();
  v_before  jsonb;
  v_after   jsonb;
  v_product public.products%ROWTYPE;
  v_balance numeric;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT (public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')) THEN
    RAISE EXCEPTION 'Only an owner or manager may approve an item policy change';
  END IF;

  IF coalesce(btrim(_reason), '') = '' THEN
    RAISE EXCEPTION 'A written reason is required for every policy change';
  END IF;

  SELECT * INTO v_product FROM public.products WHERE id = _item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item % does not exist', _item_id;
  END IF;

  -- ------------------------------------------------------------------ rules
  -- Rule 2: a SERVICE is not a way to switch stock off, and it can never hold
  -- a stock balance. Allowing SERVICE + TRACKED would resurrect the exact
  -- workaround this project is removing.
  IF _new_nature = 'SERVICE' AND _new_policy <> 'UNTRACKED' THEN
    RAISE EXCEPTION 'A SERVICE can only be UNTRACKED';
  END IF;

  IF _new_policy = 'UNTRACKED' AND _new_tracking <> 'NONE' THEN
    RAISE EXCEPTION 'An UNTRACKED item cannot require batch or serial tracking';
  END IF;

  IF _new_costing = 'NONE' AND _new_policy <> 'UNTRACKED' THEN
    RAISE EXCEPTION 'Costing method NONE is only valid for an UNTRACKED item';
  END IF;

  -- Moving a good OUT of tracking while it still holds stock would orphan that
  -- stock. The operator must clear the balance first (sell it, adjust it to
  -- zero, or move it to a customer-owned position) so the numbers stay honest.
  SELECT coalesce(sum(i.quantity), 0)
    INTO v_balance
  FROM public.inventory i
  WHERE i.product_id = _item_id
    AND i.owner_type = 'COMPANY'
    AND i.owner_id IS NULL;

  IF _new_policy <> 'TRACKED'
     AND v_product.inventory_policy = 'TRACKED'
     AND v_balance <> 0 THEN
    RAISE EXCEPTION
      'Item % still holds % units. Clear the balance with an adjustment before leaving TRACKED.',
      _item_id, v_balance;
  END IF;

  -- A tracked item needs a costing method that can actually value it.
  IF _new_policy = 'TRACKED' AND _new_costing = 'NONE' THEN
    RAISE EXCEPTION 'A TRACKED item requires a costing method other than NONE';
  END IF;

  v_before := jsonb_build_object(
    'item_nature', v_product.item_nature,
    'inventory_policy', v_product.inventory_policy,
    'costing_method', v_product.costing_method,
    'tracking', v_product.tracking
  );
  v_after := jsonb_build_object(
    'item_nature', _new_nature,
    'inventory_policy', _new_policy,
    'costing_method', _new_costing,
    'tracking', _new_tracking
  );

  -- Open the guard for this transaction only. set_config(..., true) is
  -- transaction-scoped, so the exemption cannot leak to another statement.
  PERFORM set_config('app.allow_policy_change', 'on', true);

  UPDATE public.products
  SET item_nature      = _new_nature,
      inventory_policy = _new_policy,
      costing_method   = _new_costing,
      tracking         = _new_tracking,
      updated_at       = now()
  WHERE id = _item_id;

  -- ⚠️ كان الوسيط الخامس هو نص السبب (btrim(_reason)) بينما توقيع الدالة
  --    p_source text — أي أن "المصدر" يُكتب داخل payload.source_document
  --    ويضيع السبب. أُصلح ليمرّر السبب في مكانه الصحيح، والمصدر ثابت.
  RETURN public.audit_item_policy_snapshot(
    _item_id,
    'item_policy.changed',
    v_before,
    v_after,
    'approval:' || btrim(_reason)
  );
END $$;

-- source: 007_sales_and_collections.sql
CREATE OR REPLACE FUNCTION public.customer_balance_lock(p_customer_id uuid) RETURNS numeric
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_balance numeric;
BEGIN
  IF p_customer_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT c.balance INTO v_balance
    FROM public.customers c
   WHERE c.id = p_customer_id
   FOR UPDATE;
  RETURN v_balance;
END;
$$;

-- source: 009_accounting_ledger.sql
CREATE OR REPLACE FUNCTION public.next_journal_number(p_date date) RETURNS text
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  SELECT 'JE-' || to_char(p_date, 'YYYYMMDD') || '-' ||
         lpad(nextval('public.journal_entry_seq')::text, 4, '0')
$$;

-- source: 011_treasury_and_payment_methods.sql
CREATE OR REPLACE FUNCTION public.post_sales_invoice(p_invoice_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user    uuid := auth.uid();
  v_inv     record;
  v_existing uuid;
  v_entry   uuid;
  v_lines   jsonb := '[]'::jsonb;
  v_cash_acct text;
  v_split_acct text;
  v_collectable numeric := 0;
  v_split_total numeric := 0;
  v_service_total numeric := 0;
  v_cost    record;
  r         record;
  r_split   record;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF NOT (public.has_role(v_user,'owner') OR public.has_role(v_user,'manager')
          OR public.has_role(v_user,'accountant') OR
          (public.has_role(v_user,'cashier') AND
           current_setting('app.payment_split_internal_post', true) = 'on')) THEN
    RAISE EXCEPTION 'Only an owner, manager or accountant may post an invoice';
  END IF;

  SELECT * INTO v_inv FROM public.sales_invoices WHERE id = p_invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;

  IF v_inv.status IN ('draft','cancelled') THEN
    RAISE EXCEPTION 'Invoice % is % - only confirmed, paid or partial invoices post',
      v_inv.invoice_number, v_inv.status;
  END IF;

  IF v_inv.paid < 0 THEN
    RAISE EXCEPTION 'Invoice % carries a negative payment (%). A refund is a credit note, not a negative payment.',
      v_inv.invoice_number, v_inv.paid;
  END IF;
  IF v_inv.paid > v_inv.total THEN
    RAISE EXCEPTION 'Invoice % was paid % against a total of %. Fix the invoice before posting - a payment cannot exceed the invoice.',
      v_inv.invoice_number, v_inv.paid, v_inv.total;
  END IF;
  IF v_inv.tax < 0 THEN
    RAISE EXCEPTION 'Invoice % carries a negative tax amount', v_inv.invoice_number;
  END IF;

  SELECT id INTO v_existing
    FROM public.journal_entries
   WHERE source_type = 'sales_invoice' AND source_id = p_invoice_id
     AND status <> 'REVERSED';
  IF v_existing IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice % has already been posted to the ledger', v_inv.invoice_number;
  END IF;

  -- حل حساب التسوية المفرد
  v_cash_acct := public.resolve_document_settlement_account(
    v_inv.payment_method::text,
    v_inv.cashbox_id,
    v_inv.bank_account_id,
    v_inv.payment_method_id
  );
  v_collectable := greatest(v_inv.total - v_inv.paid, 0);

  -- ── الإيراد دائن: بند مُصنَّف حسب item_class ──
  FOR r IN
    SELECT coalesce(p.item_class::text, 'UNCLASSIFIED') AS bucket, sum(it.total) AS amount
      FROM public.sales_invoice_items it
      LEFT JOIN public.products p ON p.id = it.product_id
     WHERE it.invoice_id = p_invoice_id
       AND it.product_id IS NOT NULL
     GROUP BY coalesce(p.item_class::text, 'UNCLASSIFIED')
    HAVING sum(it.total) <> 0
  LOOP
    v_lines := v_lines || jsonb_build_object(
      'account_code', CASE r.bucket
                        WHEN 'BY_PRODUCT' THEN '4211'
                        WHEN 'SERVICE'    THEN '4311'
                        ELSE '4111' END,
      'credit', round(r.amount, 2),
      'memo', 'إيراد ' || r.bucket);
  END LOOP;

  -- ── الإيراد دائن: الخدمة الحرة ──
  SELECT coalesce(sum(l.total), 0) INTO v_service_total
    FROM public.ad_hoc_service_lines l
   WHERE l.invoice_id = p_invoice_id;
  IF v_service_total <> 0 THEN
    v_lines := v_lines || jsonb_build_object(
      'account_code', '4311',
      'credit', round(v_service_total, 2),
      'memo', 'إيراد خدمة حرة (AD_HOC_SERVICE)');
  END IF;

  IF jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'Invoice % has no revenue lines', v_inv.invoice_number;
  END IF;

  -- ── أسطر التحصيل (مدين) ──
  IF v_inv.paid > 0 THEN
    -- فحص الدفع المجزأ أولاً: إذا كانت هناك سجلات تجزئة
    IF EXISTS (SELECT 1 FROM public.customer_payment_splits WHERE invoice_id = p_invoice_id) THEN
      SELECT round(coalesce(sum(amount), 0), 2)
        INTO v_split_total
        FROM public.customer_payment_splits
       WHERE invoice_id = p_invoice_id;
      IF v_split_total <> round(v_inv.paid, 2) THEN
        RAISE EXCEPTION 'Invoice % split total (%) does not match paid amount (%)',
          v_inv.invoice_number, v_split_total, round(v_inv.paid, 2);
      END IF;

      FOR r_split IN
        SELECT method::text AS method, amount, cashbox_id, bank_account_id,
               payment_method_id, reference_no
        FROM public.customer_payment_splits
        WHERE invoice_id = p_invoice_id
      LOOP
        IF r_split.amount > 0 THEN
          v_split_acct := public.resolve_document_settlement_account(
            r_split.method, r_split.cashbox_id, r_split.bank_account_id,
            coalesce(r_split.payment_method_id, r_split.method)
          );
          IF v_split_acct IS NULL THEN
            RAISE EXCEPTION 'No ledger account could be resolved for split tender %', r_split.method;
          END IF;
          v_lines := v_lines || jsonb_build_object(
            'account_code', v_split_acct,
            'debit', round(r_split.amount, 2),
            'memo', 'تحصيل مجزأ عبر ' || r_split.method ||
                    coalesce(' — ' || nullif(r_split.reference_no, ''), ''));
        END IF;
      END LOOP;
    ELSIF v_cash_acct IS NOT NULL THEN
      -- دفع مفرد
      v_lines := v_lines || jsonb_build_object(
        'account_code', v_cash_acct,
        'debit', round(v_inv.paid, 2),
        'memo', CASE
                  WHEN v_cash_acct = '1111' THEN 'تحصيل عبر البنك'
                  WHEN v_cash_acct = '1131' THEN 'تحصيل عبر المحفظة الإلكترونية'
                  ELSE 'تحصيل نقدي بالصندوق'
                END);
    END IF;
  END IF;

  -- سطر الآجل (مدين - ذمم العملاء 1211)
  IF v_collectable > 0 THEN
    v_lines := v_lines || jsonb_build_object(
      'account_code', '1211',
      'debit', round(v_collectable, 2),
      'partner_type', 'customer',
      'partner_id', v_inv.customer_id,
      'memo', 'ذمم العميل ' || coalesce(v_inv.invoice_number, ''));
  END IF;

  -- سطر الضريبة
  IF v_inv.tax > 0 THEN
    v_lines := v_lines || jsonb_build_object(
      'account_code', '2311',
      'credit', round(v_inv.tax, 2),
      'memo', 'ضريبة مخرجات مستحقة');
  END IF;

  -- إنشاء وترحيل قيد اليومية
  v_entry := public.post_journal_entry(
    p_entry_date := v_inv.created_at::date,
    p_memo := 'ترحيل فاتورة مبيعات ' || v_inv.invoice_number,
    p_lines := v_lines,
    p_source_type := 'sales_invoice',
    p_source_id := p_invoice_id,
    p_entry_number := 'JE-SI-' || v_inv.invoice_number
  );

  -- ترحيل تكلفة المبيعات حسب فئة الصنف من تكلفة حركة الصرف الفعلية.
  PERFORM public.post_sales_invoice_cogs(p_invoice_id,v_inv.created_at::date,v_inv.invoice_number);

  RETURN v_entry;
END;
$$;

-- source: 009_accounting_ledger.sql
CREATE OR REPLACE FUNCTION public.post_sales_invoice_cogs(p_invoice_id uuid, p_entry_date date, p_invoice_number text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_cost numeric;
  v_lines jsonb:='[]'::jsonb;
  r record;
BEGIN
  SELECT coalesce(sum(sm.total_cost),0) INTO v_cost
    FROM public.stock_movements sm
   WHERE sm.source_type='sales_invoice' AND sm.source_id=p_invoice_id AND sm.movement_type='sale';
  IF v_cost<=0 THEN RETURN; END IF;
  v_lines:=jsonb_build_array(jsonb_build_object('account_code','5111','debit',round(v_cost,2),'memo','تكلفة المبيعات'));
  FOR r IN
    SELECT CASE p.item_class WHEN 'RAW_MATERIAL' THEN '1311' WHEN 'BY_PRODUCT' THEN '1314'
                              WHEN 'PACKAGING' THEN '1315' ELSE '1313' END AS account_code,
           round(sum(sm.total_cost),2) AS amount,
           coalesce(p.item_class::text,'FINISHED_GOOD') AS item_class
      FROM public.stock_movements sm JOIN public.products p ON p.id=sm.product_id
     WHERE sm.source_type='sales_invoice' AND sm.source_id=p_invoice_id AND sm.movement_type='sale'
     GROUP BY 1,3 HAVING sum(sm.total_cost)>0
  LOOP
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
      'account_code',r.account_code,'credit',r.amount,'memo','صرف مخزون '||r.item_class));
  END LOOP;
  -- Preserve cents when grouping account codes by placing any rounding
  -- difference on the last inventory credit line.
  SELECT round(sum(coalesce((x->>'credit')::numeric,0)),2) INTO v_cost
    FROM jsonb_array_elements(v_lines) x WHERE x ? 'credit';
  IF v_cost<>round((SELECT coalesce(sum(sm.total_cost),0) FROM public.stock_movements sm
    WHERE sm.source_type='sales_invoice' AND sm.source_id=p_invoice_id AND sm.movement_type='sale'),2) THEN
    RAISE EXCEPTION 'تكلفة المبيعات حسب فئة المخزون غير متزنة';
  END IF;
  PERFORM public.post_journal_entry(
    p_entry_date,'تكلفة البضاعة المباعة - فاتورة '||p_invoice_number,v_lines,
    'sales_invoice_cogs',p_invoice_id,'JE-COGS-'||p_invoice_number);
END;
$$;

-- source: 009_accounting_ledger.sql
CREATE OR REPLACE FUNCTION public.balance_and_post_return(p_memo text, p_date date, p_source_type text, p_source_id uuid, p_lines jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_d numeric := 0;
  v_c numeric := 0;
  v_diff numeric;
  r jsonb;
  v_lines jsonb := p_lines;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    v_d := v_d + coalesce((r->>'debit')::numeric, 0);
    v_c := v_c + coalesce((r->>'credit')::numeric, 0);
  END LOOP;

  v_diff := round(v_d - v_c, 2);
  IF v_diff <> 0 THEN
    -- فرق الهامش (سعر البيع مقابل التكلفة) في المرتجع. يُكتب على 5911 —
    -- الحساب المخصص للتسويات في الدليل — فيظهر في ميزان المراجعة ولا يُخفى.
    IF v_diff > 0 THEN
      v_lines := v_lines || jsonb_build_object(
        'account_code', '5911', 'credit', v_diff, 'memo', 'فارق قيمة المرتجع');
    ELSE
      v_lines := v_lines || jsonb_build_object(
        'account_code', '5911', 'debit', -v_diff, 'memo', 'فارق قيمة المرتجع');
    END IF;
  END IF;

  RETURN public.create_journal_entry(p_memo, p_date, p_source_type, p_source_id, true, v_lines);
END $$;

-- source: 009_accounting_ledger.sql
CREATE OR REPLACE FUNCTION public.create_journal_entry(p_memo text, p_entry_date date DEFAULT CURRENT_DATE, p_source_type text DEFAULT NULL::text, p_source_id uuid DEFAULT NULL::uuid, p_is_system boolean DEFAULT false, p_lines jsonb DEFAULT '[]'::jsonb, p_is_reversal boolean DEFAULT false) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
  v_id   uuid;
  v_num  text;
  v_d    numeric := 0;
  v_c    numeric := 0;
  src    jsonb;
  v_missing integer;
  v_blocked integer;
  v_sideless text;
  v_system_accounts integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- T-03: فحص الدور — القيد اليدوي (p_is_system=false) للمحاسبة فقط.
  -- القيد النظامي (من دوال الترحيل SECURITY DEFINER) مسموح لأي موظف مصادق:
  -- فالكاشير يبيع عبر create_sale، وترحيل فاتورته جزء من نفس العملية
  -- (قرار T-06-b المعتمد: مسار POS يستمر مع الترحيل التلقائي).
  IF NOT coalesce(p_is_system, false) THEN
    IF NOT (public.has_role(v_user, 'owner')
            OR public.has_role(v_user, 'manager')
            OR public.has_role(v_user, 'accountant')) THEN
      RAISE EXCEPTION 'Only an owner, manager or accountant may create manual journal entries';
    END IF;
  END IF;

  IF p_memo IS NULL OR btrim(p_memo) = '' THEN
    RAISE EXCEPTION 'A journal entry needs a description';
  END IF;
  IF p_lines IS NULL OR jsonb_array_length(p_lines) < 2 THEN
    RAISE EXCEPTION 'A journal entry needs at least two lines - one to debit and one to credit';
  END IF;

  -- A line must carry exactly one side. Checked up front, before the entry
  -- header is written, so a rejected line never leaves a DRAFT entry behind
  -- in the table for someone to find later and wonder about.
  SELECT string_agg(coalesce(ln->>'account_code', '?'), '، ') INTO v_sideless
    FROM jsonb_array_elements(p_lines) AS ln
   WHERE coalesce((ln->>'debit')::numeric, 0) = 0
     AND coalesce((ln->>'credit')::numeric, 0) = 0;
  IF v_sideless IS NOT NULL THEN
    RAISE EXCEPTION
      'Line(s) % carry neither a debit nor a credit. Every line must have exactly one side.',
      v_sideless;
  END IF;

  -- T-03: اليدوي لا يلمس حسابات النظام. دوال الترحيل تمرر p_is_system = true
  -- فتعمل كما كانت؛ النداء اليدوي (false) يُرفض إن كان أي حساب هدفه نظاميًا.
  IF NOT coalesce(p_is_system, false) THEN
    SELECT count(*) INTO v_system_accounts
      FROM jsonb_array_elements(p_lines) AS ln
      JOIN public.accounts a ON a.code = ln->>'account_code'
     WHERE a.is_system;
    IF v_system_accounts > 0 THEN
      RAISE EXCEPTION
        '% line(s) target a system account. Manual entries cannot post to system accounts.',
        v_system_accounts;
    END IF;
  END IF;

  -- T-19: لا قيد جديد بتاريخ فترة مقفلة. القيد العكسي مستثنى: هو يُلغي قيدًا
  -- قائمًا ولا ينشئ رقمًا جديدًا، ومنعُه يترك خطأً لا يمكن تصحيحه.
  IF NOT coalesce(p_is_reversal, false) THEN
    PERFORM public.assert_period_open(coalesce(p_entry_date, CURRENT_DATE));
  END IF;

  v_num := public.next_journal_number(coalesce(p_entry_date, CURRENT_DATE));

  INSERT INTO public.journal_entries
    (entry_number, entry_date, memo, source_type, source_id, is_system, created_by)
  VALUES (v_num, coalesce(p_entry_date, CURRENT_DATE), btrim(p_memo),
          p_source_type, p_source_id, p_is_system, v_user)
  RETURNING id INTO v_id;

  FOR src IN SELECT * FROM jsonb_array_elements(p_lines)
  LOOP
    v_d := v_d + coalesce((src->>'debit')::numeric, 0);
    v_c := v_c + coalesce((src->>'credit')::numeric, 0);
  END LOOP;

  IF v_d <> v_c THEN
    RAISE EXCEPTION
      'Entry does not balance: debits % vs credits % (difference %). An entry that cannot balance is not an entry.',
      round(v_d, 2)::text, round(v_c, 2)::text, round(v_d - v_c, 2)::text;
  END IF;
  IF v_d <= 0 THEN
    RAISE EXCEPTION 'Entry total must be greater than zero';
  END IF;

  -- The two failure modes are reported separately: "code does not exist" sends
  -- the operator hunting for a typo when the code was real and simply not
  -- postable, and that misdirection costs more than the extra check.
  SELECT count(*) FILTER (WHERE a.id IS NULL),
         count(*) FILTER (WHERE a.id IS NOT NULL AND NOT a.is_postable)
    INTO v_missing, v_blocked
    FROM jsonb_array_elements(p_lines) AS ln
    LEFT JOIN public.accounts a ON a.code = ln->>'account_code';

  IF v_missing > 0 THEN
    RAISE EXCEPTION 'One or more account codes do not exist. Check the code before posting.';
  END IF;
  IF v_blocked > 0 THEN
    RAISE EXCEPTION
      'One or more accounts is not postable directly (a contra or clearing account). Post through the account that moves it.';
  END IF;

  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, memo, partner_type, partner_id)
  SELECT v_id, a.id,
         coalesce((ln->>'debit')::numeric, 0),
         coalesce((ln->>'credit')::numeric, 0),
         nullif(btrim(coalesce(ln->>'memo','')), ''),
         nullif(btrim(coalesce(ln->>'partner_type','')), ''),
         (ln->>'partner_id')::uuid
    FROM jsonb_array_elements(p_lines) AS ln
    JOIN public.accounts a ON a.code = ln->>'account_code'
   WHERE (ln->>'debit')::numeric IS DISTINCT FROM 0
      OR (ln->>'credit')::numeric IS DISTINCT FROM 0;

  IF (SELECT count(*) FROM public.journal_lines WHERE entry_id = v_id)
     <> jsonb_array_length(p_lines) THEN
    RAISE EXCEPTION 'One or more lines could not be written';
  END IF;

  UPDATE public.journal_entries
     SET total_debit = v_d, total_credit = v_c, status = 'POSTED',
         posted_by = v_user, posted_at = now()
   WHERE id = v_id;

  -- T-03: كل قيد له أثر في سجل التدقيق.
  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (v_user, 'journal_entry.posted', 'journal_entry', v_id,
          jsonb_build_object('entry_number', v_num,
                             'entry_date', coalesce(p_entry_date, CURRENT_DATE),
                             'source_type', p_source_type,
                             'source_id', p_source_id,
                             'total', v_d,
                             'is_reversal', coalesce(p_is_reversal, false)));

  RETURN v_id;
END $$;

-- source: 009_accounting_ledger.sql
CREATE OR REPLACE FUNCTION public.assert_period_open(p_date date) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
DECLARE
  v_status text;
BEGIN
  IF p_date IS NULL THEN
    RETURN;
  END IF;

  SELECT status INTO v_status
    FROM public.fiscal_periods
   WHERE p_date BETWEEN start_date AND end_date
   LIMIT 1;

  -- تاريخ خارج أي فترة مُعرَّفة: يُسمح به (فترة غير مفتوحة بعد). القفل يُطبَّق
  -- على الفترات المُعرَّفة والمقفلة فقط، لا على تاريخ لا تنظيم له.
  IF v_status IS NULL THEN
    RETURN;
  END IF;

  IF v_status = 'CLOSED' THEN
    RAISE EXCEPTION
      'الفترة المالية المحتوية على % مقفلة. لا يمكن الترحيل بتاريخ مقفول.',
      to_char(p_date, 'YYYY-MM-DD');
  END IF;
END $$;

-- source: 002_identity_settings_platform_audit.sql
CREATE OR REPLACE FUNCTION public.business_now() RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT now();
$$;

-- source: 002_identity_settings_platform_audit.sql
CREATE OR REPLACE FUNCTION public.business_today() RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT (now() AT TIME ZONE public.business_timezone())::date;
$$;

-- source: 002_identity_settings_platform_audit.sql
CREATE OR REPLACE FUNCTION public.business_timestamp(p_date date, p_time time without time zone DEFAULT NULL::time without time zone) RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  SELECT ((coalesce(p_date, public.business_today()) + coalesce(p_time, time '00:00'))::timestamp
          AT TIME ZONE public.business_timezone());
$$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.next_stock_opening_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE n bigint;
BEGIN
  n := nextval('public.stock_opening_seq');
  RETURN 'OP-' || to_char(now(), 'YYYYMM') || '-' || lpad(n::text, 4, '0');
END $$;

-- source: 006_stock_movements_and_costing.sql
CREATE OR REPLACE FUNCTION public.next_stock_adjustment_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE n bigint;
BEGIN
  n := nextval('public.stock_adjustment_seq');
  RETURN 'ADJ-' || to_char(now(), 'YYYYMM') || '-' || lpad(n::text, 4, '0');
END $$;



-- ── المنح: الباك اند يعمل تحت authenticated داخل معاملات الموظف ──
DO $$
DECLARE
  v_names text[] := ARRAY[
    'recalculate_customer_balance','post_stock_delta','apply_cost_movement',
    'customer_credit_limit_allows','resolve_writable_payment_method',
    'payment_method_ledger_account','resolve_document_settlement_account',
    'derive_payment_status','next_invoice_number',
    'product_quantity_in_base','product_uom_price','product_uom_factor',
    'item_effective_policy','item_has_stock_history',
    'resolve_unit_cost','approve_item_policy_change',
    'customer_balance_lock','next_journal_number','post_sales_invoice',
    'post_sales_invoice_cogs','balance_and_post_return','create_journal_entry',
    'assert_period_open','business_now','business_today','business_timestamp',
    'next_stock_opening_number','next_stock_adjustment_number','item_stock_effect'
  ];
  v_fn record;
  v_n int := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prokind = 'f'
       AND p.proname = ANY (v_names)
  LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || v_fn.sig || ' TO authenticated, service_role';
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'Phase 13.2c-fix: % helper functions restored and granted.', v_n;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
