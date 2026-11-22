-- ============================================================================
-- الترحيل 009_accounting_ledger.sql — مجال: accounting_ledger
-- جزء من خط الأساس الجديد: تعريف نهائي واحد لكل كائن، مبني من مخطط مرجعي
-- مستخرج من الترحيلات التاريخية الكاملة (راجع supabase/migrations/README.md).
-- ============================================================================

--
-- Name: assert_period_open(date); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.assert_period_open(p_date date) RETURNS void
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

--
-- Name: production_inventory_account_code(public.item_class); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.production_inventory_account_code(p_class public.item_class) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE p_class
    WHEN 'RAW_MATERIAL' THEN '1311'
    WHEN 'BY_PRODUCT' THEN '1314'
    WHEN 'PACKAGING' THEN '1315'
    ELSE '1313'
  END;
$$;

--
-- Name: required_payment_ledger_accounts(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.required_payment_ledger_accounts() RETURNS TABLE(code text, expected_name text, ledger_kind text)
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  -- كل الأعمدة بـ `text` صريحًا حتى يطابق نوع الإرجاع المعلن.
  -- `VALUES` بلا تحويل صريح يستنتج أعمدة `unknown` فيُرفض في تدقيق التوقيع.
  SELECT * FROM (
    VALUES
      ('1101'::text, 'النقدية بالصندوق'::text,              'CASH'::text),
      ('1111'::text, 'حسابات البنوك'::text,                  'BANK'::text),
      ('1131'::text, 'المحافظ الإلكترونية'::text,            'WALLET'::text),
      ('1221'::text, 'أوراق قبض — شيكات برسم التحصيل'::text, 'CHEQUE'::text)
  ) AS t(code, expected_name, ledger_kind);
$$;

--
-- Name: set_period_status(uuid, text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.set_period_status(p_period_id uuid, p_status text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
  v_period record;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF NOT (public.has_role(v_user, 'owner')
          OR public.has_role(v_user, 'manager')
          OR public.has_role(v_user, 'accountant')) THEN
    RAISE EXCEPTION 'Only an owner, manager or accountant may change fiscal period status';
  END IF;

  IF p_status NOT IN ('OPEN', 'CLOSED') THEN
    RAISE EXCEPTION 'Status must be OPEN or CLOSED';
  END IF;

  SELECT * INTO v_period FROM public.fiscal_periods WHERE id = p_period_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fiscal period not found';
  END IF;

  UPDATE public.fiscal_periods
     SET status = p_status,
         closed_at = CASE WHEN p_status = 'CLOSED' THEN now() ELSE NULL END,
         closed_by = CASE WHEN p_status = 'CLOSED' THEN v_user ELSE NULL END
   WHERE id = p_period_id;

  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (v_user, 'fiscal_period.status_changed', 'fiscal_period', p_period_id,
          jsonb_build_object('code', v_period.code, 'old_status', v_period.status, 'new_status', p_status));

  RETURN true;
END $$;

--
-- Name: tg_journal_entries_no_delete(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.tg_journal_entries_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  RAISE EXCEPTION
    'Deleting a journal entry is forbidden. Reverse it via reverse_journal_entry instead (entry %).',
    OLD.entry_number
    USING ERRCODE = 'restrict_violation';
END;
$$;

--
-- Name: accounts; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(20) NOT NULL,
    name_ar text NOT NULL,
    account_type public.account_type NOT NULL,
    parent_id uuid,
    is_system boolean DEFAULT false NOT NULL,
    is_postable boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    requires_reconciliation boolean DEFAULT false NOT NULL,
    costing_scope text DEFAULT 'GENERAL'::text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT accounts_costing_scope_check CHECK ((costing_scope = ANY (ARRAY['GENERAL'::text, 'MANUFACTURING'::text, 'MILLING_SERVICE'::text])))
);

CREATE FUNCTION public.assign_account_costing_scope_from_parent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.code = '5250' THEN
    NEW.costing_scope := 'MANUFACTURING';
  ELSIF NEW.code = '5350' THEN
    NEW.costing_scope := 'MILLING_SERVICE';
  ELSIF NEW.parent_id IS NOT NULL THEN
    SELECT p.costing_scope INTO NEW.costing_scope
      FROM public.accounts p WHERE p.id = NEW.parent_id;
    NEW.costing_scope := coalesce(NEW.costing_scope, 'GENERAL');
  ELSE
    NEW.costing_scope := 'GENERAL';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_accounts_costing_scope
BEFORE INSERT OR UPDATE OF code, parent_id ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.assign_account_costing_scope_from_parent();

--
-- Name: amortization_lines; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.amortization_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contract_id uuid NOT NULL,
    period_date date NOT NULL,
    amount numeric(18,2) NOT NULL,
    remaining_after numeric(18,2) NOT NULL,
    journal_entry_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT amortization_lines_amount_check CHECK ((amount > (0)::numeric))
);

--
-- Name: asset_depreciation_lines; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.asset_depreciation_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_id uuid NOT NULL,
    depreciation_date date NOT NULL,
    depreciation_amount numeric(18,2) NOT NULL,
    book_value_before numeric(18,2) NOT NULL,
    book_value_after numeric(18,2) NOT NULL,
    journal_entry_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT asset_depreciation_lines_depreciation_amount_check CHECK ((depreciation_amount > (0)::numeric))
);

--
-- Name: fiscal_periods; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.fiscal_periods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    fiscal_year integer NOT NULL,
    period_no integer NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status text DEFAULT 'OPEN'::text NOT NULL,
    closed_at timestamp with time zone,
    closed_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fiscal_period_dates_ordered CHECK ((end_date >= start_date)),
    CONSTRAINT fiscal_periods_period_no_check CHECK (((period_no >= 1) AND (period_no <= 12))),
    CONSTRAINT fiscal_periods_status_check CHECK ((status = ANY (ARRAY['OPEN'::text, 'CLOSED'::text]))),
    CONSTRAINT fiscal_periods_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES auth.users(id)
);

