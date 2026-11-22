-- ============================================================================
-- الترحيل 013_production.sql — مجال: production
-- جزء من خط الأساس الجديد: تعريف نهائي واحد لكل كائن، مبني من مخطط مرجعي
-- مستخرج من الترحيلات التاريخية الكاملة (راجع supabase/migrations/README.md).
-- ============================================================================

--
-- Name: guard_allocated_expense_reversal(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_allocated_expense_reversal() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.status::text='REVERSED' AND OLD.status::text<>'REVERSED'
     AND EXISTS(
       SELECT 1 FROM public.production_order_cost_allocations a
       JOIN public.production_orders o ON o.id=a.production_order_id
       WHERE a.expense_entry_id=NEW.id AND o.status='POSTED'
     ) THEN
    RAISE EXCEPTION 'لا يمكن عكس المصروف؛ توجد تكلفة محملة على تشغيلات إنتاج مرحلة';
  END IF;
  RETURN NEW;
END;
$$;

--
-- Name: guard_reverse_production_with_shared_expenses(uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.guard_reverse_production_with_shared_expenses(p_order_id uuid) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.production_order_cost_allocations mine
      JOIN public.production_order_cost_allocations other
        ON other.expense_line_id = mine.expense_line_id
       AND other.production_order_id <> mine.production_order_id
      JOIN public.production_orders oo ON oo.id = other.production_order_id
     WHERE mine.production_order_id = p_order_id
       AND oo.status = 'POSTED'
  ) THEN
    RAISE EXCEPTION 'لا يمكن عكس التشغيلة: أحد مصروفاتها محمّل على أمر إنتاج آخر غير معكوس'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

--
-- Name: production_guard_posted_void_output(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.production_guard_posted_void_output() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_status text;
BEGIN
  SELECT o.status INTO v_status
    FROM public.production_orders o
   WHERE o.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.production_order_id ELSE NEW.production_order_id END;
  IF v_status IS NOT NULL AND v_status <> 'DRAFT' THEN
    RAISE EXCEPTION 'لا يمكن تعديل أو حذف سطور أمر إنتاج غير مسودة؛ اعكس الأمر أولاً'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

--
-- Name: production_link_movement_to_order(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.production_link_movement_to_order() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_order_id uuid;
BEGIN
  IF NEW.production_order_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.source_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.source_type = 'production_material' THEN
    SELECT m.production_order_id INTO v_order_id
      FROM public.production_order_materials m WHERE m.id = NEW.source_id;
  ELSIF NEW.source_type = 'production_output' THEN
    SELECT o.production_order_id INTO v_order_id
      FROM public.production_order_outputs o WHERE o.id = NEW.source_id;
  ELSIF NEW.source_type = 'production_reversal_material' THEN
    SELECT m.production_order_id INTO v_order_id
      FROM public.production_order_materials m WHERE m.id = NEW.source_id;
  ELSIF NEW.source_type = 'production_reversal_output' THEN
    SELECT o.production_order_id INTO v_order_id
      FROM public.production_order_outputs o WHERE o.id = NEW.source_id;
  END IF;

  NEW.production_order_id := v_order_id;
  RETURN NEW;
END;
$$;

--
-- Name: production_order_batch_allocations; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_order_batch_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    material_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    base_quantity numeric(18,6) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_order_batch_allocations_base_quantity_check CHECK ((base_quantity > (0)::numeric))
);

--
-- Name: production_order_cost_allocations; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_order_cost_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_order_id uuid NOT NULL,
    expense_line_id uuid NOT NULL,
    expense_entry_id uuid NOT NULL,
    cost_center_id uuid,
    expense_account_code text NOT NULL,
    amount numeric(18,2) NOT NULL,
    allocation_basis text NOT NULL,
    note text,
    journal_entry_id uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_cost_allocation_basis_nonblank CHECK ((length(btrim(allocation_basis)) >= 3)),
    CONSTRAINT production_order_cost_allocations_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT production_order_cost_allocations_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: production_order_losses; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_order_losses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_order_id uuid NOT NULL,
    loss_type text NOT NULL,
    quantity numeric(18,6) NOT NULL,
    uom_id uuid NOT NULL,
    mass_kg numeric(18,6) NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_loss_reason_nonblank CHECK ((length(btrim(reason)) >= 3)),
    CONSTRAINT production_order_losses_loss_type_check CHECK ((loss_type = ANY (ARRAY['NORMAL'::text, 'ABNORMAL'::text]))),
    CONSTRAINT production_order_losses_mass_kg_check CHECK ((mass_kg > (0)::numeric)),
    CONSTRAINT production_order_losses_quantity_check CHECK ((quantity > (0)::numeric))
);

--
-- Name: production_order_materials; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_order_materials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_order_id uuid NOT NULL,
    product_id uuid NOT NULL,
    entered_quantity numeric(18,6) NOT NULL,
    uom_id uuid,
    base_uom_id uuid,
    uom_conversion_factor numeric(30,12) NOT NULL,
    base_quantity numeric(18,6) NOT NULL,
    mass_kg numeric(18,6),
    unit_cost numeric(18,4) DEFAULT 0 NOT NULL,
    total_cost numeric(18,2) DEFAULT 0 NOT NULL,
    inventory_account_code text NOT NULL,
    stock_movement_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_material_mass_nonnegative CHECK (((mass_kg IS NULL) OR (mass_kg > (0)::numeric))),
    CONSTRAINT production_order_materials_base_quantity_check CHECK ((base_quantity > (0)::numeric)),
    CONSTRAINT production_order_materials_entered_quantity_check CHECK ((entered_quantity > (0)::numeric)),
    CONSTRAINT production_order_materials_uom_conversion_factor_check CHECK ((uom_conversion_factor > (0)::numeric))
);

