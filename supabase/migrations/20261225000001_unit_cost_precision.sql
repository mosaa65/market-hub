BEGIN;

CREATE TEMP TABLE unit_cost_precision_view_backup ON COMMIT DROP AS
SELECT c.relname,
       pg_get_viewdef(c.oid, true) AS definition,
       c.reloptions,
       pg_get_userbyid(c.relowner) AS owner_name,
       obj_description(c.oid, 'pg_class') AS comment,
       c.relacl
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relkind = 'v'
   AND c.relname = ANY (ARRAY[
     'stock_positions', 'company_stock_positions', 'customer_owned_positions',
     'item_valuation', 'standard_cost_readiness', 'inventory_valuation',
     'milling_inventory_report', 'inventory_low_stock', 'sales_register',
     'service_revenue', 'purchase_register', 'milling_margin_report'
   ]);

UPDATE unit_cost_precision_view_backup
   SET definition = replace(definition, ', 4)', ', 6)')
 WHERE relname IN ('item_valuation', 'standard_cost_readiness', 'milling_margin_report');

DO $$
DECLARE
  v_name text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'service_revenue', 'inventory_low_stock', 'milling_inventory_report',
    'inventory_valuation', 'company_stock_positions', 'customer_owned_positions',
    'standard_cost_readiness', 'item_valuation', 'stock_positions',
    'sales_register', 'purchase_register', 'milling_margin_report'
  ] LOOP
    IF EXISTS (SELECT 1 FROM unit_cost_precision_view_backup WHERE relname = v_name) THEN
      EXECUTE format('DROP VIEW public.%I', v_name);
    END IF;
  END LOOP;
END;
$$;

ALTER TABLE public.company_items
  ALTER COLUMN default_cost TYPE numeric(18,6) USING default_cost::numeric,
  ALTER COLUMN default_sale_price TYPE numeric(18,6) USING default_sale_price::numeric;

-- products_sync_base_uom_update يعلق على cost_price/sale_price (AFTER UPDATE OF …)
-- فلا يمكن تغيير نوع العمودين قبل إسقاط المُشغّل وإعادة إنشائه (SQLSTATE 0A000).
-- PostgreSQL يفحص الاعتماد حتى مع DISABLE TRIGGER، لذا الإسقاط الفعلي هو الحل.
DROP TRIGGER IF EXISTS products_sync_base_uom_update ON public.products;

ALTER TABLE public.products
  ALTER COLUMN cost_price TYPE numeric(18,6) USING cost_price::numeric,
  ALTER COLUMN sale_price TYPE numeric(18,6) USING sale_price::numeric,
  ALTER COLUMN standard_cost TYPE numeric(18,6) USING standard_cost::numeric;

-- إعادة إنشاء المُشغّل بنفس التعريف بعد تغيير أنواع الأعمدة
CREATE TRIGGER products_sync_base_uom_update AFTER UPDATE OF unit_id, base_uom_id, sales_uom_id, purchase_uom_id, sale_price, cost_price, barcode, is_sellable, is_purchasable ON public.products FOR EACH ROW EXECUTE FUNCTION public.sync_product_base_uom();

ALTER TABLE public.product_uom_prices
  ALTER COLUMN sale_price TYPE numeric(18,6) USING sale_price::numeric,
  ALTER COLUMN purchase_price TYPE numeric(18,6) USING purchase_price::numeric;

ALTER TABLE public.sales_invoice_items
  ALTER COLUMN unit_price TYPE numeric(18,6) USING unit_price::numeric,
  ALTER COLUMN entered_unit_price TYPE numeric(18,6) USING entered_unit_price::numeric;
ALTER TABLE public.sales_return_items
  ALTER COLUMN unit_price TYPE numeric(18,6) USING unit_price::numeric,
  ALTER COLUMN entered_unit_price TYPE numeric(18,6) USING entered_unit_price::numeric;
ALTER TABLE public.ad_hoc_service_lines
  ALTER COLUMN unit_price TYPE numeric(18,6) USING unit_price::numeric;

ALTER TABLE public.purchase_invoice_items
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric,
  ALTER COLUMN entered_unit_cost TYPE numeric(18,6) USING entered_unit_cost::numeric;
ALTER TABLE public.purchase_return_items
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric,
  ALTER COLUMN entered_unit_cost TYPE numeric(18,6) USING entered_unit_cost::numeric;