--
-- Name: fixed_assets; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.fixed_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_code text NOT NULL,
    name_ar text NOT NULL,
    name_en text,
    category text NOT NULL,
    purchase_date date NOT NULL,
    purchase_cost numeric(18,2) NOT NULL,
    salvage_value numeric(18,2) DEFAULT 0 NOT NULL,
    useful_life_months integer NOT NULL,
    depreciation_method text DEFAULT 'STRAIGHT_LINE'::text NOT NULL,
    asset_account_code text DEFAULT '1411'::text NOT NULL,
    accumulated_depreciation_account_code text DEFAULT '1491'::text NOT NULL,
    depreciation_expense_account_code text DEFAULT '5611'::text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    accumulated_depreciation numeric(18,2) DEFAULT 0 NOT NULL,
    current_book_value numeric(18,2) NOT NULL,
    last_depreciation_date date,
    disposal_date date,
    disposal_amount numeric(18,2),
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fixed_assets_accumulated_depreciation_check CHECK ((accumulated_depreciation >= (0)::numeric)),
    CONSTRAINT fixed_assets_category_check CHECK ((category = ANY (ARRAY['MACHINERY'::text, 'VEHICLES'::text, 'EQUIPMENT'::text, 'BUILDINGS'::text, 'OTHER'::text]))),
    CONSTRAINT fixed_assets_check CHECK (((salvage_value >= (0)::numeric) AND (salvage_value < purchase_cost))),
    CONSTRAINT fixed_assets_depreciation_method_check CHECK ((depreciation_method = ANY (ARRAY['STRAIGHT_LINE'::text, 'DECLINING_BALANCE'::text]))),
    CONSTRAINT fixed_assets_purchase_cost_check CHECK ((purchase_cost > (0)::numeric)),
    CONSTRAINT fixed_assets_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'ACTIVE'::text, 'FULLY_DEPRECIATED'::text, 'DISPOSED'::text]))),
    CONSTRAINT fixed_assets_useful_life_months_check CHECK ((useful_life_months > 0)),
    CONSTRAINT fixed_assets_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);