--
-- Name: production_order_number_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.production_order_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: production_order_outputs; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_order_outputs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    production_order_id uuid NOT NULL,
    product_id uuid NOT NULL,
    entered_quantity numeric(18,6) NOT NULL,
    uom_id uuid,
    base_uom_id uuid,
    uom_conversion_factor numeric(30,12) NOT NULL,
    base_quantity numeric(18,6) NOT NULL,
    mass_kg numeric(18,6),
    allocation_value_per_base numeric(18,6) DEFAULT 0 NOT NULL,
    allocated_cost numeric(18,2) DEFAULT 0 NOT NULL,
    actual_stock_cost numeric(18,2) DEFAULT 0 NOT NULL,
    unit_cost numeric(18,4) DEFAULT 0 NOT NULL,
    inventory_account_code text NOT NULL,
    batch_id uuid,
    batch_number text,
    expiry_date date,
    stock_movement_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT production_order_outputs_actual_stock_cost_check CHECK ((actual_stock_cost >= (0)::numeric)),
    CONSTRAINT production_order_outputs_allocated_cost_check CHECK ((allocated_cost >= (0)::numeric)),
    CONSTRAINT production_order_outputs_allocation_value_per_base_check CHECK ((allocation_value_per_base >= (0)::numeric)),
    CONSTRAINT production_order_outputs_base_quantity_check CHECK ((base_quantity > (0)::numeric)),
    CONSTRAINT production_order_outputs_entered_quantity_check CHECK ((entered_quantity > (0)::numeric)),
    CONSTRAINT production_order_outputs_uom_conversion_factor_check CHECK ((uom_conversion_factor > (0)::numeric)),
    CONSTRAINT production_output_mass_nonnegative CHECK (((mass_kg IS NULL) OR (mass_kg > (0)::numeric)))
);

