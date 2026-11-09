-- ============================================================================
-- الترحيل 011_treasury_and_payment_methods.sql — مجال: treasury_and_payment_methods
-- جزء من خط الأساس الجديد: تعريف نهائي واحد لكل كائن، مبني من مخطط مرجعي
-- مستخرج من الترحيلات التاريخية الكاملة (راجع supabase/migrations/README.md).
-- ============================================================================

--
-- Name: assert_split_payment_document_balance(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.assert_split_payment_document_balance() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_document_id uuid := (to_jsonb(NEW) ->> 'id')::uuid;
  v_method text := to_jsonb(NEW) ->> 'payment_method';
  v_paid numeric := round(coalesce((to_jsonb(NEW) ->> 'paid')::numeric, 0), 2);
  v_count integer;
  v_split_total numeric;
  v_single_method text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(OLD) ->> 'payment_method') IS NOT DISTINCT FROM v_method THEN
    RETURN NEW;
  END IF;

  IF TG_ARGV[0] = 'sales' THEN
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.customer_payment_splits
     WHERE invoice_id = v_document_id;
  ELSIF TG_ARGV[0] = 'purchases' THEN
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.payment_splits
     WHERE document_type = 'purchase_invoice'
       AND document_id = v_document_id;
  ELSE
    RAISE EXCEPTION 'Unknown split payment document type: %', TG_ARGV[0]
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_method = 'split' AND v_count < 2 THEN
    RAISE EXCEPTION 'A split payment document requires at least two tender rows'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_method = 'split' AND v_split_total <> v_paid THEN
    RAISE EXCEPTION 'Split tender total (%) must equal document paid amount (%)',
      v_split_total, v_paid
      USING ERRCODE = 'check_violation';
  END IF;
  -- Older clients may mirror a single scalar payment as one tender row. It is
  -- safe only when method and total both exactly match the document fields.
  IF v_method IS DISTINCT FROM 'split' AND v_count = 1
     AND v_split_total = v_paid AND v_single_method = v_method THEN
    RETURN NEW;
  END IF;
  IF v_method IS DISTINCT FROM 'split' AND v_count > 0 THEN
    RAISE EXCEPTION 'Tender rows require the document payment method to be split'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

