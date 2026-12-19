-- رفع دقة أسعار وتكاليف الوحدة من 6 إلى 9 منازل عشرية.
--
-- السبب: الصنف الذي وحدة أساسه صغيرة جدًا (مل، غرام، سم) وسعره يُحدَّد من عبوة كبيرة
-- (علبة 1000 لتر = 1,000,000 مل بسعر 2000) يحتاج سعر وحدة أساس بكسور دقيقة؛ التقريب
-- لـ 6 منازل يُضيّع الفرق عند الضرب في الكميات الكبيرة ويُحدث فروقات تكلفة في حركة المخزون.
--
-- النطاق: أسعار/تكاليف «الوحدة» فقط (numeric(24,9)). الكميات والإجماليات النقدية لا تتغير.
-- قيم التقييم (total_value/value…) كانت أصلًا numeric(28,9).
--
-- الأعمدة تُغيَّر بنوعها، لذلك تُحفظ تعريفات كل العروض (views) التي تعتمد عليها — بشكل
-- تكراري لعروض العروض — ومُشغّلات UPDATE OF المرتبطة بها، ثم تُسقط وتُعاد كما كانت
-- مع الملكية والتعليقات والصلاحيات.

BEGIN;

CREATE TEMP TABLE nine_dp_targets (tbl text, col text) ON COMMIT DROP;
INSERT INTO nine_dp_targets (tbl, col) VALUES
  ('company_items', 'default_cost'),
  ('company_items', 'default_sale_price'),
  ('products', 'cost_price'),
  ('products', 'sale_price'),
  ('products', 'standard_cost'),
  ('product_uom_prices', 'sale_price'),
  ('product_uom_prices', 'purchase_price'),
  ('sales_invoice_items', 'unit_price'),
  ('sales_invoice_items', 'entered_unit_price'),
  ('sales_invoice_items', 'base_unit_price'),
  ('sales_return_items', 'unit_price'),
  ('sales_return_items', 'entered_unit_price'),
  ('ad_hoc_service_lines', 'unit_price'),
  ('purchase_invoice_items', 'unit_cost'),
  ('purchase_invoice_items', 'entered_unit_cost'),
  ('purchase_invoice_items', 'base_unit_cost'),
  ('purchase_invoice_items', 'effective_unit_cost'),
  ('purchase_return_items', 'unit_cost'),
  ('purchase_return_items', 'entered_unit_cost'),
  ('item_cost_layers', 'last_unit_cost'),
  ('item_cost_transactions', 'unit_cost'),
  ('stock_movements', 'unit_cost'),
  ('stock_adjustment_items', 'unit_cost'),
  ('stock_opening_items', 'unit_cost'),
  ('opening_balance_lines', 'unit_cost'),
  ('production_order_materials', 'unit_cost'),
  ('production_order_outputs', 'unit_cost'),
  ('milling_operation_costs', 'diesel_unit_cost');

-- الأعمدة الموجودة فعلًا فقط (بعض الأعمدة اختيارية بحسب الوحدات المفعّلة).
CREATE TEMP TABLE nine_dp_columns ON COMMIT DROP AS
SELECT c.oid AS rel_oid, c.relname AS tbl, a.attnum, a.attname AS col
  FROM nine_dp_targets t
  JOIN pg_class c ON c.relname = t.tbl AND c.relkind IN ('r', 'p')
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = t.col AND NOT a.attisdropped;

-- كل العروض المعتمدة على هذه الأعمدة، وما يعتمد عليها من عروض، مع عمق الاعتماد.
CREATE TEMP TABLE nine_dp_views ON COMMIT DROP AS
WITH RECURSIVE deps(view_oid, depth) AS (
  SELECT DISTINCT r.ev_class, 1
    FROM pg_depend d
    JOIN pg_rewrite r ON r.oid = d.objid
    JOIN nine_dp_columns tc ON tc.rel_oid = d.refobjid AND tc.attnum = d.refobjsubid
   WHERE d.classid = 'pg_rewrite'::regclass
     AND d.refclassid = 'pg_class'::regclass
     AND r.ev_class <> d.refobjid
  UNION
  SELECT r.ev_class, deps.depth + 1
    FROM deps
    JOIN pg_depend d ON d.refobjid = deps.view_oid
                    AND d.classid = 'pg_rewrite'::regclass
                    AND d.refclassid = 'pg_class'::regclass
    JOIN pg_rewrite r ON r.oid = d.objid
   WHERE r.ev_class <> deps.view_oid
     AND deps.depth < 20
)
SELECT c.oid AS view_oid,
       c.relname,
       c.relkind,
       max(deps.depth) AS depth,
       pg_get_viewdef(c.oid, true) AS definition,
       c.reloptions,
       pg_get_userbyid(c.relowner) AS owner_name,
       obj_description(c.oid, 'pg_class') AS comment,
       c.relacl
  FROM deps
  JOIN pg_class c ON c.oid = deps.view_oid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
 GROUP BY c.oid, c.relname, c.relkind, c.reloptions, c.relowner, c.relacl;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM nine_dp_views WHERE relkind <> 'v') THEN
    RAISE EXCEPTION 'unit price precision: a materialized view depends on a target column (%)',
      (SELECT string_agg(relname, ', ') FROM nine_dp_views WHERE relkind <> 'v');
  END IF;
END;
$$;

-- نفس تقريب العروض الذي رفعه ترحيل 20261225000001 من 4 إلى 6 يرتفع الآن إلى 9.
UPDATE nine_dp_views
   SET definition = replace(definition, ', 6)', ', 9)')
 WHERE relname IN ('item_valuation', 'standard_cost_readiness', 'milling_margin_report');