--
-- Name: production_orders; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.production_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_number text NOT NULL,
    warehouse_id uuid NOT NULL,
    cost_center_id uuid,
    production_date date DEFAULT CURRENT_DATE NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    material_cost numeric(18,2) DEFAULT 0 NOT NULL,
    conversion_cost numeric(18,2) DEFAULT 0 NOT NULL,
    total_cost numeric(18,2) DEFAULT 0 NOT NULL,
    output_cost numeric(18,2) DEFAULT 0 NOT NULL,
    abnormal_loss_cost numeric(18,2) DEFAULT 0 NOT NULL,
    notes text,
    created_by uuid,
    completed_by uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reversed_at timestamp with time zone,
    reversed_by uuid,
    reversal_reason text,
    CONSTRAINT production_order_reversal_audit_complete CHECK (((status <> 'REVERSED'::text) OR ((reversed_at IS NOT NULL) AND (reversed_by IS NOT NULL) AND (length(btrim(COALESCE(reversal_reason, ''::text))) >= 3)))),
    CONSTRAINT production_orders_abnormal_loss_cost_check CHECK ((abnormal_loss_cost >= (0)::numeric)),
    CONSTRAINT production_orders_conversion_cost_check CHECK ((conversion_cost >= (0)::numeric)),
    CONSTRAINT production_orders_material_cost_check CHECK ((material_cost >= (0)::numeric)),
    CONSTRAINT production_orders_output_cost_check CHECK ((output_cost >= (0)::numeric)),
    CONSTRAINT production_orders_posted_has_completion CHECK (((status <> 'POSTED'::text) OR (completed_at IS NOT NULL))),
    CONSTRAINT production_orders_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text, 'CANCELLED'::text, 'REVERSED'::text]))),
    CONSTRAINT production_orders_total_cost_check CHECK ((total_cost >= (0)::numeric)),
    CONSTRAINT production_orders_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT production_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT production_orders_reversed_by_fkey FOREIGN KEY (reversed_by) REFERENCES auth.users(id) ON DELETE SET NULL
);


--
-- Name: expense_entries expense_reversal_blocked_by_production; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER expense_reversal_blocked_by_production BEFORE UPDATE OF status ON public.expense_entries FOR EACH ROW EXECUTE FUNCTION public.guard_allocated_expense_reversal();

