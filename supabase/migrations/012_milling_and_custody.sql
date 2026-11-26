-- ============================================================================
-- الترحيل 012_milling_and_custody.sql — مجال: milling_and_custody
-- جزء من خط الأساس الجديد: تعريف نهائي واحد لكل كائن، مبني من مخطط مرجعي
-- مستخرج من الترحيلات التاريخية الكاملة (راجع supabase/migrations/README.md).
-- ============================================================================

--
-- Name: assert_payment_splits_balance(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.assert_payment_splits_balance() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_split_total numeric := 0;
  v_paid numeric;
  v_total numeric;
  v_document_type text;
  v_document_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_document_type := OLD.document_type;
    v_document_id := OLD.document_id;
  ELSE
    v_document_type := NEW.document_type;
    v_document_id := NEW.document_id;
  END IF;

  SELECT round(coalesce(sum(amount), 0), 2) INTO v_split_total
    FROM public.payment_splits
   WHERE document_type = v_document_type AND document_id = v_document_id;

  IF v_document_type = 'purchase_invoice' THEN
    SELECT pi.paid, pi.total INTO v_paid, v_total
      FROM public.purchase_invoices pi WHERE pi.id = v_document_id;
  ELSE
    SELECT si.paid, si.total
      INTO v_paid, v_total
      FROM public.milling_service_documents d
      JOIN public.sales_invoices si ON si.id = d.sales_invoice_id
     WHERE d.id = v_document_id;
  END IF;

  IF v_total IS NULL THEN
    RAISE EXCEPTION 'Record the document before its payment split';
  END IF;
  IF v_split_total > round(v_total, 2) THEN
    RAISE EXCEPTION 'Payment split total (%) exceeds the document total (%)',
      v_split_total, round(v_total, 2);
  END IF;
  IF v_split_total <> round(coalesce(v_paid, 0), 2) THEN
    RAISE EXCEPTION 'Payment split total (%) does not match the paid amount (%)',
      v_split_total, round(coalesce(v_paid, 0), 2);
  END IF;

  RETURN NULL;
END;
$$;

--
-- Name: can_operate_milling(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.can_operate_milling() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.is_staff(auth.uid())
     AND (
       EXISTS (
         SELECT 1
         FROM public.user_roles ur
         WHERE ur.user_id = auth.uid()
           AND ur.role IN ('owner', 'manager', 'warehouse', 'cashier')
       )
       OR public.is_platform_superadmin(auth.uid())
     );
$$;

--
-- Name: can_view_milling(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.can_view_milling() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT public.is_staff(auth.uid())
     AND EXISTS (
       SELECT 1
       FROM public.user_roles ur
       WHERE ur.user_id = auth.uid()
         AND ur.role IN ('owner', 'manager', 'accountant', 'warehouse', 'cashier')
     );
$$;

--
-- Name: capture_milling_service_estimate_from_intake(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.capture_milling_service_estimate_from_intake() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_basis text;
  v_rate numeric(18,4);
  v_short_name text;
  v_name_ar text;
  v_quantity numeric(18,3);
BEGIN
  IF NEW.entry_type <> 'INTAKE' OR NEW.milling_document_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.cost_price, u.short_name, u.name_ar, d.billing_basis
    INTO v_rate, v_short_name, v_name_ar, v_basis
    FROM public.milling_service_documents d
    JOIN public.sales_invoice_items si ON si.invoice_id = d.sales_invoice_id
    JOIN public.products p ON p.id = si.product_id AND p.item_class = 'SERVICE'
    LEFT JOIN public.units u ON u.id = coalesce(p.base_uom_id, p.unit_id)
   WHERE d.id = NEW.milling_document_id
   ORDER BY si.id
   LIMIT 1;

  v_basis := CASE
    WHEN upper(coalesce(v_basis, '')) IN ('PER_BAG', 'BAG') THEN 'BAG'
    WHEN upper(coalesce(v_basis, '')) IN ('PER_KG', 'KG') THEN 'KG'
    WHEN lower(coalesce(v_short_name, '')) IN ('bag', 'sack', 'كيس', 'جوال')
      OR coalesce(v_name_ar, '') ILIKE '%كيس%'
      OR coalesce(v_name_ar, '') ILIKE '%جوال%' THEN 'BAG'
    WHEN lower(coalesce(v_short_name, '')) IN ('kg', 'كجم', 'كغ', 'كيلوجرام')
      OR coalesce(v_name_ar, '') ILIKE '%كيلو%'
      OR coalesce(v_name_ar, '') ILIKE '%كجم%' THEN 'KG'
    WHEN coalesce(NEW.bags_in, 0) > 0 THEN 'BAG'
    WHEN coalesce(NEW.kg_in, 0) > 0 THEN 'KG'
    ELSE NULL
  END;

  IF v_basis = 'BAG' THEN
    SELECT coalesce(sum(bags_in), 0)::numeric(18,3)
      INTO v_quantity
      FROM public.custody_ledger
     WHERE milling_document_id = NEW.milling_document_id
       AND entry_type = 'INTAKE';
  ELSIF v_basis = 'KG' THEN
    SELECT coalesce(sum(kg_in), 0)::numeric(18,3)
      INTO v_quantity
      FROM public.custody_ledger
     WHERE milling_document_id = NEW.milling_document_id
       AND entry_type = 'INTAKE';
  END IF;

  UPDATE public.milling_service_documents
     SET estimated_cost_basis = CASE WHEN coalesce(v_rate, 0) > 0 THEN v_basis ELSE NULL END,
         estimated_cost_rate = CASE WHEN coalesce(v_rate, 0) > 0 THEN v_rate ELSE NULL END,
         estimated_cost_quantity = CASE WHEN coalesce(v_rate, 0) > 0 THEN v_quantity ELSE NULL END,
         estimated_cost_amount = CASE
           WHEN coalesce(v_rate, 0) > 0 AND coalesce(v_quantity, 0) > 0
           THEN round(v_rate * v_quantity, 2)
           ELSE NULL
         END,
         estimated_cost_captured_at = CASE WHEN coalesce(v_rate, 0) > 0 THEN now() ELSE NULL END
   WHERE id = NEW.milling_document_id;

  RETURN NEW;
END;
$$;

--
-- Name: fn_next_document_number(text, uuid, uuid, uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.fn_next_document_number(p_document_type text, p_company_id uuid DEFAULT NULL::uuid, p_branch_id uuid DEFAULT NULL::uuid, p_pos_id uuid DEFAULT NULL::uuid, p_at timestamp with time zone DEFAULT now()) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_seq_name text := public.fn_document_numbering_sequence_name(p_document_type);
  v_cfg      record;
  v_number   bigint;
  v_result   text;
BEGIN
  IF v_seq_name IS NULL THEN
    RAISE EXCEPTION 'Unknown document type: %', p_document_type;
  END IF;

  SELECT * INTO v_cfg
  FROM public.fn_resolve_document_numbering(p_document_type, p_company_id, p_branch_id, p_pos_id);

  -- Atomic allocation. The sequence guarantees uniqueness even when two
  -- cashiers create the same document type in the same millisecond.
  EXECUTE format('SELECT nextval(%L)', v_seq_name) INTO v_number;

  IF v_cfg IS NULL THEN
    -- Engine row missing: still return a safe, unique number.
    RETURN v_number::text;
  END IF;

  v_result := public.fn_format_document_number(
    v_number, v_cfg.prefix, v_cfg.format_tokens, v_cfg.padding,
    v_cfg.separator, v_cfg.date_part, p_at
  );

  -- Keep the informational counter in sync (never used for allocation).
  UPDATE public.document_numbering
    SET current_value = GREATEST(current_value, v_number),
        updated_at = now()
    WHERE id = v_cfg.id;

  RETURN v_result;
END $$;

--
-- Name: next_expense_reference(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_expense_reference() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('expense');
END $$;

--
-- Name: next_invoice_number(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_invoice_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('sales_invoice');
END $$;

--
-- Name: next_purchase_number(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_purchase_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('purchase_invoice');
END $$;

--
-- Name: next_purchase_return_number(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_purchase_return_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('purchase_return');
END $$;

--
-- Name: next_sales_return_number(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_sales_return_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('sales_return');
END $$;

--
-- Name: next_transfer_number(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.next_transfer_number() RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  RETURN public.fn_next_document_number('stock_transfer');
END $$;

--
-- Name: reject_custody_items_in_commercial_documents(); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.reject_custody_items_in_commercial_documents() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NEW.product_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.products p
    WHERE p.id = NEW.product_id
      AND p.is_custody_item
  ) THEN
    RAISE EXCEPTION 'Mill custody item % cannot be used in a commercial invoice', NEW.product_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

--
-- Name: custody_ledger; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.custody_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    entry_type public.custody_entry_type NOT NULL,
    item_id uuid NOT NULL,
    doc_number character varying(50),
    bags_in numeric(12,3) DEFAULT 0 NOT NULL,
    bags_out numeric(12,3) DEFAULT 0 NOT NULL,
    kg_in numeric(12,3) DEFAULT 0 NOT NULL,
    kg_out numeric(12,3) DEFAULT 0 NOT NULL,
    unit_price numeric(14,2) DEFAULT 0 NOT NULL,
    amount numeric(14,2) DEFAULT 0 NOT NULL,
    milling_document_id uuid,
    service_invoice_id uuid,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    source_type text,
    source_id uuid,
    CONSTRAINT custody_ledger_invoice_only_money_check CHECK (((service_invoice_id IS NULL) OR ((unit_price = (0)::numeric) AND (amount = (0)::numeric)))),
    CONSTRAINT custody_ledger_movement_check CHECK (((((bags_in + bags_out) + kg_in) + kg_out) > (0)::numeric)),
    CONSTRAINT custody_ledger_one_side_check CHECK ((((bags_in = (0)::numeric) OR (bags_out = (0)::numeric)) AND ((kg_in = (0)::numeric) OR (kg_out = (0)::numeric)))),
    CONSTRAINT custody_ledger_quantities_check CHECK (((bags_in >= (0)::numeric) AND (bags_out >= (0)::numeric) AND (kg_in >= (0)::numeric) AND (kg_out >= (0)::numeric))),
    CONSTRAINT custody_ledger_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: milling_service_documents; Type: TABLE; Schema: public; Owner: supabase_admin
--

CREATE TABLE public.milling_service_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_number character varying(50) NOT NULL,
    customer_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    sales_invoice_id uuid NOT NULL,
    status character varying(20) DEFAULT 'RECEIVED'::character varying NOT NULL,
    received_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    processed_at timestamp with time zone,
    delivered_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    billing_basis text,
    fee_per_unit numeric(18,6),
    fee_quantity numeric(14,3),
    estimated_cost_basis text,
    estimated_cost_rate numeric(18,4),
    estimated_cost_quantity numeric(18,3),
    estimated_cost_amount numeric(18,2),
    estimated_cost_captured_at timestamp with time zone,
    CONSTRAINT milling_service_documents_estimated_cost_basis_check CHECK (((estimated_cost_basis IS NULL) OR (estimated_cost_basis = ANY (ARRAY['BAG'::text, 'KG'::text])))),
    CONSTRAINT milling_service_documents_status_check CHECK (((status)::text = ANY ((ARRAY['RECEIVED'::character varying, 'PROCESSED'::character varying, 'DELIVERED'::character varying])::text[]))),
    CONSTRAINT milling_service_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

--
-- Name: milling_delivery_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.customer_receipt_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.supplier_voucher_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.custody_receipt_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.production_order_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.milling_delivery_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: milling_document_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.milling_document_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: milling_intake_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.milling_intake_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

--
-- Name: milling_margin_report; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.milling_margin_report WITH (security_invoker='true') AS
 WITH sold AS (
         SELECT it.product_id,
            sum(it.quantity) AS qty_sold,
            sum(it.total) AS revenue,
            count(DISTINCT si.id) AS invoice_count
           FROM (public.sales_invoice_items it
             JOIN public.sales_invoices si ON ((si.id = it.invoice_id)))
          WHERE (((si.created_at)::date >= (CURRENT_DATE - 365)) AND ((si.created_at)::date <= CURRENT_DATE) AND (si.status <> ALL (ARRAY['draft'::public.invoice_status, 'cancelled'::public.invoice_status])) AND (it.stock_effect = 'STOCK_ISSUE'::text))
          GROUP BY it.product_id
        )
 SELECT p.id AS product_id,
    p.sku,
    p.name_ar,
    p.item_class,
    COALESCE(s.qty_sold, (0)::numeric) AS qty_sold,
    COALESCE(s.revenue, (0)::numeric) AS revenue,
    COALESCE(s.invoice_count, (0)::bigint) AS invoice_count,
    c.unit_cost,
    c.basis,
    round((COALESCE(s.qty_sold, (0)::numeric) * COALESCE(c.unit_cost, (0)::numeric)), 2) AS cost_of_goods,
    round((COALESCE(s.revenue, (0)::numeric) - (COALESCE(s.qty_sold, (0)::numeric) * COALESCE(c.unit_cost, (0)::numeric))), 2) AS margin,
        CASE
            WHEN (COALESCE(s.revenue, (0)::numeric) > (0)::numeric) THEN round((((COALESCE(s.revenue, (0)::numeric) - (COALESCE(s.qty_sold, (0)::numeric) * COALESCE(c.unit_cost, (0)::numeric))) * (100)::numeric) / s.revenue), 2)
            ELSE NULL::numeric
        END AS margin_pct,
        CASE
            WHEN (c.basis = 'ACTUAL'::text) THEN 'ACTUAL'::text
            ELSE 'REFERENCE'::text
        END AS cost_basis
   FROM ((sold s
     JOIN public.products p ON ((p.id = s.product_id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(
                CASE
                    WHEN (l.quantity > (0)::numeric) THEN round((l.total_value / l.quantity), 4)
                    ELSE NULL::numeric
                END, p.cost_price, (0)::numeric) AS unit_cost,
                CASE
                    WHEN ((l.quantity > (0)::numeric) AND (l.total_value > (0)::numeric)) THEN 'ACTUAL'::text
                    ELSE 'REFERENCE'::text
                END AS basis
           FROM (( SELECT 1 AS "?column?") x
             LEFT JOIN LATERAL ( SELECT sum(cl.quantity) AS quantity,
                    sum(cl.total_value) AS total_value
                   FROM public.item_cost_layers cl
                  WHERE ((cl.product_id = p.id) AND (cl.owner_type = 'COMPANY'::public.owner_type))) l ON (true))) c ON (true));

--
-- Name: milling_service_seq; Type: SEQUENCE; Schema: public; Owner: supabase_admin
--

CREATE SEQUENCE IF NOT EXISTS public.milling_service_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payment_splits trg_payment_splits_balance; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE CONSTRAINT TRIGGER trg_payment_splits_balance AFTER INSERT OR DELETE OR UPDATE ON public.payment_splits DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.assert_payment_splits_balance();

--
-- Name: FUNCTION assert_payment_splits_balance(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.assert_payment_splits_balance() FROM PUBLIC;

GRANT ALL ON FUNCTION public.assert_payment_splits_balance() TO service_role;


--
-- Name: FUNCTION can_operate_milling(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.can_operate_milling() FROM PUBLIC;

GRANT ALL ON FUNCTION public.can_operate_milling() TO service_role;

GRANT ALL ON FUNCTION public.can_operate_milling() TO authenticated;


--
-- Name: grain_types grain_types_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY grain_types_read ON public.grain_types FOR SELECT TO authenticated USING (public.can_view_milling());

--
-- Name: FUNCTION can_view_milling(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.can_view_milling() FROM PUBLIC;

GRANT ALL ON FUNCTION public.can_view_milling() TO service_role;

GRANT ALL ON FUNCTION public.can_view_milling() TO authenticated;


--
-- Name: FUNCTION capture_milling_service_estimate_from_intake(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.capture_milling_service_estimate_from_intake() FROM PUBLIC;

GRANT ALL ON FUNCTION public.capture_milling_service_estimate_from_intake() TO service_role;


--
-- Name: FUNCTION fn_next_document_number(p_document_type text, p_company_id uuid, p_branch_id uuid, p_pos_id uuid, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.fn_next_document_number(p_document_type text, p_company_id uuid, p_branch_id uuid, p_pos_id uuid, p_at timestamp with time zone) FROM PUBLIC;

GRANT ALL ON FUNCTION public.fn_next_document_number(p_document_type text, p_company_id uuid, p_branch_id uuid, p_pos_id uuid, p_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION next_expense_reference(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_expense_reference() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_expense_reference() TO service_role;


--
-- Name: FUNCTION next_invoice_number(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_invoice_number() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_invoice_number() TO service_role;


--
-- Name: FUNCTION next_purchase_number(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_purchase_number() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_purchase_number() TO service_role;


--
-- Name: FUNCTION next_purchase_return_number(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_purchase_return_number() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_purchase_return_number() TO service_role;


--
-- Name: FUNCTION next_sales_return_number(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_sales_return_number() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_sales_return_number() TO service_role;


--
-- Name: FUNCTION next_transfer_number(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.next_transfer_number() FROM PUBLIC;

GRANT ALL ON FUNCTION public.next_transfer_number() TO service_role;


--
-- Name: FUNCTION reject_custody_items_in_commercial_documents(); Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON FUNCTION public.reject_custody_items_in_commercial_documents() IS 'Defense in depth: prevents a mill custody item from entering a sales or purchase invoice.';

--
-- Name: purchase_invoice_items purchase_invoice_items_reject_custody_products; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER purchase_invoice_items_reject_custody_products BEFORE INSERT OR UPDATE OF product_id ON public.purchase_invoice_items FOR EACH ROW EXECUTE FUNCTION public.reject_custody_items_in_commercial_documents();

--
-- Name: sales_invoice_items sales_invoice_items_reject_custody_products; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER sales_invoice_items_reject_custody_products BEFORE INSERT OR UPDATE OF product_id ON public.sales_invoice_items FOR EACH ROW EXECUTE FUNCTION public.reject_custody_items_in_commercial_documents();

--
-- Name: FUNCTION reject_custody_items_in_commercial_documents(); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.reject_custody_items_in_commercial_documents() FROM PUBLIC;

GRANT ALL ON FUNCTION public.reject_custody_items_in_commercial_documents() TO service_role;

--
-- Name: custody_balances; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.custody_balances WITH (security_invoker='true') AS
 SELECT l.customer_id,
    l.warehouse_id,
    l.item_id,
    p.sku,
    p.name_ar,
    p.item_class,
    sum((l.bags_in - l.bags_out)) AS bags_balance,
    sum((l.kg_in - l.kg_out)) AS kg_balance
   FROM (public.custody_ledger l
     JOIN public.products p ON ((p.id = l.item_id)))
  GROUP BY l.customer_id, l.warehouse_id, l.item_id, p.sku, p.name_ar, p.item_class;

--
-- Name: custody_customer_statement; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.custody_customer_statement WITH (security_invoker='true') AS
 SELECT l.customer_id,
    c.name AS customer_name_ar,
    l.warehouse_id,
    w.name_ar AS warehouse_name_ar,
    l.item_id,
    p.sku,
    p.name_ar AS item_name_ar,
    p.item_class,
    sum(l.bags_in) AS received_bags,
    sum(l.kg_in) AS received_kg,
    sum(l.bags_out) AS issued_bags,
    sum(l.kg_out) AS issued_kg,
    sum((l.bags_in - l.bags_out)) AS remaining_bags,
    sum((l.kg_in - l.kg_out)) AS remaining_kg,
    max(l.created_at) AS last_movement_at
   FROM (((public.custody_ledger l
     JOIN public.products p ON ((p.id = l.item_id)))
     LEFT JOIN public.customers c ON ((c.id = l.customer_id)))
     LEFT JOIN public.warehouses w ON ((w.id = l.warehouse_id)))
  GROUP BY l.customer_id, c.name, l.warehouse_id, w.name_ar, l.item_id, p.sku, p.name_ar, p.item_class;

--
-- Name: custody_detected_loss; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.custody_detected_loss WITH (security_invoker='true') AS
 WITH grain_flow AS (
         SELECT l.customer_id,
            l.warehouse_id,
            l.item_id,
            COALESCE((l.milling_document_id)::text, (l.doc_number)::text) AS operation_key,
            p.name_ar AS grain_name_ar,
            sum(l.kg_out) AS milled_kg,
            sum(l.bags_out) AS milled_bags
           FROM (public.custody_ledger l
             JOIN public.products p ON ((p.id = l.item_id)))
          WHERE ((l.entry_type = 'MILLING'::public.custody_entry_type) AND (p.item_class = 'RAW_MATERIAL'::public.item_class))
          GROUP BY l.customer_id, l.warehouse_id, l.item_id, COALESCE((l.milling_document_id)::text, (l.doc_number)::text), p.name_ar
        ), output_flow AS (
         SELECT l.customer_id,
            l.warehouse_id,
            COALESCE((l.milling_document_id)::text, (l.doc_number)::text) AS operation_key,
            sum(l.kg_in) AS produced_kg,
            sum(l.bags_in) AS produced_bags
           FROM (public.custody_ledger l
             JOIN public.products p ON ((p.id = l.item_id)))
          WHERE ((l.entry_type = 'MILLING'::public.custody_entry_type) AND (p.item_class = ANY (ARRAY['FINISHED_GOOD'::public.item_class, 'BY_PRODUCT'::public.item_class])))
          GROUP BY l.customer_id, l.warehouse_id, COALESCE((l.milling_document_id)::text, (l.doc_number)::text)
        )
 SELECT g.customer_id,
    c.name AS customer_name_ar,
    g.warehouse_id,
    w.name_ar AS warehouse_name_ar,
    g.item_id,
    g.grain_name_ar,
    g.operation_key,
    g.milled_bags,
    g.milled_kg,
    COALESCE(o.produced_bags, (0)::numeric) AS produced_bags,
    COALESCE(o.produced_kg, (0)::numeric) AS produced_kg,
    round((g.milled_kg - COALESCE(o.produced_kg, (0)::numeric)), 3) AS detected_loss_kg,
        CASE
            WHEN ((g.milled_kg > (0)::numeric) AND ((g.milled_kg - COALESCE(o.produced_kg, (0)::numeric)) > (g.milled_kg * 0.05))) THEN 'REVIEW'::text
            ELSE 'OK'::text
        END AS loss_status
   FROM (((grain_flow g
     LEFT JOIN output_flow o ON (((o.customer_id = g.customer_id) AND (o.warehouse_id = g.warehouse_id) AND (o.operation_key = g.operation_key))))
     LEFT JOIN public.customers c ON ((c.id = g.customer_id)))
     LEFT JOIN public.warehouses w ON ((w.id = g.warehouse_id)));

--
-- Name: custody_ledger custody_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.custody_ledger
    ADD CONSTRAINT custody_ledger_pkey PRIMARY KEY (id);

--
-- Name: idx_custody_created_entry; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_created_entry ON public.custody_ledger USING btree (created_at DESC, entry_type);

--
-- Name: idx_custody_customer_item; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_customer_item ON public.custody_ledger USING btree (customer_id, item_id);

--
-- Name: idx_custody_customer_wh_item; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_customer_wh_item ON public.custody_ledger USING btree (customer_id, warehouse_id, item_id);

--
-- Name: idx_custody_doc_number; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_doc_number ON public.custody_ledger USING btree (doc_number);

--
-- Name: idx_custody_entry_type; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_entry_type ON public.custody_ledger USING btree (entry_type, created_at DESC);

--
-- Name: idx_custody_invoice; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_invoice ON public.custody_ledger USING btree (service_invoice_id) WHERE (service_invoice_id IS NOT NULL);

--
-- Name: idx_custody_milling_document; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_milling_document ON public.custody_ledger USING btree (milling_document_id, created_at DESC) WHERE (milling_document_id IS NOT NULL);

--
-- Name: idx_custody_source; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_source ON public.custody_ledger USING btree (source_type, source_id) WHERE (source_id IS NOT NULL);

--
-- Name: idx_custody_warehouse; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_custody_warehouse ON public.custody_ledger USING btree (warehouse_id, created_at DESC);

--
-- Name: custody_ledger custody_capture_milling_service_estimate; Type: TRIGGER; Schema: public; Owner: supabase_admin
--

CREATE TRIGGER custody_capture_milling_service_estimate AFTER INSERT ON public.custody_ledger FOR EACH ROW WHEN (((new.entry_type = 'INTAKE'::public.custody_entry_type) AND (new.milling_document_id IS NOT NULL))) EXECUTE FUNCTION public.capture_milling_service_estimate_from_intake();

--
-- Name: custody_ledger; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.custody_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: custody_ledger custody_ledger_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY custody_ledger_read ON public.custody_ledger FOR SELECT TO authenticated USING (public.can_view_milling());

--
-- Name: custody_ledger custody_ledger_service_all; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY custody_ledger_service_all ON public.custody_ledger TO service_role USING (true) WITH CHECK (true);

--
-- Name: TABLE custody_ledger; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.custody_ledger TO service_role;

GRANT SELECT ON TABLE public.custody_ledger TO authenticated;


--
-- Name: COLUMN milling_service_documents.billing_basis; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.milling_service_documents.billing_basis IS 'P1-1: أساس التسعير — PER_BAG (أجرة الكيس × عدد الأكياس) أو PER_KG (أجرة الكيلو × الوزن).';

--
-- Name: COLUMN milling_service_documents.fee_per_unit; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.milling_service_documents.fee_per_unit IS 'P1-1: سعر الوحدة المتعاقد عليه (للكيس أو للكيلو) في هذا المستند.';

--
-- Name: COLUMN milling_service_documents.fee_quantity; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.milling_service_documents.fee_quantity IS 'P1-1: الكمية المسعّرة (عدد الأكياس أو الكيلوجرامات) التي ضُربت في fee_per_unit.';

--
-- Name: COLUMN milling_service_documents.estimated_cost_rate; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.milling_service_documents.estimated_cost_rate IS 'Snapshot of the service product cost_price per its configured base unit. Analytic estimate only; it never posts to the ledger.';

--
-- Name: COLUMN milling_service_documents.estimated_cost_amount; Type: COMMENT; Schema: public; Owner: supabase_admin
--

COMMENT ON COLUMN public.milling_service_documents.estimated_cost_amount IS 'Estimated cost snapshot for this customer service document; actual service expenses remain ordinary expenses.';

--
-- Name: custody_service_money; Type: VIEW; Schema: public; Owner: supabase_admin
--

CREATE VIEW public.custody_service_money WITH (security_invoker='true') AS
 SELECT d.id AS custody_entry_id,
    d.customer_id,
    c.name AS customer_name_ar,
    d.document_number AS doc_number,
    d.created_at,
    si.id AS invoice_id,
    si.invoice_number,
    si.status,
    si.subtotal,
    si.tax,
    si.discount,
    si.total,
    si.paid,
    round((si.total - si.paid), 2) AS outstanding
   FROM ((public.milling_service_documents d
     JOIN public.sales_invoices si ON ((si.id = d.sales_invoice_id)))
     LEFT JOIN public.customers c ON ((c.id = d.customer_id)))
UNION ALL
 SELECT l.id AS custody_entry_id,
    l.customer_id,
    c.name AS customer_name_ar,
    l.doc_number,
    l.created_at,
    si.id AS invoice_id,
    si.invoice_number,
    si.status,
    si.subtotal,
    si.tax,
    si.discount,
    si.total,
    si.paid,
    round((si.total - si.paid), 2) AS outstanding
   FROM ((public.custody_ledger l
     JOIN public.sales_invoices si ON ((si.id = l.service_invoice_id)))
     LEFT JOIN public.customers c ON ((c.id = l.customer_id)))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.milling_service_documents d
          WHERE (d.sales_invoice_id = l.service_invoice_id))));

--
-- Name: milling_service_documents milling_service_documents_invoice_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.milling_service_documents
    ADD CONSTRAINT milling_service_documents_invoice_key UNIQUE (sales_invoice_id);

--
-- Name: milling_service_documents milling_service_documents_number_key; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.milling_service_documents
    ADD CONSTRAINT milling_service_documents_number_key UNIQUE (document_number);

--
-- Name: milling_service_documents milling_service_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: supabase_admin
--

ALTER TABLE ONLY public.milling_service_documents
    ADD CONSTRAINT milling_service_documents_pkey PRIMARY KEY (id);

--
-- Name: idx_milling_service_documents_customer; Type: INDEX; Schema: public; Owner: supabase_admin
--

CREATE INDEX idx_milling_service_documents_customer ON public.milling_service_documents USING btree (customer_id, received_at DESC);

--
-- Name: milling_service_documents; Type: ROW SECURITY; Schema: public; Owner: supabase_admin
--

ALTER TABLE public.milling_service_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: milling_service_documents milling_service_documents_read; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY milling_service_documents_read ON public.milling_service_documents FOR SELECT TO authenticated USING (public.can_view_milling());

--
-- Name: milling_service_documents milling_service_documents_service_all; Type: POLICY; Schema: public; Owner: supabase_admin
--

CREATE POLICY milling_service_documents_service_all ON public.milling_service_documents TO service_role USING (true) WITH CHECK (true);

--
-- Name: TABLE milling_service_documents; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.milling_service_documents TO service_role;

GRANT SELECT ON TABLE public.milling_service_documents TO authenticated;


--
-- Name: SEQUENCE milling_delivery_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT USAGE ON SEQUENCE public.milling_delivery_seq TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.milling_delivery_seq TO authenticated;


--
-- Name: SEQUENCE milling_document_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT USAGE ON SEQUENCE public.milling_document_seq TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.milling_document_seq TO authenticated;


--
-- Name: SEQUENCE milling_intake_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT USAGE ON SEQUENCE public.milling_intake_seq TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.milling_intake_seq TO authenticated;


--
-- Name: TABLE milling_margin_report; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.milling_margin_report TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.milling_margin_report TO service_role;

--
-- Name: fn_document_numbering_sequence_name(text); Type: FUNCTION; Schema: public; Owner: supabase_admin
--

CREATE FUNCTION public.fn_document_numbering_sequence_name(p_document_type text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE p_document_type
    WHEN 'sales_invoice'      THEN 'public.sales_invoice_seq'
    WHEN 'purchase_invoice'   THEN 'public.purchase_invoice_seq'
    WHEN 'sales_return'       THEN 'public.sales_return_seq'
    WHEN 'purchase_return'    THEN 'public.purchase_return_seq'
    WHEN 'stock_transfer'     THEN 'public.stock_transfer_seq'
    WHEN 'expense'            THEN 'public.expense_reference_seq'
    WHEN 'quotation'          THEN 'public.quotation_seq'
    WHEN 'purchase_order'     THEN 'public.purchase_order_seq'
    WHEN 'goods_receipt'      THEN 'public.goods_receipt_seq'
    WHEN 'sales_order'        THEN 'public.sales_order_seq'
    WHEN 'customer_payment'   THEN 'public.customer_payment_seq'
    WHEN 'supplier_payment'   THEN 'public.supplier_payment_seq'
    WHEN 'stock_adjustment'   THEN 'public.stock_adjustment_seq'
    WHEN 'milling_intake'     THEN 'public.milling_intake_seq'
    WHEN 'milling_service'    THEN 'public.milling_service_seq'
    WHEN 'journal_entry'      THEN 'public.journal_entry_seq'
    WHEN 'customer_receipt'   THEN 'public.customer_receipt_seq'
    WHEN 'supplier_voucher'   THEN 'public.supplier_voucher_seq'
    WHEN 'custody_receipt'    THEN 'public.custody_receipt_seq'
    WHEN 'production_order'   THEN 'public.production_order_seq'
    ELSE NULL
  END;
$$;


--
-- Name: SEQUENCE milling_service_seq; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT USAGE ON SEQUENCE public.milling_service_seq TO service_role;

GRANT SELECT,USAGE ON SEQUENCE public.milling_service_seq TO authenticated;


--
-- Name: TABLE custody_balances; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.custody_balances TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.custody_balances TO service_role;


--
-- Name: TABLE custody_customer_statement; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.custody_customer_statement TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.custody_customer_statement TO service_role;


--
-- Name: TABLE custody_detected_loss; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.custody_detected_loss TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.custody_detected_loss TO service_role;


--
-- Name: TABLE custody_service_money; Type: ACL; Schema: public; Owner: supabase_admin
--

GRANT SELECT ON TABLE public.custody_service_money TO authenticated;

GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.custody_service_money TO service_role;


--
-- Name: FUNCTION fn_document_numbering_sequence_name(p_document_type text); Type: ACL; Schema: public; Owner: supabase_admin
--

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(p_document_type text) FROM PUBLIC;

GRANT ALL ON FUNCTION public.fn_document_numbering_sequence_name(p_document_type text) TO service_role;