--
-- Name: journal_entries; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.journal_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_number text NOT NULL,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    memo text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    source_type text,
    source_id uuid,
    is_system boolean DEFAULT false NOT NULL,
    reverses_id uuid,
    total_debit numeric(18,2) DEFAULT 0 NOT NULL,
    total_credit numeric(18,2) DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    posted_by uuid,
    posted_at timestamp with time zone,
    CONSTRAINT journal_entries_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text, 'REVERSED'::text]))),
    CONSTRAINT journal_no_self_reversal CHECK ((reverses_id IS DISTINCT FROM id)),
    CONSTRAINT journal_posted_has_totals CHECK (((status <> 'POSTED'::text) OR ((total_debit > (0)::numeric) AND (total_debit = total_credit)))),
    CONSTRAINT journal_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id),
    CONSTRAINT journal_entries_posted_by_fkey FOREIGN KEY (posted_by) REFERENCES auth.users(id)
);

--
-- Name: journal_entry_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.journal_entry_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: journal_lines; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.journal_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    account_id uuid NOT NULL,
    debit numeric(18,2) DEFAULT 0 NOT NULL,
    credit numeric(18,2) DEFAULT 0 NOT NULL,
    memo text,
    partner_type text,
    partner_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT journal_lines_credit_check CHECK ((credit >= (0)::numeric)),
    CONSTRAINT journal_lines_debit_check CHECK ((debit >= (0)::numeric)),
    CONSTRAINT journal_lines_one_side CHECK ((((debit > (0)::numeric) AND (credit = (0)::numeric)) OR ((credit > (0)::numeric) AND (debit = (0)::numeric))))
);

--
-- Name: prepaid_and_deferred_contracts; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.prepaid_and_deferred_contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contract_number text NOT NULL,
    contract_type text NOT NULL,
    title text NOT NULL,
    total_amount numeric(18,2) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    total_periods integer NOT NULL,
    balance_account_code text NOT NULL,
    target_account_code text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    amortized_amount numeric(18,2) DEFAULT 0 NOT NULL,
    remaining_amount numeric(18,2) NOT NULL,
    last_amortization_date date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_contract_dates CHECK ((end_date >= start_date)),
    CONSTRAINT prepaid_and_deferred_contracts_amortized_amount_check CHECK ((amortized_amount >= (0)::numeric)),
    CONSTRAINT prepaid_and_deferred_contracts_contract_type_check CHECK ((contract_type = ANY (ARRAY['PREPAID_EXPENSE'::text, 'DEFERRED_EXPENSE'::text, 'DEFERRED_REVENUE'::text]))),
    CONSTRAINT prepaid_and_deferred_contracts_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'ACTIVE'::text, 'COMPLETED'::text, 'CANCELLED'::text]))),
    CONSTRAINT prepaid_and_deferred_contracts_total_amount_check CHECK ((total_amount > (0)::numeric)),
    CONSTRAINT prepaid_and_deferred_contracts_total_periods_check CHECK ((total_periods > 0)),
    CONSTRAINT prepaid_and_deferred_contracts_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);

--
-- Name: tax_settlement_periods; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.tax_settlement_periods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    period_number text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    total_taxable_sales numeric(18,2) DEFAULT 0 NOT NULL,
    output_tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    total_taxable_purchases numeric(18,2) DEFAULT 0 NOT NULL,
    input_tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    net_tax_payable numeric(18,2) DEFAULT 0 NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    journal_entry_id uuid,
    settled_at timestamp with time zone,
    settled_by uuid,
    paid_at timestamp with time zone,
    payment_journal_entry_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_tax_period_dates CHECK ((end_date >= start_date)),
    CONSTRAINT tax_settlement_periods_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'SETTLED'::text, 'PAID'::text]))),
    CONSTRAINT tax_settlement_periods_settled_by_fkey FOREIGN KEY (settled_by) REFERENCES auth.users(id)
);


--
-- Name: FUNCTION assert_period_open(p_date date); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.assert_period_open(p_date date) IS 'T-19: يرفض الترحيل داخل فترة مقفلة. التواريخ خارج الفترات المُعرَّفة تُسمح.';

--
-- Name: FUNCTION assert_period_open(p_date date); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.assert_period_open(p_date date) FROM PUBLIC;

GRANT ALL ON FUNCTION public.assert_period_open(p_date date) TO service_role;


--
-- Name: FUNCTION production_inventory_account_code(p_class public.item_class); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.production_inventory_account_code(p_class public.item_class) FROM PUBLIC;

GRANT ALL ON FUNCTION public.production_inventory_account_code(p_class public.item_class) TO service_role;