--
-- Name: FUNCTION guard_allocated_expense_reversal(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_allocated_expense_reversal() FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_allocated_expense_reversal() TO service_role;


--
-- Name: FUNCTION guard_reverse_production_with_shared_expenses(p_order_id uuid); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.guard_reverse_production_with_shared_expenses(p_order_id uuid) IS 'يرفض عكس أمر تكلفته من مصروف محمّل على أمر آخر مرحّل؛ يُستدعى من reverse_production_order عبر service role.';

--
-- Name: FUNCTION guard_reverse_production_with_shared_expenses(p_order_id uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.guard_reverse_production_with_shared_expenses(p_order_id uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.guard_reverse_production_with_shared_expenses(p_order_id uuid) TO service_role;


--
-- Name: FUNCTION production_guard_posted_void_output(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.production_guard_posted_void_output() FROM PUBLIC;


--
-- Name: stock_movements stock_movements_link_production_order; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER stock_movements_link_production_order BEFORE INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.production_link_movement_to_order();

--
-- Name: FUNCTION production_link_movement_to_order(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.production_link_movement_to_order() FROM PUBLIC;


--
-- Name: production_order_batch_allocations production_order_batch_allocations_material_id_batch_id_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_batch_allocations
    ADD CONSTRAINT production_order_batch_allocations_material_id_batch_id_key UNIQUE (material_id, batch_id);

--
-- Name: production_order_batch_allocations production_order_batch_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_batch_allocations
    ADD CONSTRAINT production_order_batch_allocations_pkey PRIMARY KEY (id);

--
-- Name: production_order_batch_allocations production_batch_allocations_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_batch_allocations_finance_read ON public.production_order_batch_allocations FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: production_order_batch_allocations; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_order_batch_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE production_order_batch_allocations; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_order_batch_allocations TO authenticated;

GRANT ALL ON TABLE public.production_order_batch_allocations TO service_role;

--
-- Name: TABLE production_order_cost_allocations; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.production_order_cost_allocations IS 'Net-of-input-tax allocations from posted expense lines to a production order; these reclassify expense to WIP.';

--
-- Name: production_order_cost_allocations production_order_cost_allocat_production_order_id_expense_l_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_cost_allocations
    ADD CONSTRAINT production_order_cost_allocat_production_order_id_expense_l_key UNIQUE (production_order_id, expense_line_id);

--
-- Name: production_order_cost_allocations production_order_cost_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_cost_allocations
    ADD CONSTRAINT production_order_cost_allocations_pkey PRIMARY KEY (id);

--
-- Name: production_cost_allocations_line_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX production_cost_allocations_line_idx ON public.production_order_cost_allocations USING btree (expense_line_id);

--
-- Name: production_order_cost_allocations production_cost_allocations_no_delete; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER production_cost_allocations_no_delete BEFORE DELETE ON public.production_order_cost_allocations FOR EACH ROW EXECUTE FUNCTION public.production_guard_cost_allocation_write();

--
-- Name: production_order_cost_allocations production_cost_allocations_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_cost_allocations_finance_read ON public.production_order_cost_allocations FOR SELECT TO authenticated USING (public.can_read_finance(auth.uid()));

--
-- Name: production_order_cost_allocations; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_order_cost_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE production_order_cost_allocations; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_order_cost_allocations TO authenticated;

GRANT ALL ON TABLE public.production_order_cost_allocations TO service_role;


--
-- Name: production_order_losses production_order_losses_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_losses
    ADD CONSTRAINT production_order_losses_pkey PRIMARY KEY (id);

--
-- Name: production_order_losses production_losses_locked_after_post; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER production_losses_locked_after_post BEFORE DELETE OR UPDATE ON public.production_order_losses FOR EACH ROW EXECUTE FUNCTION public.production_guard_posted_void_output();

--
-- Name: production_order_losses production_losses_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_losses_finance_read ON public.production_order_losses FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: production_order_losses; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_order_losses ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE production_order_losses; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_order_losses TO authenticated;

GRANT ALL ON TABLE public.production_order_losses TO service_role;


--
-- Name: COLUMN production_order_materials.base_quantity; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.production_order_materials.base_quantity IS 'Material quantity in the product base UOM as captured at posting; stock and cost are valued in this UOM.';

--
-- Name: production_order_materials production_order_materials_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_materials
    ADD CONSTRAINT production_order_materials_pkey PRIMARY KEY (id);

--
-- Name: production_materials_order_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX production_materials_order_idx ON public.production_order_materials USING btree (production_order_id);

--
-- Name: production_order_materials production_materials_locked_after_post; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER production_materials_locked_after_post BEFORE DELETE OR UPDATE ON public.production_order_materials FOR EACH ROW EXECUTE FUNCTION public.production_guard_posted_void_output();

--
-- Name: production_order_materials trg_guard_company_production_material_scope; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER trg_guard_company_production_material_scope BEFORE INSERT OR UPDATE ON public.production_order_materials FOR EACH ROW EXECUTE FUNCTION public.guard_company_production_material_scope();

--
-- Name: production_order_materials production_materials_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_materials_finance_read ON public.production_order_materials FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: production_order_materials; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_order_materials ENABLE ROW LEVEL SECURITY;

--
-- Name: TABLE production_order_materials; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_order_materials TO authenticated;

GRANT ALL ON TABLE public.production_order_materials TO service_role;



--
-- Name: COLUMN production_order_outputs.allocation_value_per_base; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.production_order_outputs.allocation_value_per_base IS 'Estimated sales value per base UOM used only to allocate joint production cost among multiple outputs.';

--
-- Name: production_order_outputs production_order_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_order_outputs
    ADD CONSTRAINT production_order_outputs_pkey PRIMARY KEY (id);

--
-- Name: production_outputs_order_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX production_outputs_order_idx ON public.production_order_outputs USING btree (production_order_id);

--
-- Name: production_order_outputs production_outputs_locked_after_post; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER production_outputs_locked_after_post BEFORE DELETE OR UPDATE ON public.production_order_outputs FOR EACH ROW EXECUTE FUNCTION public.production_guard_posted_void_output();

--
-- Name: production_order_outputs; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_order_outputs ENABLE ROW LEVEL SECURITY;

--
-- Name: production_order_outputs production_outputs_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_outputs_finance_read ON public.production_order_outputs FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE production_order_outputs; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_order_outputs TO authenticated;

GRANT ALL ON TABLE public.production_order_outputs TO service_role;

--
-- Name: production_output_has_downstream_use(uuid); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.production_output_has_downstream_use(p_output_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.production_order_outputs o
      JOIN public.production_orders ord ON ord.id = o.production_order_id
     WHERE o.id = p_output_id
       AND EXISTS (
         SELECT 1 FROM public.stock_movements sm
          WHERE sm.product_id = o.product_id
            AND sm.warehouse_id = ord.warehouse_id
            AND sm.owner_type = 'COMPANY'
            AND sm.owner_id IS NULL
            AND sm.created_at > ord.completed_at
            AND NOT (sm.source_type IN ('production_output','production_reversal_output')
                     AND sm.source_id = o.id)
       )
  )
$$;

--
-- Name: TABLE production_orders; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON TABLE public.production_orders IS 'Company-owned production work orders. Customer-owned goods remain in milling custody documents.';

--
-- Name: production_orders production_orders_order_number_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_orders
    ADD CONSTRAINT production_orders_order_number_key UNIQUE (order_number);

--
-- Name: production_orders production_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.production_orders
    ADD CONSTRAINT production_orders_pkey PRIMARY KEY (id);

--
-- Name: production_orders_center_date_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX production_orders_center_date_idx ON public.production_orders USING btree (cost_center_id, production_date DESC);

--
-- Name: production_orders_status_date_idx; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX production_orders_status_date_idx ON public.production_orders USING btree (status, production_date DESC);

--
-- Name: production_orders; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.production_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: production_orders production_orders_finance_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY production_orders_finance_read ON public.production_orders FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));

--
-- Name: TABLE production_orders; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.production_orders TO authenticated;

GRANT ALL ON TABLE public.production_orders TO service_role;


--
-- Name: FUNCTION production_output_has_downstream_use(p_output_id uuid); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.production_output_has_downstream_use(p_output_id uuid) IS 'هل لُناتج أمر إنتاج مُرحّل أي حركة مخزون لاحقة خارج الأمر؟ عكس الأمر ممنوع في هذه الحالة.';

--
-- Name: FUNCTION production_output_has_downstream_use(p_output_id uuid); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.production_output_has_downstream_use(p_output_id uuid) FROM PUBLIC;

GRANT ALL ON FUNCTION public.production_output_has_downstream_use(p_output_id uuid) TO service_role;


--CREATE OR REPLACE FUNCTION public.production_expense_line_available(p_expense_line_id uuid)
RETURNS TABLE (
  eligible_amount numeric,
  allocated_amount numeric,
  available_amount numeric,
  expense_account_code text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT
    round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2),
    coalesce(alloc.allocated_amount, 0)::numeric,
    greatest(
      round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2)
        - coalesce(alloc.allocated_amount, 0), 0
    )::numeric,
    a.code::text
  FROM public.expense_lines el
  JOIN public.expense_entries ee ON ee.id = el.entry_id
  JOIN public.expense_categories ec ON ec.id = el.category_id
  JOIN public.accounts a ON a.id = ec.account_id
  LEFT JOIN LATERAL (
    SELECT sum(pa.amount) AS allocated_amount
      FROM public.production_order_cost_allocations pa
      JOIN public.production_orders po ON po.id = pa.production_order_id
     WHERE pa.expense_line_id = el.id AND po.status <> 'REVERSED'
  ) alloc ON true
  WHERE el.id = p_expense_line_id
    AND ec.is_active
    AND a.code IN ('5251', '5252', '5253')
    AND a.costing_scope = 'MANUFACTURING'
    AND a.is_active AND a.is_postable
    AND a.account_type::text = 'EXPENSE';
$function$;
REVOKE ALL ON FUNCTION public.production_expense_line_available(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_expense_line_available(uuid) TO service_role;