--
-- Name: can_author_payment_methods(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.can_author_payment_methods() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.is_platform_superadmin(auth.uid())
      OR public.has_role(auth.uid(), 'owner')
      OR public.has_role(auth.uid(), 'manager');
$$;

--
-- Name: derive_payment_status(numeric, numeric); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.derive_payment_status(p_paid numeric, p_total numeric) RETURNS public.payment_status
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

--
-- Name: guard_four_payment_method_catalogue(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_four_payment_method_catalogue() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.is_active AND NEW.id NOT IN (
    'cash', 'credit', 'bank_transfer', 'mobile_money', 'split'
  ) THEN
    RAISE EXCEPTION 'Only four payment methods and the split document state may remain active: %', NEW.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: guard_four_payment_method_write(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_four_payment_method_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_method text := nullif(lower(btrim(to_jsonb(NEW) ->> TG_ARGV[0])), '');
  v_method_id text;
  v_context text := TG_ARGV[2];
  v_old_method text;
  v_old_id text;
  v_allow_split boolean := coalesce(TG_ARGV[3], 'false')::boolean;
  v_allow_credit boolean := coalesce(TG_ARGV[4], 'false')::boolean;
  v_resolved text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old_method := nullif(lower(btrim(to_jsonb(OLD) ->> TG_ARGV[0])), '');
    IF TG_ARGV[1] <> '' THEN
      v_old_id := nullif(to_jsonb(OLD) ->> TG_ARGV[1], '');
    END IF;
  END IF;
  IF TG_ARGV[1] <> '' THEN
    v_method_id := nullif(to_jsonb(NEW) ->> TG_ARGV[1], '');
  END IF;

  IF TG_OP = 'UPDATE'
     AND v_method IS NOT DISTINCT FROM v_old_method
     AND v_method_id IS NOT DISTINCT FROM v_old_id THEN
    RETURN NEW;
  END IF;

  IF v_method IS NULL AND v_method_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF v_method IS NULL THEN
    RAISE EXCEPTION 'A catalogue ID cannot be supplied without a stored payment method'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_method = 'split' AND v_allow_split THEN
    IF v_method_id IS NOT NULL AND v_method_id <> 'split' THEN
      RAISE EXCEPTION 'The split document state cannot use a tender catalogue ID'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF v_method = 'credit' AND NOT v_allow_credit THEN
    RAISE EXCEPTION 'Credit is not a tender for this transaction type'
      USING ERRCODE = 'check_violation';
  END IF;
  IF v_context = 'document' THEN
    v_context := CASE to_jsonb(NEW) ->> 'document_type'
      WHEN 'purchase_invoice' THEN 'purchases'
      WHEN 'milling_service_document' THEN 'sales'
      ELSE NULL
    END;
  END IF;
  v_resolved := public.resolve_writable_payment_method(
    coalesce(v_method_id, v_method), v_context, true
  );
  IF v_resolved IS DISTINCT FROM v_method THEN
    RAISE EXCEPTION 'Payment method identity does not match stored value (%)', v_method
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: guard_split_tender_approved(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_split_tender_approved() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_method    text := lower(btrim(coalesce(to_jsonb(NEW) ->> TG_ARGV[0], '')));
  v_old       text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := lower(btrim(coalesce(to_jsonb(OLD) ->> TG_ARGV[0], '')));
    IF v_method IS NOT DISTINCT FROM v_old THEN
      RETURN NEW;
    END IF;
  END IF;

  -- ثلاث قنوات، لا «كل ما ليس البطاقة»: القائمة المسموحة تُغلق الباب على أي
  -- قيمة تاريخية أخرى (cheque) تُدخل من مسار RPC قديم.
  IF v_method NOT IN ('cash', 'bank_transfer', 'mobile_money') THEN
    RAISE EXCEPTION
      'قناة الدفع المجزأ "%" غير معتمدة. القنوات: نقداً، تحويل بنكي، محفظة إلكترونية.',
      coalesce(nullif(v_method, ''), '(فارغ)')
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

--
-- Name: payment_method_clean_label(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_clean_label(p_label text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT nullif(btrim(coalesce(p_label, '')), '');
$$;

--
-- Name: payment_method_settings_guard(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_settings_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_allowed text[];
BEGIN
  IF NEW.payment_method_id NOT IN ('cash', 'credit', 'bank_transfer', 'mobile_money') THEN
    RAISE EXCEPTION 'Only the four approved payment methods may have settings: %', NEW.payment_method_id
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT allowed_contexts INTO v_allowed
    FROM public.payment_methods
   WHERE id = NEW.payment_method_id AND is_active = true;

  IF v_allowed IS NULL THEN
    RAISE EXCEPTION 'Payment method is missing or inactive: %', NEW.payment_method_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NEW.enabled_contexts IS NOT NULL AND NOT (NEW.enabled_contexts <@ v_allowed) THEN
    RAISE EXCEPTION 'Payment method contexts exceed the catalogue policy: %', NEW.payment_method_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

--
-- Name: payment_methods_authoring_guard(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_methods_authoring_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  -- مشغّل الترحيلات ومفتاح خدمة المنصة لا يقيّدهما هذا الحكم: فهما المطورون،
  -- وهذا الـtrigger موجود أصلًا ليتسنّى لهما تغيير البذرة.
  IF v_user IS NULL OR public.is_platform_superadmin(v_user) THEN
    RETURN NEW;
  END IF;

  IF NOT (public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')) THEN
    RAISE EXCEPTION 'لا تملك صلاحية تعديل طرق الدفع'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- 3.1 صف المطور ليس ملك المنشأة لتثريه. يمكنها إعادة تسميته وتغيير أيقونته؛
  --     وكل عمود يقرّر كيف تتحرّك الأموال مجمّد.
  IF OLD.is_system THEN
    IF NEW.ledger_kind   IS DISTINCT FROM OLD.ledger_kind
       OR NEW.legacy_id  IS DISTINCT FROM OLD.legacy_id
       OR NEW.is_system  IS DISTINCT FROM OLD.is_system
       OR NEW.is_active  IS DISTINCT FROM OLD.is_active
       OR NEW.legacy_ids IS DISTINCT FROM OLD.legacy_ids
       OR NEW.id         IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION
        'لا يمكن تغيير طبيعة طريقة دفع نظامية (%) — يمكن تعديل الاسم والأيقونة والترتيب فقط',
        OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- 3.2 A tenant row is theirs, but its shape is still the platform's.
  IF NEW.is_system IS DISTINCT FROM OLD.is_system THEN
    RAISE EXCEPTION 'لا يمكن ترقية طريقة دفع إلى نظامية من الواجهة'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.ledger_kind NOT IN ('CASH','BANK','WALLET','CARD','OTHER') THEN
    RAISE EXCEPTION 'نوع الحساب "%" غير متاح لطريقة دفع تنشئها المنشأة', NEW.ledger_kind
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

--
-- Name: payment_methods_delete_guard(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_methods_delete_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL OR public.is_platform_superadmin(v_user) THEN
    RETURN OLD;
  END IF;

  IF OLD.is_system THEN
    RAISE EXCEPTION
      'لا يمكن حذف طريقة دفع نظامية (%) — عطّلها بدلاً من ذلك', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  IF NOT (public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')) THEN
    RAISE EXCEPTION 'لا تملك صلاحية حذف طرق الدفع'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN OLD;
END $$;

--
-- Name: post_sales_invoice(uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.post_sales_invoice(p_invoice_id uuid) RETURNS uuid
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

  -- ── حارس الإيراد ──
  IF jsonb_array_length(v_lines) = 0 THEN
    -- الفاتورة صافيها صفر (بنود مجانية أو مخفَّضة للصفر بالكامل):
    -- لا معنى محاسبيًا لقيد صفحي، فتُرحَّل بلا قيد وتُكتمل التكلفة (صفرية).
    IF round(v_inv.total, 2) = 0 THEN
      PERFORM public.post_sales_invoice_cogs(
        p_invoice_id, v_inv.created_at::date, v_inv.invoice_number);
      RETURN NULL;
    END IF;
    -- حالة شاذة: فاتورة بقيمة لا تُرجَع فيها أصناف أو خدمات محتسبة.
    RAISE EXCEPTION
      'الفاتورة % بلا أسطر إيراد: كل بنودها إما بلا صنف محتسب أو قيمتها صفر. أعد فتح الفاتورة وأضف بنداً بقيمة أكبر من صفر قبل الترحيل.',
      v_inv.invoice_number
      USING ERRCODE = 'check_violation';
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

--
-- Name: FUNCTION post_sales_invoice(uuid); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.post_sales_invoice(uuid) IS
'ترحيل فاتورة مبيعات للأستاذ. الفاتورة صفرية القيمة تُرحَّل بلا قيد (لا معنى محاسبي لقيد صفحي)، وأي غياب للإيراد في فاتورة ذات قيمة يُرفض برسالة عربية تشرح السبب.';

--
-- Name: resolve_document_settlement_account(text, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid DEFAULT NULL::uuid, p_bank_account_id uuid DEFAULT NULL::uuid, p_payment_method_id text DEFAULT NULL::text) RETURNS text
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

--
-- Name: resolve_writable_payment_method(text, text, boolean); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean DEFAULT true) RETURNS text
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

--
-- Name: cashboxes; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.cashboxes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name_ar text NOT NULL,
    name_en text,
    code character varying(30) NOT NULL,
    warehouse_id uuid,
    account_id uuid NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: company_bank_accounts; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.company_bank_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name_ar text NOT NULL,
    name_en text,
    kind text DEFAULT 'BANK'::text NOT NULL,
    bank_name text NOT NULL,
    account_number text,
    iban text,
    currency text DEFAULT 'YER'::text NOT NULL,
    account_id uuid NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_bank_accounts_kind_check CHECK ((kind = ANY (ARRAY['BANK'::text, 'WALLET'::text, 'POS_TERMINAL'::text])))
);

--
-- Name: payment_account_archive; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_account_archive (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    archived_account_id uuid NOT NULL,
    account_code text NOT NULL,
    target_account_id uuid NOT NULL,
    target_account_code text NOT NULL,
    account_snapshot jsonb NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_by uuid DEFAULT auth.uid()
);

--
-- Name: payment_account_journal_archive; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_account_journal_archive (
    journal_line_id uuid NOT NULL,
    entry_id uuid NOT NULL,
    archived_account_id uuid NOT NULL,
    target_account_id uuid NOT NULL,
    debit numeric(18,2) NOT NULL,
    credit numeric(18,2) NOT NULL,
    memo text,
    partner_type text,
    partner_id uuid,
    line_created_at timestamp with time zone NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: payment_account_reference_archive; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_account_reference_archive (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    relation_name text NOT NULL,
    column_name text NOT NULL,
    row_snapshot jsonb NOT NULL,
    archived_account_id uuid NOT NULL,
    target_account_id uuid NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL
);

--
-- Name: payment_method_settings; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_method_settings (
    payment_method_id text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    enabled_contexts text[] DEFAULT ARRAY[]::text[] NOT NULL,
    default_account_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    created_by uuid,
    updated_by_platform boolean DEFAULT false NOT NULL,
    CONSTRAINT payment_method_settings_contexts_valid CHECK ((enabled_contexts <@ ARRAY['pos'::text, 'sales'::text, 'purchases'::text, 'expenses'::text, 'customer_collection'::text, 'sales_returns'::text, 'purchase_returns'::text])),
    CONSTRAINT payment_method_settings_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT payment_method_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: payment_method_settings_archive; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_method_settings_archive (
    payment_method_id text NOT NULL,
    settings_snapshot jsonb NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_by uuid DEFAULT auth.uid()
);

--
-- Name: payment_methods; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_methods (
    id text NOT NULL,
    name_ar text NOT NULL,
    name_en text,
    icon_key text DEFAULT 'generic'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    allowed_contexts text[] DEFAULT ARRAY[]::text[] NOT NULL,
    ledger_kind text DEFAULT 'CASH'::text NOT NULL,
    default_account_code text,
    is_credit_term boolean DEFAULT false NOT NULL,
    requires_reference boolean DEFAULT false NOT NULL,
    legacy_ids text[] DEFAULT ARRAY[]::text[] NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    is_system boolean DEFAULT true NOT NULL,
    legacy_id text NOT NULL,
    default_ledger_kind text,
    shipped_name_ar text,
    CONSTRAINT payment_methods_contexts_valid CHECK ((allowed_contexts <@ ARRAY['pos'::text, 'sales'::text, 'purchases'::text, 'expenses'::text, 'customer_collection'::text, 'sales_returns'::text, 'purchase_returns'::text])),
    CONSTRAINT payment_methods_id_normalised CHECK (((id = lower(btrim(id))) AND (id <> ''::text))),
    CONSTRAINT payment_methods_ledger_kind_valid CHECK ((ledger_kind = ANY (ARRAY['CASH'::text, 'BANK'::text, 'WALLET'::text, 'CARD'::text, 'CREDIT'::text, 'OTHER'::text]))),
    CONSTRAINT payment_methods_legacy_id_valid CHECK ((legacy_id = ANY (ARRAY['cash'::text, 'card'::text, 'bank_transfer'::text, 'credit'::text, 'mobile_money'::text, 'split'::text, 'cheque'::text]))),
    CONSTRAINT payment_methods_name_ar_present CHECK ((btrim(COALESCE(name_ar, ''::text)) <> ''::text)),
    CONSTRAINT payment_methods_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: payment_methods_catalog_archive; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_methods_catalog_archive (
    id text NOT NULL,
    row_snapshot jsonb NOT NULL,
    rows_deleted bigint DEFAULT 0 NOT NULL,
    rows_retargeted bigint DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_by uuid DEFAULT auth.uid()
);

--
-- Name: payment_splits; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.payment_splits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_type text NOT NULL,
    document_id uuid NOT NULL,
    method public.payment_method NOT NULL,
    amount numeric(18,2) NOT NULL,
    reference text,
    cashbox_id uuid,
    bank_account_id uuid,
    payment_method_id text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_splits_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_splits_document_type_check CHECK ((document_type = ANY (ARRAY['purchase_invoice'::text, 'milling_service_document'::text]))),
    CONSTRAINT payment_splits_not_credit CHECK ((method <> 'credit'::public.payment_method)),
    CONSTRAINT payment_splits_not_split CHECK ((method <> 'split'::public.payment_method)),
    CONSTRAINT payment_splits_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);


--
-- Name: purchase_invoices trg_purchase_invoice_split_balance; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE CONSTRAINT TRIGGER trg_purchase_invoice_split_balance AFTER INSERT OR UPDATE ON public.purchase_invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_split_payment_document_balance('purchases');

--
-- Name: sales_invoices trg_sales_invoice_split_balance; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE CONSTRAINT TRIGGER trg_sales_invoice_split_balance AFTER INSERT OR UPDATE ON public.sales_invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_split_payment_document_balance('sales');

--
-- Name: FUNCTION assert_split_payment_document_balance(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.assert_split_payment_document_balance() FROM PUBLIC;

GRANT ALL ON FUNCTION public.assert_split_payment_document_balance() TO service_role;


--
-- Name: FUNCTION can_author_payment_methods(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.can_author_payment_methods() IS 'هل يملك المستخدم الحالي حق تسمية/أيقنة/إنشاء طرق دفع؟ صاحب المنشأة والمدير وسوبر أدمن المنصة.';

--
-- Name: FUNCTION can_author_payment_methods(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.can_author_payment_methods() FROM PUBLIC;

GRANT ALL ON FUNCTION public.can_author_payment_methods() TO service_role;

GRANT ALL ON FUNCTION public.can_author_payment_methods() TO authenticated;


--
-- Name: FUNCTION derive_payment_status(p_paid numeric, p_total numeric); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.derive_payment_status(p_paid numeric, p_total numeric) IS 'يشتقّ حالة السداد من (المدفوع مقابل الإجمالي). نقطة الحقيقة الواحدة — لا تُكتب الحالة يدويًا.';

--
-- Name: FUNCTION derive_payment_status(p_paid numeric, p_total numeric); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.derive_payment_status(p_paid numeric, p_total numeric) FROM PUBLIC;

GRANT ALL ON FUNCTION public.derive_payment_status(p_paid numeric, p_total numeric) TO service_role;


--
-- Name: FUNCTION guard_four_payment_method_catalogue(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_four_payment_method_catalogue() FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_four_payment_method_catalogue() TO service_role;


--
-- Name: customer_payments trg_four_payment_methods_customer_payment; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_customer_payment BEFORE INSERT OR UPDATE ON public.customer_payments FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', 'payment_method_id', 'customer_collection', 'false', 'false');

--
-- Name: customer_payment_splits trg_four_payment_methods_customer_split; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_customer_split BEFORE INSERT OR UPDATE ON public.customer_payment_splits FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('method', 'payment_method_id', 'customer_collection', 'false', 'false');

--
-- Name: expenses trg_four_payment_methods_expense; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_expense BEFORE INSERT OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', '', 'expenses', 'false', 'false');

--
-- Name: expense_payments trg_four_payment_methods_expense_payment; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_expense_payment BEFORE INSERT OR UPDATE ON public.expense_payments FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', 'payment_method_id', 'expenses', 'false', 'false');

--
-- Name: purchase_invoices trg_four_payment_methods_purchase_invoice; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_purchase_invoice BEFORE INSERT OR UPDATE ON public.purchase_invoices FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', 'payment_method_id', 'purchases', 'true', 'true');

--
-- Name: purchase_returns trg_four_payment_methods_purchase_return; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_purchase_return BEFORE INSERT OR UPDATE ON public.purchase_returns FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('refund_method', 'payment_method_id', 'purchase_returns', 'false', 'true');

--
-- Name: sales_invoices trg_four_payment_methods_sales_invoice; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_sales_invoice BEFORE INSERT OR UPDATE ON public.sales_invoices FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', 'payment_method_id', 'sales', 'true', 'true');

--
-- Name: sales_returns trg_four_payment_methods_sales_return; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_sales_return BEFORE INSERT OR UPDATE ON public.sales_returns FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('refund_method', 'payment_method_id', 'sales_returns', 'false', 'false');

--
-- Name: supplier_payments trg_four_payment_methods_supplier_payment; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_supplier_payment BEFORE INSERT OR UPDATE ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('payment_method', '', 'purchases', 'false', 'false');

--
-- Name: FUNCTION guard_four_payment_method_write(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_four_payment_method_write() FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_four_payment_method_write() TO service_role;


--
-- Name: FUNCTION guard_split_tender_approved(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.guard_split_tender_approved() IS 'لا يقبل في صف تجزئة جديد إلا القنوات الثلاث المعتمدة، ويترك الصفوف التاريخية كما هي.';

--
-- Name: customer_payment_splits trg_split_tender_approved_customer; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_split_tender_approved_customer BEFORE INSERT OR UPDATE OF method ON public.customer_payment_splits FOR EACH ROW EXECUTE FUNCTION public.guard_split_tender_approved('method');

--
-- Name: FUNCTION guard_split_tender_approved(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_split_tender_approved() FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_split_tender_approved() TO service_role;


--
-- Name: FUNCTION payment_method_clean_label(p_label text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_clean_label(p_label text) IS 'تطبيع تسمية طريقة الدفع: قصّ الفراغات وإرجاع NULL للنص الفارغ.';

--
-- Name: FUNCTION payment_method_clean_label(p_label text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_clean_label(p_label text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_clean_label(p_label text) TO service_role;


--
-- Name: FUNCTION payment_method_settings_guard(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_settings_guard() IS 'يمنع توسيع أقسام طريقة الدفع خارج ما يسمح به كتالوج المطورين.';

--
-- Name: FUNCTION payment_method_settings_guard(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_settings_guard() FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_settings_guard() TO service_role;



--
-- Name: FUNCTION post_sales_invoice(p_invoice_id uuid); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.post_sales_invoice(p_invoice_id uuid) IS 'T-01: يرحّل فاتورة المبيعات بإيراد صافٍ من ضريبة البند — الضريبة تُحمَّل مرة واحدة على 2311.';

--
-- Name: FUNCTION post_sales_invoice(p_invoice_id uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.post_sales_invoice(p_invoice_id uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.post_sales_invoice(p_invoice_id uuid) TO service_role;

GRANT ALL ON FUNCTION public.post_sales_invoice(p_invoice_id uuid) TO authenticated;


--
-- Name: FUNCTION resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid, p_bank_account_id uuid, p_payment_method_id text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid, p_bank_account_id uuid, p_payment_method_id text) IS 'يحل كود الحساب المحاسبي بدقة بحسب الصندوق المختار، أو البنك/المحفظة، أو أوراق القبض للشيكات، أو بديل الكتالوج.';

--
-- Name: FUNCTION resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid, p_bank_account_id uuid, p_payment_method_id text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid, p_bank_account_id uuid, p_payment_method_id text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.resolve_document_settlement_account(p_payment_method text, p_cashbox_id uuid, p_bank_account_id uuid, p_payment_method_id text) TO service_role;


--
-- Name: FUNCTION resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean) IS 'الحارس الموحّد لكتابة طريقة الدفع: يتحقق من الصلاحية ثم يعيد القيمة المخزّنة. بديل القوائم المضمّنة في دوال الكتابة.';

--
-- Name: FUNCTION resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean) FROM PUBLIC;

GRANT ALL ON FUNCTION public.resolve_writable_payment_method(p_value text, p_context text, p_strict_context boolean) TO service_role;


--
-- Name: TABLE cashboxes; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.cashboxes IS 'صناديق وخزائن المنشأة ونقاط البيع، مع ربط كل صندوق بحسابه في الدليل المحاسبي.';

--
-- Name: cashboxes cashboxes_code_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.cashboxes
    ADD CONSTRAINT cashboxes_code_key UNIQUE (code);

--
-- Name: cashboxes cashboxes_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.cashboxes
    ADD CONSTRAINT cashboxes_pkey PRIMARY KEY (id);

--
-- Name: ix_cashboxes_account; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_cashboxes_account ON public.cashboxes USING btree (account_id);

--
-- Name: ix_cashboxes_active; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_cashboxes_active ON public.cashboxes USING btree (is_active, is_default);

--
-- Name: ix_cashboxes_warehouse; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_cashboxes_warehouse ON public.cashboxes USING btree (warehouse_id);

--
-- Name: cashboxes; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.cashboxes ENABLE ROW LEVEL SECURITY;

--
-- Name: cashboxes cashboxes_admin; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY cashboxes_admin ON public.cashboxes TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: cashboxes cashboxes_select; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY cashboxes_select ON public.cashboxes FOR SELECT TO authenticated USING (true);

--
-- Name: TABLE cashboxes; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.cashboxes TO service_role;

GRANT SELECT ON TABLE public.cashboxes TO authenticated;


--
-- Name: TABLE company_bank_accounts; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.company_bank_accounts IS 'الحسابات البنكية والمحافظ الإلكترونية للمنشأة للتسوية والتحصيلات البنكية والإلكترونية.';

--
-- Name: company_bank_accounts company_bank_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.company_bank_accounts
    ADD CONSTRAINT company_bank_accounts_pkey PRIMARY KEY (id);

--
-- Name: ix_company_bank_accounts_account; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_company_bank_accounts_account ON public.company_bank_accounts USING btree (account_id);

--
-- Name: ix_company_bank_accounts_kind; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_company_bank_accounts_kind ON public.company_bank_accounts USING btree (kind, is_active, is_default);

--
-- Name: company_bank_accounts; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.company_bank_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: company_bank_accounts company_bank_accounts_admin; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY company_bank_accounts_admin ON public.company_bank_accounts TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: company_bank_accounts company_bank_accounts_select; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY company_bank_accounts_select ON public.company_bank_accounts FOR SELECT TO authenticated USING (true);

--
-- Name: TABLE company_bank_accounts; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.company_bank_accounts TO service_role;

GRANT SELECT ON TABLE public.company_bank_accounts TO authenticated;


--
-- Name: TABLE payment_account_archive; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_account_archive IS 'لقطة غير قابلة للتحرير من حسابات الدفع الموحّدة؛ تحفظ الكود والهوية والحساب الهدف.';

--
-- Name: payment_account_archive payment_account_archive_identity_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_account_archive
    ADD CONSTRAINT payment_account_archive_identity_key UNIQUE (archived_account_id);

--
-- Name: payment_account_archive payment_account_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_account_archive
    ADD CONSTRAINT payment_account_archive_pkey PRIMARY KEY (id);

--
-- Name: payment_account_archive; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_account_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_account_archive payment_account_archive_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_account_archive_finance_read ON public.payment_account_archive FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE payment_account_archive; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_account_archive TO authenticated;

GRANT ALL ON TABLE public.payment_account_archive TO service_role;


--
-- Name: TABLE payment_account_journal_archive; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_account_journal_archive IS 'يحفظ الحساب التاريخي لكل سطر قيد قبل تحويله إلى حساب الدفع الموحد.';

--
-- Name: payment_account_journal_archive payment_account_journal_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_account_journal_archive
    ADD CONSTRAINT payment_account_journal_archive_pkey PRIMARY KEY (journal_line_id);

--
-- Name: payment_account_journal_archive; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_account_journal_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_account_journal_archive payment_account_journal_archive_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_account_journal_archive_finance_read ON public.payment_account_journal_archive FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE payment_account_journal_archive; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_account_journal_archive TO authenticated;

GRANT ALL ON TABLE public.payment_account_journal_archive TO service_role;


--
-- Name: TABLE payment_account_reference_archive; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_account_reference_archive IS 'يحفظ الصفوف التي تشير إلى حساب الدفع القديم قبل تحويل مراجعها إلى الحساب الموحد.';

--
-- Name: payment_account_reference_archive payment_account_reference_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_account_reference_archive
    ADD CONSTRAINT payment_account_reference_archive_pkey PRIMARY KEY (id);

--
-- Name: payment_account_reference_archive; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_account_reference_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_account_reference_archive payment_account_reference_archive_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_account_reference_archive_finance_read ON public.payment_account_reference_archive FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE payment_account_reference_archive; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_account_reference_archive TO authenticated;

GRANT ALL ON TABLE public.payment_account_reference_archive TO service_role;


--
-- Name: TABLE payment_method_settings; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_method_settings IS 'تخصيص العميل: تفعيل كل طريقة، ترتيب عرضها، والأقسام التي تظهر فيها.';

--
-- Name: COLUMN payment_method_settings.enabled_contexts; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_method_settings.enabled_contexts IS 'أقسام ظهور هذه الطريقة لهذه المنشأة. NULL أو صف غائب = ترث أقسام الكتالوج. مصفوفة فارغة = مُعطَّلة في كل الأقسام عن قصد.';

--
-- Name: COLUMN payment_method_settings.updated_by_platform; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_method_settings.updated_by_platform IS 'true = آخر تعديل جاء من مسؤول منصة (سوبر أدمن)، لا من المنشأة نفسها.';

--
-- Name: payment_method_settings payment_method_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_method_settings
    ADD CONSTRAINT payment_method_settings_pkey PRIMARY KEY (payment_method_id);

--
-- Name: ix_payment_method_settings_order; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_payment_method_settings_order ON public.payment_method_settings USING btree (enabled, sort_order);

--
-- Name: payment_method_settings payment_method_settings_context_guard; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER payment_method_settings_context_guard BEFORE INSERT OR UPDATE ON public.payment_method_settings FOR EACH ROW EXECUTE FUNCTION public.payment_method_settings_guard();

--
-- Name: payment_method_settings payment_method_settings_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER payment_method_settings_updated BEFORE UPDATE ON public.payment_method_settings FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: payment_method_settings; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_method_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_method_settings payment_method_settings read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_method_settings read" ON public.payment_method_settings FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: payment_method_settings payment_method_settings write; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_method_settings write" ON public.payment_method_settings TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role)));

--
-- Name: TABLE payment_method_settings; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.payment_method_settings TO service_role;

GRANT SELECT ON TABLE public.payment_method_settings TO authenticated;


--
-- Name: payment_method_settings_archive payment_method_settings_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_method_settings_archive
    ADD CONSTRAINT payment_method_settings_archive_pkey PRIMARY KEY (payment_method_id);

--
-- Name: payment_method_settings_archive; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_method_settings_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_method_settings_archive payment_method_settings_archive_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_method_settings_archive_finance_read ON public.payment_method_settings_archive FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE payment_method_settings_archive; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_method_settings_archive TO authenticated;

GRANT ALL ON TABLE public.payment_method_settings_archive TO service_role;

--
-- Name: payment_method_catalog_id(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_catalog_id(p_stored text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT m.id
  FROM public.payment_methods m
  WHERE lower(btrim(coalesce(p_stored, ''))) = ANY (m.legacy_ids)
  ORDER BY m.sort_order, m.id
  LIMIT 1;
$$;

--
-- Name: payment_method_catalog_view(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_catalog_view() RETURNS TABLE(id text, name_ar text, name_en text, icon_key text, ledger_kind text, default_account_code text, is_credit_term boolean, is_active boolean, sort_order integer, allowed_contexts text[], legacy_id text, is_system boolean, requires_reference boolean, enabled boolean, effective_sort_order integer, effective_contexts text[], is_configured boolean, is_renamed boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT
    m.id,
    m.name_ar,
    m.name_en,
    m.icon_key,
    m.ledger_kind,
    m.default_account_code,
    m.is_credit_term,
    m.is_active,
    m.sort_order,
    m.allowed_contexts,
    m.legacy_id,
    m.is_system,
    m.requires_reference,
    coalesce(s.enabled, true),
    coalesce(s.sort_order, m.sort_order),
    -- null = وراثة، '{}' = مطفأة عمدًا.
    CASE
      WHEN s.enabled_contexts IS NULL THEN m.allowed_contexts
      ELSE s.enabled_contexts
    END,
    (s.payment_method_id IS NOT NULL),
    (m.is_system AND m.shipped_name_ar IS NOT NULL
     AND m.name_ar IS DISTINCT FROM m.shipped_name_ar)
  FROM public.payment_methods m
  LEFT JOIN public.payment_method_settings s ON s.payment_method_id = m.id
  ORDER BY coalesce(s.sort_order, m.sort_order), m.id;
$$;

--
-- Name: payment_method_legacy_id(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_legacy_id(p_id text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH norm AS (
    SELECT lower(btrim(coalesce(p_id, ''))) AS v
  ),
  direct AS (
    SELECT n.v
    FROM norm n
    WHERE n.v <> ''
      AND EXISTS (
        SELECT 1 FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
        JOIN pg_namespace ns ON ns.oid = t.typnamespace
        WHERE ns.nspname = 'public' AND t.typname = 'payment_method'
          AND e.enumlabel = n.v
      )
  ),
  via_catalog AS (
    SELECT coalesce(
             -- 1. القيمة التي يصرّح بها الصف. هنا تحمل الطريقة التي أنشأتها المنشأة
             --    هويتها.
             nullif(m.legacy_id, ''),
             -- 2. القائمة التاريخية، لأي صف يسبق وجود هذا العمود.
             nullif(m.legacy_ids[1], ''),
             -- 3. عائلة الحساب. ومؤسسة مسمّاة يشحنها الكتالوج الموحّد تحمل قائمة
             --    legacy **فارغة** عن قصد — فهي تتشارك قيمة bank_transfer /
             --    mobile_money العامة — فأدناه جواب حقيقي لها لا بديل مؤقت. وهو
             --    ما يمنع «البنك» من الهبوط على الصندوق أبدًا.
             CASE m.ledger_kind
               WHEN 'BANK'   THEN 'bank_transfer'
               WHEN 'WALLET' THEN 'mobile_money'
               WHEN 'CARD'   THEN 'card'
               WHEN 'CREDIT' THEN 'credit'
               WHEN 'CASH'   THEN 'cash'
               ELSE 'cash'
             END
           ) AS v
    FROM public.payment_methods m, norm n
    WHERE m.id = n.v
  )
  SELECT coalesce(
    (SELECT v FROM direct),
    (SELECT v FROM via_catalog),
    -- لا يصل إلى هنا إلا معرّف لا يعرفه الكتالوج فعلًا. فالكاشير لا يمكنه قبول
    -- مال بطريقة لا نعرفها، فهذا عمدًا النقد العام الأمين بدل NULL في عمود فاتورة.
    'cash'
  );
$$;

--
-- Name: TABLE payment_methods; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_methods IS 'كتالوج طرق الدفع الذي يجهّزه المطورون. العميل لا ينشئ صفوفاً هنا؛ يختار ويفعّل فقط.';

--
-- Name: COLUMN payment_methods.icon_key; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.icon_key IS 'مفتاح أيقونة مركزي يُحلّ إلى مكوّن داخل الحزمة (ليس رابطاً). قائمة المفاتيح المتاحة للعميل في src/lib/payments/payment-methods.ts.';

--
-- Name: COLUMN payment_methods.ledger_kind; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.ledger_kind IS 'عائلة الحساب (صندوق/بنك/محفظة/بطاقة/آجل). يستخدمها محرك الترحيل بدل تعداد قيم الـEnum.';

--
-- Name: COLUMN payment_methods.default_account_code; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.default_account_code IS 'ربط محاسبي مستقبلي: payment_method → account. إرشادي في هذه المرحلة.';

--
-- Name: COLUMN payment_methods.legacy_ids; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.legacy_ids IS 'قيم public.payment_method التي تمثّلها هذه الطريقة، لعرض الفواتير التاريخية من الكتالوج.';

--
-- Name: COLUMN payment_methods.created_by; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.created_by IS 'من أنشأ الطريقة. NULL = أنشأها المطورون في ترحيل، لا منشأة.';

--
-- Name: COLUMN payment_methods.is_system; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.is_system IS 'true = صف يملكه المطورون. لا تحذفه منشأة، ولا يغيّر أحدٌ نوع حسابه.';

--
-- Name: COLUMN payment_methods.legacy_id; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.legacy_id IS 'القيمة المخزّنة التي تُسوّى عليها الطريقة. للصفوف النظامية = legacy_ids[1]، وللصفوف التي أنشأتها منشأة يختارها المنشئ من ضمن الـEnum.';

--
-- Name: COLUMN payment_methods.default_ledger_kind; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.default_ledger_kind IS 'نوع الحساب الذي اقترحته المنشأة عند الإنشاء. للعرض والتشخيص فقط؛ المحرّك يقرأ ledger_kind.';

--
-- Name: COLUMN payment_methods.shipped_name_ar; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.payment_methods.shipped_name_ar IS 'الاسم العربي كما شحنه المطورون في البذرة. لا يُعدَّل بعد الزرع، ويُقارَن به name_ar لمعرفة إن كانت المنشأة قد أعادت التسمية.';

--
-- Name: payment_methods payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_methods
    ADD CONSTRAINT payment_methods_pkey PRIMARY KEY (id);

--
-- Name: ix_payment_methods_legacy_ids; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_payment_methods_legacy_ids ON public.payment_methods USING gin (legacy_ids);

--
-- Name: ix_payment_methods_order; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_payment_methods_order ON public.payment_methods USING btree (is_active, sort_order, id);

--
-- Name: ix_payment_methods_system; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_payment_methods_system ON public.payment_methods USING btree (is_system, is_active, sort_order);

--
-- Name: payment_methods payment_methods_authoring_guard; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER payment_methods_authoring_guard BEFORE UPDATE ON public.payment_methods FOR EACH ROW EXECUTE FUNCTION public.payment_methods_authoring_guard();

--
-- Name: payment_methods payment_methods_delete_guard; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER payment_methods_delete_guard BEFORE DELETE ON public.payment_methods FOR EACH ROW EXECUTE FUNCTION public.payment_methods_delete_guard();

--
-- Name: payment_methods payment_methods_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER payment_methods_updated BEFORE UPDATE ON public.payment_methods FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: payment_methods trg_four_payment_method_catalogue; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_method_catalogue BEFORE INSERT OR UPDATE OF id, is_active ON public.payment_methods FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_catalogue();

--
-- Name: payment_methods; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_methods payment_methods platform delete; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_methods platform delete" ON public.payment_methods FOR DELETE TO authenticated USING (public.is_platform_superadmin(auth.uid()));

--
-- Name: payment_methods payment_methods read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_methods read" ON public.payment_methods FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: payment_methods payment_methods tenant insert; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_methods tenant insert" ON public.payment_methods FOR INSERT TO authenticated WITH CHECK (public.is_platform_superadmin(auth.uid()));

--
-- Name: payment_methods payment_methods tenant update; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "payment_methods tenant update" ON public.payment_methods FOR UPDATE TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.is_platform_superadmin(auth.uid()))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.is_platform_superadmin(auth.uid())));

--
-- Name: TABLE payment_methods; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.payment_methods TO service_role;

GRANT SELECT ON TABLE public.payment_methods TO authenticated;


--
-- Name: TABLE payment_methods_catalog_archive; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_methods_catalog_archive IS 'نسخ صفوف طرق الدفع المتقاعدة قبل حذفها، مع عدد المستندات التي كانت تشير إليها.';

--
-- Name: payment_methods_catalog_archive payment_methods_catalog_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_methods_catalog_archive
    ADD CONSTRAINT payment_methods_catalog_archive_pkey PRIMARY KEY (id);

--
-- Name: payment_methods_catalog_archive; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_methods_catalog_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_methods_catalog_archive payment_methods_catalog_archive_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_methods_catalog_archive_finance_read ON public.payment_methods_catalog_archive FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE payment_methods_catalog_archive; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_methods_catalog_archive TO authenticated;

GRANT ALL ON TABLE public.payment_methods_catalog_archive TO service_role;


--
-- Name: TABLE payment_splits; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.payment_splits IS 'تفصيل الدفعة الواحدة على أكثر من طريقة دفع. كل صف = طريقة تحصيل فعلية بمبلغها. الآجل لا يُسجّل هنا لأنه دين لا تحصيل.';

--
-- Name: payment_splits payment_splits_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.payment_splits
    ADD CONSTRAINT payment_splits_pkey PRIMARY KEY (id);

--
-- Name: payment_splits_document_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX payment_splits_document_idx ON public.payment_splits USING btree (document_type, document_id);

--
-- Name: payment_splits trg_four_payment_methods_purchase_milling_split; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_four_payment_methods_purchase_milling_split BEFORE INSERT OR UPDATE ON public.payment_splits FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write('method', 'payment_method_id', 'document', 'false', 'false');

--
-- Name: payment_splits trg_split_tender_approved_document; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_split_tender_approved_document BEFORE INSERT OR UPDATE OF method ON public.payment_splits FOR EACH ROW EXECUTE FUNCTION public.guard_split_tender_approved('method');

--
-- Name: payment_splits; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.payment_splits ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_splits payment_splits_insert; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_splits_insert ON public.payment_splits FOR INSERT TO authenticated WITH CHECK (false);

--
-- Name: payment_splits payment_splits_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY payment_splits_read ON public.payment_splits FOR SELECT TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role) OR public.has_role(auth.uid(), 'cashier'::public.app_role)));

--
-- Name: TABLE payment_splits; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.payment_splits TO authenticated;

GRANT ALL ON TABLE public.payment_splits TO service_role;


--
-- Name: FUNCTION payment_method_catalog_id(p_stored text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_catalog_id(p_stored text) IS 'يعيد معرّف الكتالوج المقابل لقيمة مخزّنة، لعرض الفواتير التاريخية من الكتالوج.';

--
-- Name: payment_method_resolve_id(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_resolve_id(p_value text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH norm AS (
    SELECT lower(btrim(coalesce(p_value, ''))) AS v
  )
  SELECT coalesce(
    -- 1. معرّف كتالوجي مطابق يفوز مباشرةً.
    (SELECT m.id FROM public.payment_methods m, norm n WHERE m.id = n.v),
    -- 2. قيمة ENUM مطابقة تُحلّ إلى الصف المرجعي لتلك القيمة.
    (SELECT public.payment_method_catalog_id(n.v) FROM norm n WHERE n.v <> ''),
    -- 3. غير قابلة للحل: تُعاد كما هي ليبلّغ المستدعي بأمانة بدل أن يستبدل
    --    صامتًا طريقة لم يخترها المشغّل.
    (SELECT nullif(n.v, '') FROM norm n)
  );
$$;

--
-- Name: FUNCTION payment_method_catalog_id(p_stored text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_catalog_id(p_stored text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_catalog_id(p_stored text) TO service_role;


--
-- Name: FUNCTION payment_method_catalog_view(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_catalog_view() IS 'عرض موحّد لطرق الدفع مع تخصيص المنشأة والأسماء المعدّلة، لاستخدامه في التقارير والإعدادات دون خرائط محلية.';

--
-- Name: FUNCTION payment_method_catalog_view(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_catalog_view() FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_catalog_view() TO service_role;

GRANT ALL ON FUNCTION public.payment_method_catalog_view() TO authenticated;


--
-- Name: FUNCTION payment_method_legacy_id(p_id text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_legacy_id(p_id text) IS 'يحوّل معرّف الكتالوج إلى القيمة التي يفهمها عمود payment_method. يقرأ legacy_id أولاً لدعم الطرق التي أنشأتها المنشأة.';

--
-- Name: FUNCTION payment_method_legacy_id(p_id text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_legacy_id(p_id text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_legacy_id(p_id text) TO service_role;


--
-- Name: FUNCTION payment_methods_authoring_guard(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_methods_authoring_guard() IS 'يسمح للمنشأة بتعديل الاسم والأيقونة، ويمنعها من تغيير نوع الحساب أو القيمة المخزّنة لطريقة نظامية.';

--
-- Name: FUNCTION payment_methods_authoring_guard(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_methods_authoring_guard() FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_methods_authoring_guard() TO service_role;


--
-- Name: FUNCTION payment_methods_delete_guard(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_methods_delete_guard() IS 'يمنع حذف طريقة نظامية؛ ويقصر حذف طرق المنشأة على المالك أو المدير.';

--
-- Name: FUNCTION payment_methods_delete_guard(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_methods_delete_guard() FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_methods_delete_guard() TO service_role;

--
-- Name: payment_method_is_allowed(text, text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_is_allowed(p_value text, p_context text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  WITH resolved AS (
    SELECT public.payment_method_resolve_id(p_value) AS id
  )
  SELECT EXISTS (
    SELECT 1
    FROM public.payment_methods m
    LEFT JOIN public.payment_method_settings s ON s.payment_method_id = m.id
    CROSS JOIN resolved r
    WHERE m.id = r.id
      -- يمكن للمطورين إيقاف طريقة في كل مكان بلا حذفها.
      AND m.is_active
      AND coalesce(s.enabled, true)
      AND p_context = ANY (
        CASE
          WHEN coalesce(cardinality(s.enabled_contexts), 0) > 0
            THEN s.enabled_contexts
          ELSE m.allowed_contexts
        END
      )
  );
$$;

--
-- Name: payment_method_ledger_account(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.payment_method_ledger_account(p_stored text) RETURNS text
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


--
-- Name: FUNCTION payment_method_resolve_id(p_value text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_resolve_id(p_value text) IS 'يطبّع أي قيمة واردة من الواجهة إلى معرّف كتالوجي، دون تخمين صامت.';

--
-- Name: FUNCTION payment_method_resolve_id(p_value text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_resolve_id(p_value text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_resolve_id(p_value text) TO service_role;


--
-- Name: FUNCTION payment_method_is_allowed(p_value text, p_context text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_is_allowed(p_value text, p_context text) IS 'هل طريقة الدفع مفعّلة ومسموح بها في هذا القسم لهذه المنشأة؟ الحارس الوحيد في النظام.';

--
-- Name: FUNCTION payment_method_is_allowed(p_value text, p_context text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_is_allowed(p_value text, p_context text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_is_allowed(p_value text, p_context text) TO service_role;

--
-- Name: ledger_account_code_for_payment_method(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.ledger_account_code_for_payment_method(p_payment_method text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
  SELECT public.payment_method_ledger_account($1);
$_$;

--
-- Name: FUNCTION payment_method_ledger_account(p_stored text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.payment_method_ledger_account(p_stored text) IS 'الحساب الذي تُسوّى إليه طريقة الدفع. يعيد NULL للآجل لأن شيئاً لم يُحصَّل.';

--
-- Name: FUNCTION payment_method_ledger_account(p_stored text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.payment_method_ledger_account(p_stored text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.payment_method_ledger_account(p_stored text) TO service_role;


--
-- Name: FUNCTION ledger_account_code_for_payment_method(p_payment_method text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.ledger_account_code_for_payment_method(p_payment_method text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.ledger_account_code_for_payment_method(p_payment_method text) TO service_role;


--