--
-- Name: FUNCTION required_payment_ledger_accounts(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.required_payment_ledger_accounts() IS 'الحسابات الأربعة التي يعتمد عليها payment_method_ledger_account(). يعرّضها فحص الإصدار وشاشة الإعدادات.';

--
-- Name: FUNCTION required_payment_ledger_accounts(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.required_payment_ledger_accounts() FROM PUBLIC;

GRANT ALL ON FUNCTION public.required_payment_ledger_accounts() TO authenticated;

GRANT ALL ON FUNCTION public.required_payment_ledger_accounts() TO service_role;


--
-- Name: FUNCTION set_period_status(p_period_id uuid, p_status text); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.set_period_status(p_period_id uuid, p_status text) IS 'T-19: تغيير حالة الفترة المالية بين OPEN و CLOSED مع فحص الصلاحيات وتسجيل التدقيق.';

--
-- Name: FUNCTION set_period_status(p_period_id uuid, p_status text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.set_period_status(p_period_id uuid, p_status text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.set_period_status(p_period_id uuid, p_status text) TO service_role;

GRANT ALL ON FUNCTION public.set_period_status(p_period_id uuid, p_status text) TO authenticated;


--
-- Name: FUNCTION tg_journal_entries_no_delete(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.tg_journal_entries_no_delete() IS 'T-03: يمنع حذف أي قيد — التصحيح يكون بالعكس فقط.';

--
-- Name: FUNCTION tg_journal_entries_no_delete(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.tg_journal_entries_no_delete() FROM PUBLIC;

GRANT ALL ON FUNCTION public.tg_journal_entries_no_delete() TO service_role;


--
-- Name: accounts accounts_code_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_code_key UNIQUE (code);

--
-- Name: accounts accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

--
-- Name: accounts; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: accounts accounts_read_finance; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY accounts_read_finance ON public.accounts FOR SELECT TO authenticated USING (public.can_read_finance(auth.uid()));

--
-- Name: TABLE accounts; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.accounts TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.accounts TO authenticated;


--
-- Name: TABLE amortization_lines; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.amortization_lines IS 'T-22: سجل قيود وأقساط التوزيع الزمني للمصروفات/الإيرادات المقدمة مع منع التكرار.';

--
-- Name: amortization_lines amortization_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.amortization_lines
    ADD CONSTRAINT amortization_lines_pkey PRIMARY KEY (id);

--
-- Name: amortization_lines uq_contract_period_date; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.amortization_lines
    ADD CONSTRAINT uq_contract_period_date UNIQUE (contract_id, period_date);

--
-- Name: ix_amortization_contract; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_amortization_contract ON public.amortization_lines USING btree (contract_id);

--
-- Name: ix_amortization_date; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_amortization_date ON public.amortization_lines USING btree (period_date);

--
-- Name: amortization_lines; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.amortization_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: amortization_lines amortization_lines_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY amortization_lines_read ON public.amortization_lines FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE amortization_lines; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.amortization_lines TO service_role;


--
-- Name: TABLE asset_depreciation_lines; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.asset_depreciation_lines IS 'T-21: سجل قيود وأقساط الإهلاك المحسوبة لكل أصل لمنع التكرار وحفظ الأثر المحاسبي.';

--
-- Name: asset_depreciation_lines asset_depreciation_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.asset_depreciation_lines
    ADD CONSTRAINT asset_depreciation_lines_pkey PRIMARY KEY (id);

--
-- Name: asset_depreciation_lines uq_asset_depreciation_date; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.asset_depreciation_lines
    ADD CONSTRAINT uq_asset_depreciation_date UNIQUE (asset_id, depreciation_date);

--
-- Name: ix_asset_depr_asset; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_asset_depr_asset ON public.asset_depreciation_lines USING btree (asset_id);

--
-- Name: ix_asset_depr_date; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_asset_depr_date ON public.asset_depreciation_lines USING btree (depreciation_date);

--
-- Name: asset_depreciation_lines; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.asset_depreciation_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: asset_depreciation_lines asset_depreciation_lines_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY asset_depreciation_lines_read ON public.asset_depreciation_lines FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE asset_depreciation_lines; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.asset_depreciation_lines TO service_role;

GRANT SELECT ON TABLE public.asset_depreciation_lines TO authenticated;


--
-- Name: TABLE fiscal_periods; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.fiscal_periods IS 'T-19: الفترات المالية. فترة مقفلة تمنع أي قيد جديد بتاريخها، وتُقفل بعد إقفال سنتها لا قبلها.';

--
-- Name: fiscal_periods fiscal_period_no_overlap; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fiscal_periods
    ADD CONSTRAINT fiscal_period_no_overlap EXCLUDE USING gist (daterange(start_date, end_date, '[]'::text) WITH &&);

--
-- Name: fiscal_periods fiscal_period_unique_span; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fiscal_periods
    ADD CONSTRAINT fiscal_period_unique_span UNIQUE (start_date, end_date);

--
-- Name: fiscal_periods fiscal_periods_code_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fiscal_periods
    ADD CONSTRAINT fiscal_periods_code_key UNIQUE (code);

--
-- Name: fiscal_periods fiscal_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fiscal_periods
    ADD CONSTRAINT fiscal_periods_pkey PRIMARY KEY (id);

--
-- Name: ix_fiscal_periods_dates; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_fiscal_periods_dates ON public.fiscal_periods USING btree (start_date, end_date);

--
-- Name: ix_fiscal_periods_year; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_fiscal_periods_year ON public.fiscal_periods USING btree (fiscal_year, period_no);

--
-- Name: fiscal_periods; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.fiscal_periods ENABLE ROW LEVEL SECURITY;

--
-- Name: fiscal_periods fiscal_periods_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY fiscal_periods_read ON public.fiscal_periods FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE fiscal_periods; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.fiscal_periods TO service_role;


--
-- Name: TABLE fixed_assets; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.fixed_assets IS 'T-21: الأصول الثابتة للمنشأة ومتابعة قيمتها الدفترية ومجمع إهلاكها ودورة حياتها.';

--
-- Name: fixed_assets fixed_assets_asset_code_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fixed_assets
    ADD CONSTRAINT fixed_assets_asset_code_key UNIQUE (asset_code);

--
-- Name: fixed_assets fixed_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.fixed_assets
    ADD CONSTRAINT fixed_assets_pkey PRIMARY KEY (id);

--
-- Name: ix_fixed_assets_code; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_fixed_assets_code ON public.fixed_assets USING btree (asset_code);

--
-- Name: ix_fixed_assets_status; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_fixed_assets_status ON public.fixed_assets USING btree (status);

--
-- Name: fixed_assets; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.fixed_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: fixed_assets fixed_assets_insert; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY fixed_assets_insert ON public.fixed_assets FOR INSERT TO authenticated WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: fixed_assets fixed_assets_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY fixed_assets_read ON public.fixed_assets FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: fixed_assets fixed_assets_update; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY fixed_assets_update ON public.fixed_assets FOR UPDATE TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE fixed_assets; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.fixed_assets TO service_role;

GRANT SELECT ON TABLE public.fixed_assets TO authenticated;


--
-- Name: invoice_ledger_status; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.invoice_ledger_status WITH (security_invoker='true') AS
 SELECT si.id AS invoice_id,
    si.invoice_number,
    (si.status)::text AS invoice_status,
    si.total,
    si.paid,
    si.tax,
    (si.payment_method)::text AS payment_method,
    je.id AS journal_entry_id,
    je.entry_number,
        CASE
            WHEN (je.id IS NOT NULL) THEN 'POSTED'::text
            WHEN (si.status = ANY (ARRAY['draft'::public.invoice_status, 'cancelled'::public.invoice_status])) THEN 'NEVER_POSTS'::text
            ELSE 'NOT_POSTED'::text
        END AS ledger_state,
        CASE
            WHEN ((je.id IS NOT NULL) AND (je.total_debit <> je.total_credit)) THEN 'UNBALANCED'::text
            ELSE 'OK'::text
        END AS integrity
   FROM (public.sales_invoices si
     LEFT JOIN public.journal_entries je ON (((je.source_type = 'sales_invoice'::text) AND (je.source_id = si.id) AND (je.status <> 'REVERSED'::text))));

--
-- Name: purchase_ledger_status; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.purchase_ledger_status WITH (security_invoker='true') AS
 SELECT pi.id AS invoice_id,
    pi.invoice_number,
    (pi.status)::text AS invoice_status,
    pi.total,
    pi.paid,
    (pi.payment_method)::text AS payment_method,
    je.id AS journal_entry_id,
    je.entry_number,
        CASE
            WHEN (je.id IS NOT NULL) THEN 'POSTED'::text
            WHEN (pi.status = ANY (ARRAY['draft'::public.invoice_status, 'cancelled'::public.invoice_status])) THEN 'NEVER_POSTS'::text
            ELSE 'NOT_POSTED'::text
        END AS ledger_state
   FROM (public.purchase_invoices pi
     LEFT JOIN public.journal_entries je ON (((je.source_type = 'purchase_invoice'::text) AND (je.source_id = pi.id) AND (je.status <> 'REVERSED'::text))));

--
-- Name: journal_entries journal_entries_entry_number_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_entry_number_key UNIQUE (entry_number);

--
-- Name: journal_entries journal_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.journal_entries
    ADD CONSTRAINT journal_entries_pkey PRIMARY KEY (id);

--
-- Name: ix_journal_date; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_journal_date ON public.journal_entries USING btree (entry_date DESC);

--
-- Name: ix_journal_source; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_journal_source ON public.journal_entries USING btree (source_type, source_id);

--
-- Name: uq_journal_source_active; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX uq_journal_source_active ON public.journal_entries USING btree (source_type, source_id) WHERE ((source_id IS NOT NULL) AND (status <> 'REVERSED'::text));

--
-- Name: INDEX uq_journal_source_active; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON INDEX public.uq_journal_source_active IS 'T-02: قيد واحد نشط لكل مستند مصدر — منع الترحيل المزدوج بنيويًا.';

--
-- Name: journal_entries journal_entries_no_delete; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.tg_journal_entries_no_delete();

--
-- Name: journal_entries; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.journal_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_entries journal_read_finance; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY journal_read_finance ON public.journal_entries FOR SELECT TO authenticated USING (public.can_read_finance(auth.uid()));

--
-- Name: TABLE journal_entries; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.journal_entries TO service_role;

GRANT SELECT ON TABLE public.journal_entries TO authenticated;

--
-- Name: next_journal_number(date); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_journal_number(p_date date) RETURNS text
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  SELECT 'JE-' || to_char(p_date, 'YYYYMMDD') || '-' ||
         lpad(nextval('public.journal_entry_seq')::text, 4, '0')
$$;


--
-- Name: SEQUENCE journal_entry_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT USAGE ON SEQUENCE public.journal_entry_seq TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.journal_entry_seq TO authenticated;

--
-- Name: trial_balance; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.trial_balance WITH (security_invoker='true') AS
 WITH posted AS (
         SELECT jl.account_id,
            jl.debit,
            jl.credit
           FROM (public.journal_lines jl
             JOIN public.journal_entries je ON ((je.id = jl.entry_id)))
          WHERE (je.status = ANY (ARRAY['POSTED'::text, 'REVERSED'::text]))
        )
 SELECT a.code,
    a.name_ar,
    a.account_type,
    round(COALESCE(sum(p.debit), (0)::numeric), 2) AS total_debit,
    round(COALESCE(sum(p.credit), (0)::numeric), 2) AS total_credit,
    round(COALESCE(sum((p.debit - p.credit)), (0)::numeric), 2) AS balance,
    round((COALESCE(sum((p.debit - p.credit)), (0)::numeric) * (
        CASE
            WHEN (a.account_type = ANY (ARRAY['ASSET'::public.account_type, 'EXPENSE'::public.account_type])) THEN 1
            ELSE '-1'::integer
        END)::numeric), 2) AS natural_balance
   FROM (public.accounts a
     LEFT JOIN posted p ON ((p.account_id = a.id)))
  WHERE a.is_active
  GROUP BY a.id, a.code, a.name_ar, a.account_type
 HAVING ((COALESCE(sum(p.debit), (0)::numeric) > (0)::numeric) OR (COALESCE(sum(p.credit), (0)::numeric) > (0)::numeric));

--
-- Name: journal_lines journal_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.journal_lines
    ADD CONSTRAINT journal_lines_pkey PRIMARY KEY (id);

--
-- Name: ix_journal_lines_account; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_journal_lines_account ON public.journal_lines USING btree (account_id);

--
-- Name: ix_journal_lines_entry; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_journal_lines_entry ON public.journal_lines USING btree (entry_id);

--
-- Name: journal_lines; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.journal_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: journal_lines journal_lines_read_finance; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY journal_lines_read_finance ON public.journal_lines FOR SELECT TO authenticated USING (public.can_read_finance(auth.uid()));

--
-- Name: TABLE journal_lines; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.journal_lines TO service_role;

GRANT SELECT ON TABLE public.journal_lines TO authenticated;


--
-- Name: TABLE prepaid_and_deferred_contracts; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.prepaid_and_deferred_contracts IS 'T-22: إدارة عقود المصروفات والإيرادات المقدمة والمؤجلة وتوزيعها على الفترات المحاسبية.';

--
-- Name: prepaid_and_deferred_contracts prepaid_and_deferred_contracts_contract_number_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.prepaid_and_deferred_contracts
    ADD CONSTRAINT prepaid_and_deferred_contracts_contract_number_key UNIQUE (contract_number);

--
-- Name: prepaid_and_deferred_contracts prepaid_and_deferred_contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.prepaid_and_deferred_contracts
    ADD CONSTRAINT prepaid_and_deferred_contracts_pkey PRIMARY KEY (id);

--
-- Name: ix_prepaid_status; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_prepaid_status ON public.prepaid_and_deferred_contracts USING btree (status);

--
-- Name: ix_prepaid_type; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_prepaid_type ON public.prepaid_and_deferred_contracts USING btree (contract_type);

--
-- Name: prepaid_and_deferred_contracts; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.prepaid_and_deferred_contracts ENABLE ROW LEVEL SECURITY;

--
-- Name: prepaid_and_deferred_contracts prepaid_contracts_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY prepaid_contracts_read ON public.prepaid_and_deferred_contracts FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: prepaid_and_deferred_contracts prepaid_contracts_write; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY prepaid_contracts_write ON public.prepaid_and_deferred_contracts TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE prepaid_and_deferred_contracts; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.prepaid_and_deferred_contracts TO service_role;


--
-- Name: TABLE tax_settlement_periods; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.tax_settlement_periods IS 'T-23: سجل الإقرارات والتسويات الضريبية الدورية وقيد التسوية 2311 مقابل 1316 وسداد 2321.';

--
-- Name: tax_settlement_periods tax_settlement_periods_period_number_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.tax_settlement_periods
    ADD CONSTRAINT tax_settlement_periods_period_number_key UNIQUE (period_number);

--
-- Name: tax_settlement_periods tax_settlement_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.tax_settlement_periods
    ADD CONSTRAINT tax_settlement_periods_pkey PRIMARY KEY (id);

--
-- Name: ix_tax_settlement_dates; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_tax_settlement_dates ON public.tax_settlement_periods USING btree (start_date, end_date);

--
-- Name: ix_tax_settlement_status; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX ix_tax_settlement_status ON public.tax_settlement_periods USING btree (status);

--
-- Name: tax_settlement_periods; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.tax_settlement_periods ENABLE ROW LEVEL SECURITY;

--
-- Name: tax_settlement_periods tax_settlements_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY tax_settlements_read ON public.tax_settlement_periods FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: tax_settlement_periods tax_settlements_write; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY tax_settlements_write ON public.tax_settlement_periods TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)));

--
-- Name: TABLE tax_settlement_periods; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.tax_settlement_periods TO service_role;


--
-- Name: TABLE invoice_ledger_status; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.invoice_ledger_status TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.invoice_ledger_status TO service_role;


--
-- Name: TABLE purchase_ledger_status; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.purchase_ledger_status TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.purchase_ledger_status TO service_role;


--
-- Name: FUNCTION next_journal_number(p_date date); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.next_journal_number(p_date date) IS 'T-04: رقم القيد من تسلسل ذري journal_entry_seq — بلا اصطدام تحت التزامن.';

--
-- Name: FUNCTION next_journal_number(p_date date); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_journal_number(p_date date) FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_journal_number(p_date date) TO service_role;


--
-- Name: TABLE trial_balance; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.trial_balance TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.trial_balance TO service_role;