-- مُشغّلات UPDATE OF المعلّقة على هذه الأعمدة تمنع تغيير النوع (SQLSTATE 0A000).
CREATE TEMP TABLE nine_dp_triggers ON COMMIT DROP AS
SELECT DISTINCT tg.tgname, c.relname, pg_get_triggerdef(tg.oid) AS definition, tg.tgenabled
  FROM pg_trigger tg
  JOIN pg_class c ON c.oid = tg.tgrelid
  JOIN nine_dp_columns tc ON tc.rel_oid = tg.tgrelid AND tc.attnum = ANY (tg.tgattr::int2[])
 WHERE NOT tg.tgisinternal;

DO $$
DECLARE
  v record;
BEGIN
  FOR v IN SELECT * FROM nine_dp_views ORDER BY depth DESC LOOP
    EXECUTE format('DROP VIEW IF EXISTS public.%I', v.relname);
  END LOOP;

  FOR v IN SELECT * FROM nine_dp_triggers LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', v.tgname, v.relname);
  END LOOP;

  FOR v IN SELECT * FROM nine_dp_columns LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN %I TYPE numeric(24,9) USING %I::numeric',
      v.tbl, v.col, v.col
    );
  END LOOP;

  FOR v IN SELECT * FROM nine_dp_triggers LOOP
    EXECUTE v.definition;
    IF v.tgenabled = 'D' THEN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER %I', v.relname, v.tgname);
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  v_view record;
  v_grant record;
  v_options text;
  v_grantee text;
BEGIN
  FOR v_view IN SELECT * FROM nine_dp_views ORDER BY depth ASC LOOP
    v_options := CASE WHEN cardinality(v_view.reloptions) > 0
                      THEN format(' WITH (%s)', array_to_string(v_view.reloptions, ', '))
                      ELSE '' END;
    EXECUTE format('CREATE VIEW public.%I%s AS %s', v_view.relname, v_options, v_view.definition);
    EXECUTE format('ALTER VIEW public.%I OWNER TO %I', v_view.relname, v_view.owner_name);

    IF v_view.comment IS NOT NULL THEN
      EXECUTE format('COMMENT ON VIEW public.%I IS %L', v_view.relname, v_view.comment);
    END IF;

    IF v_view.relacl IS NOT NULL THEN
      FOR v_grant IN SELECT * FROM aclexplode(v_view.relacl) LOOP
        v_grantee := CASE WHEN v_grant.grantee = 0
                          THEN 'PUBLIC'
                          ELSE quote_ident(pg_get_userbyid(v_grant.grantee)) END;
        EXECUTE format(
          'GRANT %s ON public.%I TO %s%s',
          v_grant.privilege_type,
          v_view.relname,
          v_grantee,
          CASE WHEN v_grant.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
        );
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

-- متوسط التكلفة المحفوظ على الصنف يُعاد حسابه بالدقة الجديدة.
UPDATE public.products p
   SET cost_price = round(c.total_value / c.quantity, 9),
       updated_at = now()
  FROM (
    SELECT product_id, sum(quantity) AS quantity, sum(total_value) AS total_value
      FROM public.item_cost_layers
     WHERE owner_type = 'COMPANY'
     GROUP BY product_id
    HAVING sum(quantity) > 0
  ) c
 WHERE p.id = c.product_id;

CREATE OR REPLACE FUNCTION public.sync_product_cost_price_from_layer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_avg_cost numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 9) ELSE NULL END
      INTO v_avg_cost
      FROM public.item_cost_layers
     WHERE product_id = OLD.product_id AND owner_type = 'COMPANY';

    IF v_avg_cost IS NOT NULL AND v_avg_cost > 0 THEN
      UPDATE public.products SET cost_price = v_avg_cost, updated_at = now() WHERE id = OLD.product_id;
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.owner_type = 'COMPANY' THEN
    SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 9) ELSE NULL END
      INTO v_avg_cost
      FROM public.item_cost_layers
     WHERE product_id = NEW.product_id AND owner_type = 'COMPANY';

    IF v_avg_cost IS NOT NULL AND v_avg_cost > 0 THEN
      UPDATE public.products SET cost_price = v_avg_cost, updated_at = now() WHERE id = NEW.product_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_unit_cost(
  p_product_id uuid,
  p_warehouse_id uuid DEFAULT NULL::uuid,
  p_as_of timestamp with time zone DEFAULT NULL::timestamp with time zone
) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_method public.costing_method := public.company_costing_method();
  v_layer record;
  v_cat numeric;
  v_standard numeric;
BEGIN
  IF p_product_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF v_method = 'STANDARD' THEN
    SELECT p.standard_cost INTO v_standard
      FROM public.products p WHERE p.id = p_product_id;
    IF v_standard IS NOT NULL THEN
      RETURN v_standard;
    END IF;
  END IF;

  SELECT sum(cl.quantity) AS qty,
         sum(cl.total_value) AS val,
         CASE WHEN sum(cl.quantity) <> 0
              THEN round(sum(cl.total_value) / sum(cl.quantity), 9)
              ELSE 0 END AS avg_cost,
         bool_or(cl.valuation_method = 'STANDARD') AS any_standard
    INTO v_layer
    FROM public.item_cost_layers cl
   WHERE cl.product_id = p_product_id
     AND cl.owner_type = 'COMPANY'::public.owner_type
     AND (p_warehouse_id IS NULL OR cl.warehouse_id = p_warehouse_id)
     AND (p_as_of IS NULL OR cl.updated_at <= p_as_of);

  IF v_layer.qty IS NOT NULL AND v_layer.qty <> 0 AND NOT v_layer.any_standard THEN
    RETURN v_layer.avg_cost;
  END IF;

  SELECT p.cost_price INTO v_cat FROM public.products p WHERE p.id = p_product_id;
  RETURN coalesce(v_cat, 0);
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
