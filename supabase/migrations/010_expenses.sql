-- ============================================================================
-- الترحيل 010_expenses.sql — مجال: expenses
-- جزء من خط الأساس الجديد: تعريف نهائي واحد لكل كائن، مبني من مخطط مرجعي
-- مستخرج من الترحيلات التاريخية الكاملة (راجع supabase/migrations/README.md).
-- ============================================================================

--
-- Name: expense_entries; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reference text NOT NULL,
    entry_type public.expense_entry_type DEFAULT 'DIRECT'::public.expense_entry_type NOT NULL,
    status public.expense_status DEFAULT 'DRAFT'::public.expense_status NOT NULL,
    source_kind public.expense_source_kind DEFAULT 'MANUAL'::public.expense_source_kind NOT NULL,
    payee_type public.expense_payee_type DEFAULT 'NONE'::public.expense_payee_type NOT NULL,
    payee_name text,
    supplier_id uuid,
    employee_id uuid,
    warehouse_id uuid,
    cost_center_id uuid,
    project_id uuid,
    expense_date date DEFAULT CURRENT_DATE NOT NULL,
    due_date date,
    posting_date date,
    description text,
    note text,
    total_amount numeric(18,2) DEFAULT 0 NOT NULL,
    paid_amount numeric(18,2) DEFAULT 0 NOT NULL,
    remaining_amount numeric(18,2) GENERATED ALWAYS AS ((total_amount - paid_amount)) STORED,
    tax_mode public.expense_tax_mode DEFAULT 'NONE'::public.expense_tax_mode NOT NULL,
    currency text DEFAULT 'YER'::text NOT NULL,
    currency_symbol text DEFAULT '﷼'::text NOT NULL,
    line_count integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_by uuid,
    submitted_by uuid,
    submitted_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    rejected_by uuid,
    rejected_at timestamp with time zone,
    rejection_reason text,
    posted_by uuid,
    posted_at timestamp with time zone,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    cancel_reason text,
    reversal_of uuid,
    reversed_by_id uuid,
    legacy_expense_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    supplier_invoice_number text,
    create_idempotency_key text,
    tax_recoverable boolean DEFAULT false NOT NULL,
    approval_required_rank integer DEFAULT 40 NOT NULL,
    allow_draft_post boolean DEFAULT false NOT NULL,
    draft_post_reason text,
    CONSTRAINT expense_entries_approval_rank_check CHECK ((approval_required_rank = ANY (ARRAY[40, 50]))),
    CONSTRAINT expense_entries_dates_ordered CHECK (((posting_date IS NULL) OR (posting_date >= (expense_date - 366)))),
    CONSTRAINT expense_entries_due_after_expense CHECK (((due_date IS NULL) OR (due_date >= expense_date))),
    CONSTRAINT expense_entries_paid_non_negative CHECK ((paid_amount >= (0)::numeric)),
    CONSTRAINT expense_entries_paid_requires_post CHECK (((paid_amount = (0)::numeric) OR (status = ANY (ARRAY['POSTED'::public.expense_status, 'PARTIALLY_PAID'::public.expense_status, 'PAID'::public.expense_status, 'CLOSED'::public.expense_status, 'REVERSED'::public.expense_status])))),
    CONSTRAINT expense_entries_paid_within_total CHECK ((paid_amount <= (total_amount + 0.005))),
    CONSTRAINT expense_entries_payee_consistent CHECK ((((payee_type = 'SUPPLIER'::public.expense_payee_type) AND (supplier_id IS NOT NULL) AND (employee_id IS NULL)) OR ((payee_type = 'EMPLOYEE'::public.expense_payee_type) AND (employee_id IS NOT NULL) AND (supplier_id IS NULL)) OR ((payee_type = ANY (ARRAY['NONE'::public.expense_payee_type, 'OTHER'::public.expense_payee_type])) AND (supplier_id IS NULL) AND (employee_id IS NULL)))),
    CONSTRAINT expense_entries_reference_not_blank CHECK ((btrim(reference) <> ''::text)),
    CONSTRAINT expense_entries_total_non_negative CHECK ((total_amount >= (0)::numeric)),
    CONSTRAINT expense_entries_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_posted_by_fkey FOREIGN KEY (posted_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_rejected_by_fkey FOREIGN KEY (rejected_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT expense_entries_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_categories; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    name_ar text,
    account_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    notes text,
    created_by uuid,
    CONSTRAINT expense_categories_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE FUNCTION public.validate_expense_category_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_type text;
  v_active boolean;
  v_postable boolean;
BEGIN
  SELECT account_type::text, is_active, is_postable
    INTO v_type, v_active, v_postable
    FROM public.accounts WHERE id = NEW.account_id;
  IF NOT FOUND OR v_type <> 'EXPENSE' OR NOT v_active OR NOT v_postable THEN
    RAISE EXCEPTION 'Expense categories must map to an active postable expense account'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER expense_categories_account_valid
BEFORE INSERT OR UPDATE OF account_id ON public.expense_categories
FOR EACH ROW EXECUTE FUNCTION public.validate_expense_category_account();

--
-- Name: expense_actor(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_actor() RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END $$;

--
-- Name: expense_assert_capability(uuid, text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_assert_capability(p_user uuid, p_capability text) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT public.expense_can(p_user, p_capability) THEN
    RAISE EXCEPTION 'Forbidden: % requires a higher role', p_capability
      USING ERRCODE = '42501';
  END IF;
END $$;

--
-- Name: expense_can(uuid, text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_can(p_user uuid, p_capability text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT
    -- Every capability requires an active staff account. `is_staff` fails
    -- closed on a missing profile row, which is the behaviour we want here.
    public.is_staff(p_user)
    AND CASE p_capability
      -- Reading the register is the baseline every operational role needs.
      WHEN 'expense.view'            THEN public.expense_role_rank(p_user)            >= 10
      -- Typing a draft is a cashier/warehouse action: it commits nothing.
      WHEN 'expense.create'          THEN public.expense_role_rank(p_user)            >= 10
      WHEN 'expense.edit'            THEN public.expense_role_rank(p_user)            >= 10
      WHEN 'expense.submit'          THEN public.expense_role_rank(p_user)            >= 10
      -- Approval is a control, not a data-entry step.
      WHEN 'expense.approve'         THEN public.expense_role_rank(p_user)            >= 40
      WHEN 'expense.reject'          THEN public.expense_role_rank(p_user)            >= 40
      WHEN 'expense.post'            THEN public.expense_role_rank(p_user)            >= 30
      -- Money leaving the drawer needs the same bar as posting.
      WHEN 'expense.pay'             THEN public.expense_role_rank(p_user)            >= 20
      WHEN 'expense.reverse'         THEN public.expense_role_rank(p_user)            >= 30
      WHEN 'expense.cancel'          THEN public.expense_role_rank(p_user)            >= 40
      WHEN 'expense.category.manage' THEN public.expense_role_rank(p_user)            >= 40
      WHEN 'expense.dimension.manage' THEN public.expense_role_rank(p_user)           >= 40
      WHEN 'expense.report'          THEN public.expense_role_rank(p_user)            >= 30
      WHEN 'expense.payment.reverse' THEN public.expense_role_rank(p_user)            >= 30
      ELSE false
    END
$$;

--
-- Name: expense_log_action(uuid, text, public.expense_status, public.expense_status, text, uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_log_action(p_entry_id uuid, p_action text, p_from public.expense_status, p_to public.expense_status, p_reason text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_actor    uuid := COALESCE(p_actor, auth.uid());
  v_sequence integer;
BEGIN
  SELECT COALESCE(max(sequence), 0) + 1
    INTO v_sequence
  FROM public.expense_approvals
  WHERE entry_id = p_entry_id;

  INSERT INTO public.expense_approvals (
    entry_id, sequence, action, from_status, to_status, actor_id, reason
  )
  VALUES (p_entry_id, v_sequence, p_action, p_from, p_to, v_actor,
          nullif(btrim(coalesce(p_reason, '')), ''));

  -- The generic audit log keeps the expense trail discoverable from the same
  -- screen an owner already uses for every other module.
  INSERT INTO public.audit_logs (actor_id, action, entity_type, entity_id, payload)
  VALUES (v_actor, 'expense.' || p_action, 'expense_entry', p_entry_id,
          jsonb_build_object('from', p_from, 'to', p_to, 'reason', p_reason));
END $$;

--
-- Name: expense_posting_account_code(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_posting_account_code(p_role text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_code text;
  v_expected_type text;
BEGIN
  v_expected_type := CASE p_role
    WHEN 'INPUT_TAX' THEN 'ASSET'
    WHEN 'SUPPLIER_PAYABLE' THEN 'LIABILITY'
    WHEN 'EMPLOYEE_PAYABLE' THEN 'LIABILITY'
    WHEN 'OTHER_PAYABLE' THEN 'LIABILITY'
    ELSE NULL
  END;
  IF v_expected_type IS NULL THEN
    RAISE EXCEPTION 'Unknown expense ledger role: %', p_role USING ERRCODE = '22023';
  END IF;

  SELECT a.code::text INTO v_code
    FROM public.expense_ledger_account_mappings m
    JOIN public.accounts a ON a.id = m.account_id
   WHERE m.role = p_role
     AND a.account_type::text = v_expected_type
     AND a.is_active
     AND a.is_postable;
  IF v_code IS NULL THEN
    RAISE EXCEPTION 'Configure an active, postable % account in Expense Setup before posting', p_role
      USING ERRCODE = '55000';
  END IF;
  RETURN v_code;
END;
$$;

--
-- Name: expense_reverse_supplier_ledger(uuid, text, text, uuid, text, text, uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_reverse_supplier_ledger(p_supplier_id uuid, p_source_key text, p_reference_type text, p_reference_id uuid, p_reversal_key text, p_note text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_original public.supplier_ledger;
BEGIN
  IF p_supplier_id IS NULL OR p_source_key IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO v_original
    FROM public.supplier_ledger
   WHERE source_key = p_source_key;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_original.credit > 0 THEN
    PERFORM public.expense_write_supplier_ledger(
      p_supplier_id, 'ADJUSTMENT', 'DEBIT', v_original.credit,
      p_reference_type, p_reference_id, p_reversal_key, NULL, now(),
      coalesce(p_note, 'عكس استحقاق مصروف'), p_actor);
  ELSIF v_original.debit > 0 THEN
    PERFORM public.expense_write_supplier_ledger(
      p_supplier_id, 'ADJUSTMENT', 'CREDIT', v_original.debit,
      p_reference_type, p_reference_id, p_reversal_key, NULL, now(),
      coalesce(p_note, 'عكس سداد مصروف'), p_actor);
  END IF;
END
$$;

--
-- Name: expense_round(numeric); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_round(p_value numeric) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  -- numeric لا float: الـ 0.005 يجب أن تُدوَّر كما يتوقّع المحاسب، ومجموع مليون
  -- صف لا يجب أن يراكم انزلاق الفاصلة العائمة.
  SELECT round(coalesce(p_value, 0)::numeric, 2)
$$;

--
-- Name: expense_settlement_status(public.expense_status, numeric, numeric); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_settlement_status(p_current public.expense_status, p_paid numeric, p_total numeric) RETURNS public.expense_status
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE
    WHEN p_current NOT IN ('POSTED', 'PARTIALLY_PAID', 'PAID') THEN p_current
    WHEN coalesce(p_total, 0) <= 0 THEN p_current
    WHEN coalesce(p_paid, 0) <= 0 THEN 'POSTED'::public.expense_status
    -- Deliberately `>=` on the paid side and `>` on the zero side: a rounding
    -- remainder of less than half a unit must settle as fully paid rather than
    -- leaving a document permanently "partially paid".
    WHEN coalesce(p_paid, 0) >= coalesce(p_total, 0) - 0.005 THEN 'PAID'::public.expense_status
    ELSE 'PARTIALLY_PAID'::public.expense_status
  END
$$;

--
-- Name: expense_write_supplier_ledger(uuid, text, text, numeric, text, uuid, text, date, timestamp with time zone, text, uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_write_supplier_ledger(p_supplier_id uuid, p_entry_type text, p_side text, p_amount numeric, p_reference_type text, p_reference_id uuid, p_source_key text, p_due_date date DEFAULT NULL::date, p_occurred_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text, p_actor uuid DEFAULT NULL::uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_amount numeric(18,2) := public.expense_round(p_amount);
  v_balance numeric;
BEGIN
  IF p_supplier_id IS NULL OR p_source_key IS NULL THEN
    RETURN;
  END IF;
  IF v_amount <= 0 THEN
    RETURN;
  END IF;
  IF p_side NOT IN ('CREDIT', 'DEBIT') THEN
    RAISE EXCEPTION 'Supplier ledger side must be CREDIT or DEBIT' USING ERRCODE = '22023';
  END IF;

  -- الحجز على ترتيب الرصيد التراكمي: دفتر المورد يُقرأ تسلسلياً في الكشف.
  PERFORM pg_advisory_xact_lock(hashtextextended('supplier_ledger:' || p_supplier_id::text, 0));

  IF p_side = 'CREDIT' THEN
    UPDATE public.suppliers
       SET balance = public.expense_round(coalesce(balance, 0) + v_amount),
           updated_at = now()
     WHERE id = p_supplier_id
    RETURNING balance INTO v_balance;
    IF v_balance IS NULL THEN
      RAISE EXCEPTION 'Supplier % not found', p_supplier_id USING ERRCODE = 'P0002';
    END IF;
  ELSE
    UPDATE public.suppliers
       SET balance = public.expense_round(coalesce(balance, 0) - v_amount),
           updated_at = now()
     WHERE id = p_supplier_id
    RETURNING balance INTO v_balance;
    IF v_balance IS NULL THEN
      RAISE EXCEPTION 'Supplier % not found', p_supplier_id USING ERRCODE = 'P0002';
    END IF;
  END IF;

  INSERT INTO public.supplier_ledger (
    supplier_id, entry_type, debit, credit, balance_after,
    reference_type, reference_id, due_date, occurred_at, created_by, source_key, note
  ) VALUES (
    p_supplier_id, p_entry_type,
    CASE WHEN p_side = 'DEBIT' THEN v_amount ELSE 0 END,
    CASE WHEN p_side = 'CREDIT' THEN v_amount ELSE 0 END,
    v_balance, p_reference_type, p_reference_id, p_due_date,
    coalesce(p_occurred_at, now()), p_actor, p_source_key, p_note
  )
  ON CONFLICT (source_key) DO NOTHING;
END
$$;

--
-- Name: guard_expense_draft_post_reason(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_expense_draft_post_reason() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF OLD.draft_post_reason IS NOT NULL
     AND NEW.draft_post_reason IS DISTINCT FROM OLD.draft_post_reason THEN
    RAISE EXCEPTION 'A recorded draft-posting override reason cannot be altered'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;

--
-- Name: expense_approval_rules; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_approval_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    min_amount numeric(18,2) NOT NULL,
    required_role_rank integer NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_approval_rules_min_amount_check CHECK ((min_amount >= (0)::numeric)),
    CONSTRAINT expense_approval_rules_required_role_rank_check CHECK ((required_role_rank = ANY (ARRAY[40, 50])))
);

ALTER TABLE public.expense_approval_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_approval_rules_staff_read ON public.expense_approval_rules
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
CREATE POLICY expense_approval_rules_manage ON public.expense_approval_rules
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role));

--
-- Name: tg_expense_capture_approval_rank(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.tg_expense_capture_approval_rank() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.status = 'SUBMITTED' THEN
    NEW.approval_required_rank := public.expense_required_approval_rank(NEW.total_amount);
  END IF;
  RETURN NEW;
END;
$$;

--
-- Name: tg_expense_entries_guard(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.tg_expense_entries_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  -- Only guard documents that have actually been recognized. A draft is meant
  -- to be edited; a posted document is evidence.
  IF OLD.status NOT IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED', 'REVERSED')
     AND NEW.status NOT IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED', 'REVERSED') THEN
    RETURN NEW;
  END IF;

  -- The exception is the reversal flow, which legitimately links a posted row
  -- to its compensating document; everything else about it stays frozen.
  IF NEW.total_amount  IS DISTINCT FROM OLD.total_amount
     OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
     OR NEW.entry_type   IS DISTINCT FROM OLD.entry_type
     OR NEW.supplier_id  IS DISTINCT FROM OLD.supplier_id
     OR NEW.employee_id  IS DISTINCT FROM OLD.employee_id
     OR NEW.payee_type   IS DISTINCT FROM OLD.payee_type
     OR NEW.currency     IS DISTINCT FROM OLD.currency THEN
    RAISE EXCEPTION
      'Expense % is posted: its financial fields are immutable. Reverse it instead.',
      OLD.reference
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END $$;

--
-- Name: tg_expense_lines_sync_total(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.tg_expense_lines_sync_total() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_entry_id uuid := COALESCE(NEW.entry_id, OLD.entry_id);
  v_status   public.expense_status;
  v_total    numeric(18,2);
  v_lines    integer;
BEGIN
  SELECT status INTO v_status FROM public.expense_entries WHERE id = v_entry_id;

  -- A posted document's lines are frozen evidence; leave its header alone.
  IF v_status IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED', 'REVERSED') THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(sum(gross_amount), 0)::numeric(18,2), count(*)
    INTO v_total, v_lines
  FROM public.expense_lines
  WHERE entry_id = v_entry_id;

  UPDATE public.expense_entries
     SET total_amount = v_total,
         line_count   = v_lines
   WHERE id = v_entry_id
     AND status NOT IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED', 'REVERSED');

  RETURN NULL;
END $$;

--
-- Name: expense_approvals; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    sequence integer NOT NULL,
    action text NOT NULL,
    from_status public.expense_status,
    to_status public.expense_status NOT NULL,
    actor_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_approvals_action_known CHECK ((action = ANY (ARRAY['created'::text, 'updated'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'posted'::text, 'payment'::text, 'cancelled'::text, 'reversed'::text, 'closed'::text, 'reopened'::text]))),
    CONSTRAINT expense_approvals_sequence_positive CHECK ((sequence > 0)),
    CONSTRAINT expense_approvals_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_attachments; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    line_id uuid,
    bucket_id text DEFAULT 'expense-attachments'::text NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text,
    file_size bigint,
    checksum text,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_attachments_size_positive CHECK (((file_size IS NULL) OR (file_size > 0))),
    CONSTRAINT expense_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_cost_centers; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_cost_centers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text,
    name text NOT NULL,
    name_ar text,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_cost_centers_name_not_blank CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT expense_cost_centers_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_ledger_account_mappings; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_ledger_account_mappings (
    role text NOT NULL,
    account_id uuid NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_ledger_account_mappings_role_check CHECK ((role = ANY (ARRAY['INPUT_TAX'::text, 'SUPPLIER_PAYABLE'::text, 'EMPLOYEE_PAYABLE'::text, 'OTHER_PAYABLE'::text])))
);

ALTER TABLE public.expense_ledger_account_mappings ENABLE ROW LEVEL SECURITY;
CREATE POLICY expense_ledger_account_mappings_staff_read ON public.expense_ledger_account_mappings
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
CREATE POLICY expense_ledger_account_mappings_manage ON public.expense_ledger_account_mappings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role));

--
-- Name: expense_lines; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    line_no integer NOT NULL,
    description text,
    category_id uuid,
    quantity numeric(18,3) DEFAULT 1 NOT NULL,
    unit_price numeric(18,2) DEFAULT 0 NOT NULL,
    net_amount numeric(18,2) DEFAULT 0 NOT NULL,
    tax_rate numeric(5,2) DEFAULT 0 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    gross_amount numeric(18,2) DEFAULT 0 NOT NULL,
    cost_center_id uuid,
    project_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_lines_amounts_add_up CHECK ((abs(((net_amount + tax_amount) - gross_amount)) <= 0.01)),
    CONSTRAINT expense_lines_amounts_non_negative CHECK (((net_amount >= (0)::numeric) AND (tax_amount >= (0)::numeric) AND (gross_amount >= (0)::numeric))),
    CONSTRAINT expense_lines_line_no_positive CHECK ((line_no > 0)),
    CONSTRAINT expense_lines_quantity_positive CHECK ((quantity > (0)::numeric)),
    CONSTRAINT expense_lines_tax_rate_range CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric))),
    CONSTRAINT expense_lines_unit_price_non_negative CHECK ((unit_price >= (0)::numeric))
);

--
-- Name: expenses; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category_id uuid,
    amount numeric NOT NULL,
    payment_method public.payment_method DEFAULT 'cash'::public.payment_method NOT NULL,
    expense_date date DEFAULT CURRENT_DATE NOT NULL,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expenses_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_payments; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    amount numeric(18,2) NOT NULL,
    payment_date date DEFAULT CURRENT_DATE NOT NULL,
    payment_method public.payment_method DEFAULT 'cash'::public.payment_method NOT NULL,
    account_label text,
    reference_no text,
    note text,
    idempotency_key text,
    reversed_by uuid,
    reversal_of uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_id uuid,
    cashbox_id uuid,
    bank_account_id uuid,
    payment_method_id text,
    CONSTRAINT expense_payments_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT expense_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_projects; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.expense_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text,
    name text NOT NULL,
    name_ar text,
    is_active boolean DEFAULT true NOT NULL,
    started_on date,
    closed_on date,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_projects_name_not_blank CHECK ((btrim(name) <> ''::text)),
    CONSTRAINT expense_projects_window_valid CHECK (((closed_on IS NULL) OR (started_on IS NULL) OR (closed_on >= started_on))),
    CONSTRAINT expense_projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: expense_reference_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.expense_reference_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: can_read_expense_entry(uuid, uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.can_read_expense_entry(p_entry_id uuid, p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.can_read_finance(p_user)
      OR (public.is_staff(p_user) AND EXISTS (
            SELECT 1 FROM public.expense_entries e
            WHERE e.id = p_entry_id AND e.created_by = p_user))
$$;


--
-- Name: COLUMN expense_entries.allow_draft_post; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.expense_entries.allow_draft_post IS 'يُفعَّل حصراً داخل decide_expense عند اعتماد مسودة مباشرة؛ post_expense يرفض DRAFT إن لم يكن مفعّلاً.';

--
-- Name: COLUMN expense_entries.draft_post_reason; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.expense_entries.draft_post_reason IS 'سبب تجاوز maker-checker المسجّل لحظة الاعتماد المباشر للمسودة، للتدقيق.';

--
-- Name: tg_expense_payments_sync_entry(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.tg_expense_payments_sync_entry() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_entry_id uuid := COALESCE(NEW.entry_id, OLD.entry_id);
  v_paid     numeric(18,2);
  v_entry    public.expense_entries;
BEGIN
  SELECT COALESCE(sum(amount), 0)::numeric(18,2)
    INTO v_paid
  FROM public.expense_payments
  -- A reversed payment keeps its row but stops counting toward settlement; the
  -- reversal row itself is subtracted because it carries a positive amount and
  -- a `reversal_of` link, which is expressed on the matching row's `reversed_by`.
  WHERE entry_id = v_entry_id
    AND reversed_by IS NULL
    AND reversal_of IS NULL;

  SELECT * INTO v_entry FROM public.expense_entries WHERE id = v_entry_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  UPDATE public.expense_entries
     SET paid_amount = v_paid,
         status = public.expense_settlement_status(
           CASE WHEN v_entry.status IN ('CLOSED', 'REVERSED') THEN v_entry.status
                ELSE 'POSTED'::public.expense_status END,
           v_paid,
           v_entry.total_amount
         )
   WHERE id = v_entry_id;

  RETURN NULL;
END $$;

--
-- Name: expense_entries expense_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_entries
    ADD CONSTRAINT expense_entries_pkey PRIMARY KEY (id);

--
-- Name: expense_entries_cost_center_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_cost_center_idx ON public.expense_entries USING btree (cost_center_id, expense_date DESC) WHERE (cost_center_id IS NOT NULL);

--
-- Name: expense_entries_created_by_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_created_by_idx ON public.expense_entries USING btree (created_by, expense_date DESC) WHERE (created_by IS NOT NULL);

--
-- Name: expense_entries_created_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_created_idx ON public.expense_entries USING btree (created_at DESC, id DESC);

--
-- Name: expense_entries_date_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_date_idx ON public.expense_entries USING btree (expense_date DESC, id DESC);

--
-- Name: expense_entries_employee_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_employee_idx ON public.expense_entries USING btree (employee_id, expense_date DESC) WHERE (employee_id IS NOT NULL);

--
-- Name: expense_entries_legacy_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_entries_legacy_key ON public.expense_entries USING btree (legacy_expense_id) WHERE (legacy_expense_id IS NOT NULL);

--
-- Name: expense_entries_open_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_open_idx ON public.expense_entries USING btree (due_date, expense_date) WHERE (status = ANY (ARRAY['POSTED'::public.expense_status, 'PARTIALLY_PAID'::public.expense_status]));

--
-- Name: expense_entries_pending_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_pending_idx ON public.expense_entries USING btree (submitted_at) WHERE (status = 'SUBMITTED'::public.expense_status);

--
-- Name: expense_entries_project_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_project_idx ON public.expense_entries USING btree (project_id, expense_date DESC) WHERE (project_id IS NOT NULL);

--
-- Name: expense_entries_reference_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_entries_reference_key ON public.expense_entries USING btree (upper(btrim(reference)));

--
-- Name: expense_entries_status_date_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_status_date_idx ON public.expense_entries USING btree (status, expense_date DESC, id DESC);

--
-- Name: expense_entries_supplier_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_supplier_idx ON public.expense_entries USING btree (supplier_id, expense_date DESC) WHERE (supplier_id IS NOT NULL);

--
-- Name: expense_entries_warehouse_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_entries_warehouse_idx ON public.expense_entries USING btree (warehouse_id, expense_date DESC) WHERE (warehouse_id IS NOT NULL);

--
-- Name: uq_expense_create_idempotency; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX uq_expense_create_idempotency ON public.expense_entries USING btree (created_by, create_idempotency_key) WHERE ((created_by IS NOT NULL) AND (create_idempotency_key IS NOT NULL));

--
-- Name: uq_expense_supplier_invoice_number; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX uq_expense_supplier_invoice_number ON public.expense_entries USING btree (supplier_id, lower(btrim(supplier_invoice_number))) WHERE ((supplier_id IS NOT NULL) AND (supplier_invoice_number IS NOT NULL) AND (btrim(supplier_invoice_number) <> ''::text) AND (status <> 'CANCELLED'::public.expense_status));

--
-- Name: expense_entries tg_expense_entries_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_entries_updated BEFORE UPDATE ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expense_entries; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_entries expense_entries_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_entries_read ON public.expense_entries FOR SELECT TO authenticated USING ((public.can_read_finance(auth.uid()) OR (public.is_staff(auth.uid()) AND (created_by = auth.uid()))));

--
-- Name: TABLE expense_entries; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_entries TO service_role;


--
-- Name: expense_categories expense_categories_name_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_name_key UNIQUE (name);

--
-- Name: expense_categories expense_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_pkey PRIMARY KEY (id);

--
-- Name: expense_categories_active_order_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_categories_active_order_idx ON public.expense_categories USING btree (is_active, sort_order, name);

--
-- Name: expense_categories; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_categories staff read expense cats; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "staff read expense cats" ON public.expense_categories FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: expense_categories staff write expense cats; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "staff write expense cats" ON public.expense_categories TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));

--
-- Name: TABLE expense_categories; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_categories TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.expense_categories TO authenticated;


--
-- Name: FUNCTION expense_actor(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_actor() FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_actor() TO service_role;


--
-- Name: FUNCTION expense_assert_capability(p_user uuid, p_capability text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_assert_capability(p_user uuid, p_capability text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_assert_capability(p_user uuid, p_capability text) TO service_role;


--
-- Name: FUNCTION expense_can(p_user uuid, p_capability text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_can(p_user uuid, p_capability text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_can(p_user uuid, p_capability text) TO service_role;


--
-- Name: FUNCTION expense_log_action(p_entry_id uuid, p_action text, p_from public.expense_status, p_to public.expense_status, p_reason text, p_actor uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_log_action(p_entry_id uuid, p_action text, p_from public.expense_status, p_to public.expense_status, p_reason text, p_actor uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_log_action(p_entry_id uuid, p_action text, p_from public.expense_status, p_to public.expense_status, p_reason text, p_actor uuid) TO service_role;


--
-- Name: FUNCTION expense_posting_account_code(p_role text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_posting_account_code(p_role text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_posting_account_code(p_role text) TO service_role;


--
-- Name: FUNCTION expense_reverse_supplier_ledger(p_supplier_id uuid, p_source_key text, p_reference_type text, p_reference_id uuid, p_reversal_key text, p_note text, p_actor uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_reverse_supplier_ledger(p_supplier_id uuid, p_source_key text, p_reference_type text, p_reference_id uuid, p_reversal_key text, p_note text, p_actor uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_reverse_supplier_ledger(p_supplier_id uuid, p_source_key text, p_reference_type text, p_reference_id uuid, p_reversal_key text, p_note text, p_actor uuid) TO service_role;

--
-- Name: expense_line_net(numeric, numeric, public.expense_tax_mode); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_line_net(p_gross numeric, p_tax_rate numeric, p_mode public.expense_tax_mode) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE
    WHEN p_gross IS NULL THEN NULL
    WHEN coalesce(p_tax_rate, 0) <= 0 OR p_mode IN ('NONE', 'EXCLUSIVE') THEN public.expense_round(p_gross)
    ELSE public.expense_round(p_gross / (1 + p_tax_rate / 100))
  END
$$;

--
-- Name: expense_line_production_base_amount(numeric, numeric, boolean); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_line_production_base_amount(p_net_amount numeric, p_tax_amount numeric, p_tax_recoverable boolean) RETURNS numeric
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT public.expense_round(
    coalesce(p_net_amount, 0)
    + CASE WHEN coalesce(p_tax_recoverable, false) THEN 0 ELSE coalesce(p_tax_amount, 0) END
  )
$$;


--
-- Name: FUNCTION expense_round(p_value numeric); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_round(p_value numeric) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_round(p_value numeric) TO service_role;


--
-- Name: FUNCTION expense_settlement_status(p_current public.expense_status, p_paid numeric, p_total numeric); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_settlement_status(p_current public.expense_status, p_paid numeric, p_total numeric) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_settlement_status(p_current public.expense_status, p_paid numeric, p_total numeric) TO service_role;


--
-- Name: FUNCTION expense_write_supplier_ledger(p_supplier_id uuid, p_entry_type text, p_side text, p_amount numeric, p_reference_type text, p_reference_id uuid, p_source_key text, p_due_date date, p_occurred_at timestamp with time zone, p_note text, p_actor uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_write_supplier_ledger(p_supplier_id uuid, p_entry_type text, p_side text, p_amount numeric, p_reference_type text, p_reference_id uuid, p_source_key text, p_due_date date, p_occurred_at timestamp with time zone, p_note text, p_actor uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_write_supplier_ledger(p_supplier_id uuid, p_entry_type text, p_side text, p_amount numeric, p_reference_type text, p_reference_id uuid, p_source_key text, p_due_date date, p_occurred_at timestamp with time zone, p_note text, p_actor uuid) TO service_role;


--
-- Name: expense_entries expense_entries_guard_draft_post_reason; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER expense_entries_guard_draft_post_reason BEFORE UPDATE OF draft_post_reason ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.guard_expense_draft_post_reason();

--
-- Name: FUNCTION guard_expense_draft_post_reason(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_expense_draft_post_reason() FROM PUBLIC;


--
-- Name: expense_required_approval_rank(numeric); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.expense_required_approval_rank(p_amount numeric) RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT coalesce((
    SELECT r.required_role_rank
      FROM public.expense_approval_rules r
     WHERE r.min_amount <= greatest(coalesce(p_amount, 0), 0)
     ORDER BY r.min_amount DESC
     LIMIT 1
  ), 40)
$$;


--
-- Name: expense_approval_rules expense_approval_rules_min_amount_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_approval_rules
    ADD CONSTRAINT expense_approval_rules_min_amount_key UNIQUE (min_amount);

--
-- Name: expense_approval_rules expense_approval_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_approval_rules
    ADD CONSTRAINT expense_approval_rules_pkey PRIMARY KEY (id);


--
-- Name: expense_entries expense_entries_capture_approval_rank; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER expense_entries_capture_approval_rank BEFORE INSERT OR UPDATE OF status, total_amount ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.tg_expense_capture_approval_rank();

--
-- Name: FUNCTION tg_expense_capture_approval_rank(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.tg_expense_capture_approval_rank() FROM PUBLIC;

GRANT ALL ON FUNCTION public.tg_expense_capture_approval_rank() TO service_role;

--
-- Name: expense_entries tg_expense_entries_guard; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_entries_guard BEFORE UPDATE ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.tg_expense_entries_guard();


--
-- Name: expense_approvals expense_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_approvals
    ADD CONSTRAINT expense_approvals_pkey PRIMARY KEY (id);

--
-- Name: expense_approvals_entry_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_approvals_entry_idx ON public.expense_approvals USING btree (entry_id, created_at);

--
-- Name: expense_approvals_entry_sequence_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_approvals_entry_sequence_key ON public.expense_approvals USING btree (entry_id, sequence);

--
-- Name: expense_approvals; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE expense_approvals; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_approvals TO service_role;


--
-- Name: expense_attachments expense_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_attachments
    ADD CONSTRAINT expense_attachments_pkey PRIMARY KEY (id);

--
-- Name: expense_attachments_entry_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_attachments_entry_idx ON public.expense_attachments USING btree (entry_id, created_at);

--
-- Name: expense_attachments_path_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_attachments_path_key ON public.expense_attachments USING btree (bucket_id, storage_path);

--
-- Name: expense_attachments; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_attachments ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_attachments expense_attachments_delete; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_attachments_delete ON public.expense_attachments FOR DELETE TO authenticated USING (((public.expense_role_rank(auth.uid()) >= 30) AND (EXISTS ( SELECT 1
   FROM public.expense_entries e
  WHERE ((e.id = expense_attachments.entry_id) AND (e.status = ANY (ARRAY['DRAFT'::public.expense_status, 'REJECTED'::public.expense_status])))))));

--
-- Name: expense_attachments expense_attachments_insert; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_attachments_insert ON public.expense_attachments FOR INSERT TO authenticated WITH CHECK ((public.is_staff(auth.uid()) AND (uploaded_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.expense_entries e
  WHERE ((e.id = expense_attachments.entry_id) AND (e.status = ANY (ARRAY['DRAFT'::public.expense_status, 'REJECTED'::public.expense_status])))))));

--
-- Name: TABLE expense_attachments; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_attachments TO service_role;


--
-- Name: expense_cost_centers expense_cost_centers_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_cost_centers
    ADD CONSTRAINT expense_cost_centers_pkey PRIMARY KEY (id);

--
-- Name: expense_cost_centers_active_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_cost_centers_active_idx ON public.expense_cost_centers USING btree (is_active, name);

--
-- Name: expense_cost_centers_code_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_cost_centers_code_key ON public.expense_cost_centers USING btree (lower(btrim(code))) WHERE ((code IS NOT NULL) AND (btrim(code) <> ''::text));

--
-- Name: expense_cost_centers tg_expense_cost_centers_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_cost_centers_updated BEFORE UPDATE ON public.expense_cost_centers FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expense_cost_centers; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_cost_centers ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_cost_centers expense_cost_centers_manage; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_cost_centers_manage ON public.expense_cost_centers TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role)));

--
-- Name: expense_cost_centers expense_cost_centers_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_cost_centers_read ON public.expense_cost_centers FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE expense_cost_centers; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_cost_centers TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.expense_cost_centers TO authenticated;


--
-- Name: expense_ledger_account_mappings expense_ledger_account_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_ledger_account_mappings
    ADD CONSTRAINT expense_ledger_account_mappings_pkey PRIMARY KEY (role);

--
-- Name: expense_lines expense_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_lines
    ADD CONSTRAINT expense_lines_pkey PRIMARY KEY (id);

--
-- Name: expense_lines_category_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_lines_category_idx ON public.expense_lines USING btree (category_id, entry_id);

--
-- Name: expense_lines_cost_center_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_lines_cost_center_idx ON public.expense_lines USING btree (cost_center_id, entry_id) WHERE (cost_center_id IS NOT NULL);

--
-- Name: expense_lines_entry_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_lines_entry_idx ON public.expense_lines USING btree (entry_id);

--
-- Name: expense_lines_entry_line_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_lines_entry_line_key ON public.expense_lines USING btree (entry_id, line_no);

--
-- Name: expense_lines_project_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_lines_project_idx ON public.expense_lines USING btree (project_id, entry_id) WHERE (project_id IS NOT NULL);

--
-- Name: expense_lines tg_expense_lines_sync_total; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_lines_sync_total AFTER INSERT OR DELETE OR UPDATE ON public.expense_lines FOR EACH ROW EXECUTE FUNCTION public.tg_expense_lines_sync_total();

--
-- Name: expense_lines tg_expense_lines_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_lines_updated BEFORE UPDATE ON public.expense_lines FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expense_lines; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE expense_lines; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_lines TO service_role;


--
-- Name: expense_legacy_reconciliation; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.expense_legacy_reconciliation WITH (security_invoker='true') AS
 SELECT count(*) AS legacy_rows,
    count(*) FILTER (WHERE (l.id IS NULL)) AS not_yet_migrated,
    count(*) FILTER (WHERE (l.id IS NOT NULL)) AS already_migrated,
    COALESCE(sum(x.amount), (0)::numeric) AS legacy_total,
    COALESCE(sum(b.gross_amount), (0)::numeric) AS migrated_total,
    COALESCE(min(x.expense_date), CURRENT_DATE) AS first_date,
    COALESCE(max(x.expense_date), CURRENT_DATE) AS last_date,
    count(*) FILTER (WHERE (x.category_id IS NULL)) AS uncategorised_rows,
    count(*) FILTER (WHERE (x.payment_method = 'credit'::public.payment_method)) AS credit_method_rows
   FROM ((public.expenses x
     LEFT JOIN public.expense_entries l ON ((l.legacy_expense_id = x.id)))
     LEFT JOIN public.expense_lines b ON ((b.entry_id = l.id)))
  GROUP BY ();

--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);

--
-- Name: expenses tg_expenses_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expenses_updated BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expenses; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: expenses finance read expenses; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "finance read expenses" ON public.expenses FOR SELECT TO authenticated USING (public.can_read_finance(auth.uid()));

--
-- Name: expenses finance write expenses; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY "finance write expenses" ON public.expenses TO authenticated USING (public.can_read_finance(auth.uid())) WITH CHECK (public.can_read_finance(auth.uid()));

--
-- Name: TABLE expenses; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expenses TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.expenses TO authenticated;

--
-- Name: expense_payments expense_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_payments
    ADD CONSTRAINT expense_payments_pkey PRIMARY KEY (id);

--
-- Name: expense_payments_account_id_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_payments_account_id_idx ON public.expense_payments USING btree (account_id) WHERE (account_id IS NOT NULL);

--
-- Name: expense_payments_date_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_payments_date_idx ON public.expense_payments USING btree (payment_date DESC, id DESC);

--
-- Name: expense_payments_entry_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_payments_entry_idx ON public.expense_payments USING btree (entry_id, payment_date, id);

--
-- Name: expense_payments_idempotency_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_payments_idempotency_key ON public.expense_payments USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);

--
-- Name: expense_payments_method_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_payments_method_idx ON public.expense_payments USING btree (payment_method, payment_date DESC);

--
-- Name: expense_payments tg_expense_payments_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_payments_updated BEFORE UPDATE ON public.expense_payments FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expense_payments; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE expense_payments; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_payments TO service_role;

--
-- Name: expense_projects expense_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.expense_projects
    ADD CONSTRAINT expense_projects_pkey PRIMARY KEY (id);

--
-- Name: expense_projects_active_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX expense_projects_active_idx ON public.expense_projects USING btree (is_active, name);

--
-- Name: expense_projects_code_key; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE UNIQUE INDEX expense_projects_code_key ON public.expense_projects USING btree (lower(btrim(code))) WHERE ((code IS NOT NULL) AND (btrim(code) <> ''::text));

--
-- Name: expense_projects tg_expense_projects_updated; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_projects_updated BEFORE UPDATE ON public.expense_projects FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

--
-- Name: expense_projects; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.expense_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_projects expense_projects_manage; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_projects_manage ON public.expense_projects TO authenticated USING ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role))) WITH CHECK ((public.has_role(auth.uid(), 'owner'::public.app_role) OR public.has_role(auth.uid(), 'manager'::public.app_role)));

--
-- Name: expense_projects expense_projects_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_projects_read ON public.expense_projects FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE expense_projects; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_projects TO service_role;

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.expense_projects TO authenticated;


--
-- Name: SEQUENCE expense_reference_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,USAGE ON SEQUENCE public.expense_reference_seq TO authenticated;


--
-- Name: expense_approvals expense_approvals_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_approvals_read ON public.expense_approvals FOR SELECT TO authenticated USING (public.can_read_expense_entry(entry_id, auth.uid()));

--
-- Name: expense_attachments expense_attachments_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_attachments_read ON public.expense_attachments FOR SELECT TO authenticated USING (public.can_read_expense_entry(entry_id, auth.uid()));

--
-- Name: expense_lines expense_lines_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_lines_read ON public.expense_lines FOR SELECT TO authenticated USING (public.can_read_expense_entry(entry_id, auth.uid()));

--
-- Name: expense_payments expense_payments_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY expense_payments_read ON public.expense_payments FOR SELECT TO authenticated USING (public.can_read_expense_entry(entry_id, auth.uid()));

--
-- Name: FUNCTION can_read_expense_entry(p_entry_id uuid, p_user uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.can_read_expense_entry(p_entry_id uuid, p_user uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.can_read_expense_entry(p_entry_id uuid, p_user uuid) TO service_role;

GRANT ALL ON FUNCTION public.can_read_expense_entry(p_entry_id uuid, p_user uuid) TO authenticated;


--
-- Name: expense_payments tg_expense_payments_sync_entry; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER tg_expense_payments_sync_entry AFTER INSERT OR DELETE OR UPDATE ON public.expense_payments FOR EACH ROW EXECUTE FUNCTION public.tg_expense_payments_sync_entry();


--
-- Name: FUNCTION expense_line_net(p_gross numeric, p_tax_rate numeric, p_mode public.expense_tax_mode); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_line_net(p_gross numeric, p_tax_rate numeric, p_mode public.expense_tax_mode) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_line_net(p_gross numeric, p_tax_rate numeric, p_mode public.expense_tax_mode) TO service_role;


--
-- Name: FUNCTION expense_line_production_base_amount(p_net_amount numeric, p_tax_amount numeric, p_tax_recoverable boolean); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_line_production_base_amount(p_net_amount numeric, p_tax_amount numeric, p_tax_recoverable boolean) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_line_production_base_amount(p_net_amount numeric, p_tax_amount numeric, p_tax_recoverable boolean) TO service_role;


--
-- Name: FUNCTION expense_required_approval_rank(p_amount numeric); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.expense_required_approval_rank(p_amount numeric) FROM PUBLIC;

GRANT ALL ON FUNCTION public.expense_required_approval_rank(p_amount numeric) TO service_role;


--
-- Name: FUNCTION tg_expense_entries_guard(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.tg_expense_entries_guard() FROM PUBLIC;

GRANT ALL ON FUNCTION public.tg_expense_entries_guard() TO service_role;


--
-- Name: FUNCTION tg_expense_lines_sync_total(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.tg_expense_lines_sync_total() FROM PUBLIC;

GRANT ALL ON FUNCTION public.tg_expense_lines_sync_total() TO service_role;


--
-- Name: TABLE expense_legacy_reconciliation; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.expense_legacy_reconciliation TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.expense_legacy_reconciliation TO service_role;


--
-- Name: FUNCTION tg_expense_payments_sync_entry(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.tg_expense_payments_sync_entry() FROM PUBLIC;

GRANT ALL ON FUNCTION public.tg_expense_payments_sync_entry() TO service_role;


--