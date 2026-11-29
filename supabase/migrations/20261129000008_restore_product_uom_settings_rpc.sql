BEGIN;

CREATE OR REPLACE FUNCTION public.save_product_uom_settings(
  _product_id uuid,
  _units jsonb,
  _barcodes jsonb DEFAULT '[]'::jsonb,
  _company_id integer DEFAULT 1
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_row jsonb;
  v_barcode jsonb;
  v_unit_id uuid;
  v_product_uom_id uuid;
  v_existing_base uuid;
  v_new_base uuid;
  v_sales_unit uuid;
  v_purchase_unit uuid;
  v_count integer;
  v_distinct_units integer;
  v_base_count integer;
  v_sales_defaults integer;
  v_purchase_defaults integer;
  v_product_sellable boolean;
  v_product_purchasable boolean;
  v_factor numeric;
  v_basis text;
  v_conversion_note text;
  v_base_dimension text;
  v_base_reference_factor numeric;
  v_unit_dimension text;
  v_unit_reference_factor numeric;
  v_expected_factor numeric;
  v_increment numeric;
  v_can_sell boolean;
  v_can_purchase boolean;
  v_default_sale boolean;
  v_default_purchase boolean;
  v_is_base boolean;
  v_sale_price numeric;
  v_purchase_price numeric;
  v_code text;
  v_primary boolean;
BEGIN
  IF v_user IS NULL OR NOT (
    public.has_role(v_user, 'owner') OR public.has_role(v_user, 'manager')
  ) THEN
    RAISE EXCEPTION 'Only an owner or manager can change item units and prices'
      USING ERRCODE = '42501';
  END IF;
  IF _company_id IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'This database currently has one active company context'
      USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.company_settings cs WHERE cs.id = _company_id) THEN
    RAISE EXCEPTION 'Company settings must be initialized before saving item prices'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(jsonb_typeof(_units), '') <> 'array'
     OR coalesce(jsonb_typeof(_barcodes), '') <> 'array' THEN
    RAISE EXCEPTION 'Units and barcodes must be JSON arrays' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(p.base_uom_id, p.unit_id), p.is_sellable, p.is_purchasable
    INTO v_existing_base, v_product_sellable, v_product_purchasable
    FROM public.products p WHERE p.id = _product_id AND p.is_active
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item % is not available', _product_id; END IF;

  SELECT count(*)::integer,
         count(DISTINCT x.value ->> 'unit_id')::integer,
         count(*) FILTER (WHERE coalesce((x.value ->> 'is_base')::boolean, false))::integer,
         count(*) FILTER (WHERE coalesce((x.value ->> 'default_sale')::boolean, false))::integer,
         count(*) FILTER (WHERE coalesce((x.value ->> 'default_purchase')::boolean, false))::integer
    INTO v_count, v_distinct_units, v_base_count, v_sales_defaults, v_purchase_defaults
    FROM jsonb_array_elements(_units) AS x(value);
  IF v_count = 0 OR v_distinct_units <> v_count OR v_base_count <> 1
     OR v_sales_defaults > 1 OR v_purchase_defaults > 1 THEN
    RAISE EXCEPTION 'Configure one base unit and at most one default per transaction direction'
      USING ERRCODE = '22023';
  END IF;
  IF v_product_sellable AND v_sales_defaults <> 1 THEN
    RAISE EXCEPTION 'A sellable item requires one default sales unit' USING ERRCODE = '22023';
  END IF;
  IF NOT v_product_sellable AND v_sales_defaults <> 0 THEN
    RAISE EXCEPTION 'A non-sellable item cannot have a default sales unit' USING ERRCODE = '22023';
  END IF;
  IF v_product_purchasable AND v_purchase_defaults <> 1 THEN
    RAISE EXCEPTION 'A purchasable item requires one default purchase unit' USING ERRCODE = '22023';
  END IF;
  IF NOT v_product_purchasable AND v_purchase_defaults <> 0 THEN
    RAISE EXCEPTION 'A non-purchasable item cannot have a default purchase unit' USING ERRCODE = '22023';
  END IF;

  SELECT nullif(value ->> 'unit_id', '')::uuid
    INTO v_new_base
    FROM jsonb_array_elements(_units) AS j(value)
   WHERE coalesce((value ->> 'is_base')::boolean, false)
   LIMIT 1;
  SELECT u.dimension_code, u.factor_to_reference
    INTO v_base_dimension, v_base_reference_factor
    FROM public.units u WHERE u.id = v_new_base;
  IF NOT FOUND THEN RAISE EXCEPTION 'Base unit does not exist' USING ERRCODE = '22023'; END IF;

  UPDATE public.product_uoms
     SET is_base = false, is_default_sale = false, is_default_purchase = false,
         is_active = false, can_sell = false, can_purchase = false,
         updated_at = now()
   WHERE product_id = _product_id;

  FOR v_row IN SELECT value FROM jsonb_array_elements(_units) AS j(value)
  LOOP
    v_unit_id := nullif(v_row ->> 'unit_id', '')::uuid;
    v_factor := (v_row ->> 'factor_to_base')::numeric;
    v_basis := coalesce(nullif(v_row ->> 'conversion_basis', ''), 'STANDARD');
    v_conversion_note := nullif(btrim(coalesce(v_row ->> 'conversion_note', '')), '');
    v_increment := nullif(v_row ->> 'quantity_increment', '')::numeric;
    v_can_sell := coalesce((v_row ->> 'can_sell')::boolean, false);
    v_can_purchase := coalesce((v_row ->> 'can_purchase')::boolean, false);
    v_default_sale := coalesce((v_row ->> 'default_sale')::boolean, false);
    v_default_purchase := coalesce((v_row ->> 'default_purchase')::boolean, false);
    v_is_base := coalesce((v_row ->> 'is_base')::boolean, false);
    v_sale_price := nullif(v_row ->> 'sale_price', '')::numeric;
    v_purchase_price := nullif(v_row ->> 'purchase_price', '')::numeric;

    SELECT u.dimension_code INTO v_unit_dimension
      FROM public.units u WHERE u.id = v_unit_id;
    IF v_increment IS NULL THEN
      v_increment := CASE WHEN v_unit_dimension IN ('COUNT', 'PACKAGING') THEN 1 ELSE 0.001 END;
    END IF;
    IF v_unit_id IS NULL OR v_factor IS NULL OR v_factor <= 0
       OR v_increment IS NULL OR v_increment <= 0
       OR v_factor <> round(v_factor, 12)
       OR v_increment <> round(v_increment, 6)
       OR (v_sale_price IS NOT NULL AND v_sale_price <> round(v_sale_price, 4))
       OR (v_purchase_price IS NOT NULL AND v_purchase_price <> round(v_purchase_price, 4)) THEN
      RAISE EXCEPTION 'Every item unit needs a unit, positive factor, and positive quantity step'
        USING ERRCODE = '22023';
    END IF;
    IF v_factor * v_increment <> round(v_factor * v_increment, 3) THEN
      RAISE EXCEPTION
        'This unit step does not convert exactly to the current 0.001 base-stock precision; increase the step or choose a finer base unit'
        USING ERRCODE = '22023';
    END IF;
    IF v_is_base AND (v_factor <> 1 OR v_basis <> 'STANDARD' OR v_conversion_note IS NOT NULL) THEN
      RAISE EXCEPTION 'The base unit conversion factor must equal 1' USING ERRCODE = '22023';
    END IF;
    IF v_is_base THEN
      v_sale_price := NULL;
      v_purchase_price := NULL;
    END IF;
    IF v_default_sale AND NOT v_can_sell OR v_default_purchase AND NOT v_can_purchase THEN
      RAISE EXCEPTION 'Default unit must be enabled for its transaction direction'
        USING ERRCODE = '22023';
    END IF;
    IF (v_default_sale OR v_can_sell) AND NOT v_product_sellable THEN
      RAISE EXCEPTION 'The item is not enabled for sales' USING ERRCODE = '22023';
    END IF;
    IF (v_default_purchase OR v_can_purchase) AND NOT v_product_purchasable THEN
      RAISE EXCEPTION 'The item is not enabled for purchasing' USING ERRCODE = '22023';
    END IF;
    SELECT u.dimension_code, u.factor_to_reference
      INTO v_unit_dimension, v_unit_reference_factor
      FROM public.units u WHERE u.id = v_unit_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unit % does not exist', v_unit_id USING ERRCODE = '22023'; END IF;

    IF NOT v_is_base THEN
      IF v_unit_dimension = v_base_dimension
         AND v_unit_reference_factor IS NOT NULL
         AND v_base_reference_factor IS NOT NULL THEN
        v_expected_factor := round(v_unit_reference_factor / v_base_reference_factor, 12);
        IF v_factor <> v_expected_factor OR v_basis <> 'STANDARD' OR v_conversion_note IS NOT NULL THEN
          RAISE EXCEPTION 'Standard unit conversion is %, not %', v_expected_factor, v_factor
            USING ERRCODE = '22023';
        END IF;
      ELSIF v_unit_dimension = 'PACKAGING' OR v_base_dimension = 'PACKAGING' THEN
        IF v_basis <> 'FIXED_PACKAGE' OR v_conversion_note IS NULL THEN
          RAISE EXCEPTION 'Packaging conversions require a fixed content factor and a note describing the package contents'
            USING ERRCODE = '22023';
        END IF;
      ELSIF v_unit_dimension = 'CUSTOM' OR v_base_dimension = 'CUSTOM' THEN
        IF v_basis <> 'ITEM_SPECIFIC' OR v_conversion_note IS NULL THEN
          RAISE EXCEPTION 'Custom unit conversions require an item-specific explanation'
            USING ERRCODE = '22023';
        END IF;
      ELSE
        RAISE EXCEPTION 'Cannot convert between % and % without a dedicated measurement model',
          v_unit_dimension, v_base_dimension USING ERRCODE = '22023';
      END IF;
    END IF;

    IF v_is_base THEN
      v_new_base := v_unit_id;
      IF v_existing_base IS DISTINCT FROM v_new_base
         AND public.item_has_stock_history(_product_id) THEN
        RAISE EXCEPTION 'Base unit cannot change after item stock history exists; use an approved stock conversion document'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1
        FROM public.product_uoms old
        LEFT JOIN public.sales_invoice_items si
          ON si.product_id = old.product_id AND si.uom_id = old.unit_id
        LEFT JOIN public.purchase_invoice_items pi
          ON pi.product_id = old.product_id AND pi.uom_id = old.unit_id
       WHERE old.product_id = _product_id AND old.unit_id = v_unit_id
         AND old.factor_to_base <> v_factor
         AND ((si.id IS NOT NULL AND si.uom_conversion_factor IS NULL)
           OR (pi.id IS NOT NULL AND pi.uom_conversion_factor IS NULL))
    ) THEN
      RAISE EXCEPTION 'Cannot change the conversion of a unit used by an invoice without a saved conversion snapshot'
        USING ERRCODE = 'check_violation';
    END IF;

    INSERT INTO public.product_uoms (
      product_id, unit_id, factor_to_base, conversion_basis, conversion_note, quantity_increment,
      can_purchase, can_sell, is_default_purchase, is_default_sale,
      is_base, is_active, updated_at
    ) VALUES (
      _product_id, v_unit_id, v_factor, v_basis, v_conversion_note, v_increment,
      v_can_purchase, v_can_sell, v_default_purchase, v_default_sale,
      v_is_base, true, now()
    )
    ON CONFLICT (product_id, unit_id) DO UPDATE SET
      factor_to_base = EXCLUDED.factor_to_base,
      conversion_basis = EXCLUDED.conversion_basis,
      conversion_note = EXCLUDED.conversion_note,
      quantity_increment = EXCLUDED.quantity_increment,
      can_purchase = EXCLUDED.can_purchase,
      can_sell = EXCLUDED.can_sell,
      is_default_purchase = EXCLUDED.is_default_purchase,
      is_default_sale = EXCLUDED.is_default_sale,
      is_base = EXCLUDED.is_base,
      is_active = true,
      updated_at = now()
    RETURNING id INTO v_product_uom_id;

    INSERT INTO public.product_uom_prices (
      company_id, product_id, product_uom_id, sale_price, purchase_price,
      updated_by, updated_at
    ) VALUES (
      _company_id, _product_id, v_product_uom_id, v_sale_price, v_purchase_price,
      v_user, now()
    )
    ON CONFLICT (company_id, product_uom_id) DO UPDATE SET
      sale_price = EXCLUDED.sale_price,
      purchase_price = EXCLUDED.purchase_price,
      updated_by = EXCLUDED.updated_by,
      updated_at = now();

    IF v_default_sale THEN v_sales_unit := v_unit_id; END IF;
    IF v_default_purchase THEN v_purchase_unit := v_unit_id; END IF;
  END LOOP;

  UPDATE public.product_uom_barcodes
     SET is_active = false
   WHERE product_id = _product_id AND company_id = _company_id;
  FOR v_barcode IN SELECT value FROM jsonb_array_elements(_barcodes) AS j(value)
  LOOP
    v_unit_id := nullif(v_barcode ->> 'unit_id', '')::uuid;
    v_code := btrim(coalesce(v_barcode ->> 'barcode', ''));
    v_primary := coalesce((v_barcode ->> 'is_primary')::boolean, false);
    IF v_unit_id IS NULL OR v_code = '' THEN
      RAISE EXCEPTION 'Every barcode needs a unit and non-empty code' USING ERRCODE = '22023';
    END IF;
    SELECT pu.id INTO v_product_uom_id
      FROM public.product_uoms pu
     WHERE pu.product_id = _product_id AND pu.unit_id = v_unit_id AND pu.is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Barcode unit % is not configured for item %', v_unit_id, _product_id
        USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.products p
       WHERE p.barcode = v_code AND p.id <> _product_id
    ) THEN
      RAISE EXCEPTION 'Barcode % is already assigned to another item', v_code
        USING ERRCODE = '23505';
    END IF;
    INSERT INTO public.product_uom_barcodes (
      company_id, product_id, product_uom_id, barcode, is_primary, is_active
    ) VALUES (_company_id, _product_id, v_product_uom_id, v_code, v_primary, true)
    ON CONFLICT (company_id, barcode) DO UPDATE SET
      product_id = EXCLUDED.product_id,
      product_uom_id = EXCLUDED.product_uom_id,
      is_primary = EXCLUDED.is_primary,
      is_active = true;
  END LOOP;

  UPDATE public.products p
     SET base_uom_id = v_new_base,
         unit_id = v_new_base,
         sales_uom_id = v_sales_unit,
         purchase_uom_id = v_purchase_unit
   WHERE p.id = _product_id;
END;
$$;

REVOKE ALL ON FUNCTION public.save_product_uom_settings(uuid, jsonb, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_product_uom_settings(uuid, jsonb, jsonb, integer) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';