-- trg_sync_product_cost_price يعلق على total_value/quantity — إسقاط وإعادة إنشاء حول تغيير النوع.
DROP TRIGGER IF EXISTS trg_sync_product_cost_price ON public.item_cost_layers;

ALTER TABLE public.item_cost_layers
  ALTER COLUMN total_value TYPE numeric(28,9) USING total_value::numeric,
  ALTER COLUMN last_unit_cost TYPE numeric(18,6) USING last_unit_cost::numeric;

CREATE TRIGGER trg_sync_product_cost_price
AFTER INSERT OR UPDATE OF quantity, total_value OR DELETE ON public.item_cost_layers
FOR EACH ROW
EXECUTE FUNCTION public.sync_product_cost_price_from_layer();
ALTER TABLE public.item_cost_transactions
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric,
  ALTER COLUMN value TYPE numeric(28,9) USING value::numeric,
  ALTER COLUMN value_before TYPE numeric(28,9) USING value_before::numeric,
  ALTER COLUMN value_after TYPE numeric(28,9) USING value_after::numeric;

ALTER TABLE public.stock_movements
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric;
ALTER TABLE public.stock_adjustment_items
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric;
ALTER TABLE public.stock_opening_items
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric;
ALTER TABLE public.opening_balance_lines
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric;

ALTER TABLE public.production_order_materials
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric;
ALTER TABLE public.production_order_outputs
  ALTER COLUMN unit_cost TYPE numeric(18,6) USING unit_cost::numeric,
  ALTER COLUMN allocation_value_per_base TYPE numeric(24,9) USING allocation_value_per_base::numeric;
ALTER TABLE public.milling_operation_costs
  ALTER COLUMN diesel_unit_cost TYPE numeric(18,6) USING diesel_unit_cost::numeric;
ALTER TABLE public.company_settings
  ALTER COLUMN milling_direct_labor_default TYPE numeric(18,6) USING milling_direct_labor_default::numeric,
  ALTER COLUMN production_direct_labor_default TYPE numeric(18,6) USING production_direct_labor_default::numeric;

DO $$
DECLARE
  v_name text;
  v_view record;
  v_grant record;
  v_options text;
  v_grantee text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY[
    'stock_positions', 'company_stock_positions', 'customer_owned_positions',
    'item_valuation', 'standard_cost_readiness', 'inventory_valuation',
    'milling_inventory_report', 'inventory_low_stock', 'sales_register',
    'service_revenue', 'purchase_register', 'milling_margin_report'
  ] LOOP
    SELECT * INTO v_view
      FROM unit_cost_precision_view_backup
     WHERE relname = v_name;
    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    v_options := CASE WHEN cardinality(v_view.reloptions) > 0
                      THEN format(' WITH (%s)', array_to_string(v_view.reloptions, ', '))
                      ELSE '' END;
    EXECUTE format('CREATE VIEW public.%I%s AS %s', v_name, v_options, v_view.definition);
    EXECUTE format('ALTER VIEW public.%I OWNER TO %I', v_name, v_view.owner_name);

    IF v_view.comment IS NOT NULL THEN
      EXECUTE format('COMMENT ON VIEW public.%I IS %L', v_name, v_view.comment);
    END IF;

    IF v_view.relacl IS NOT NULL THEN
      FOR v_grant IN SELECT * FROM aclexplode(v_view.relacl) LOOP
        v_grantee := CASE WHEN v_grant.grantee = 0
                          THEN 'PUBLIC'
                          ELSE quote_ident(pg_get_userbyid(v_grant.grantee)) END;
        EXECUTE format(
          'GRANT %s ON public.%I TO %s%s',
          v_grant.privilege_type,
          v_name,
          v_grantee,
          CASE WHEN v_grant.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END
        );
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

UPDATE public.products p
   SET cost_price = round(c.total_value / c.quantity, 6),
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
    SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 6) ELSE NULL END
      INTO v_avg_cost
      FROM public.item_cost_layers
     WHERE product_id = OLD.product_id AND owner_type = 'COMPANY';

    IF v_avg_cost IS NOT NULL AND v_avg_cost > 0 THEN
      UPDATE public.products SET cost_price = v_avg_cost, updated_at = now() WHERE id = OLD.product_id;
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.owner_type = 'COMPANY' THEN
    SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 6) ELSE NULL END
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
              THEN round(sum(cl.total_value) / sum(cl.quantity), 6)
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