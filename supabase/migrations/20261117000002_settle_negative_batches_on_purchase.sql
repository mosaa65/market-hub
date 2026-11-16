-- ============================================================================
-- Migration: 20261117000002_settle_negative_batches_on_purchase.sql
-- Description:
--   Automatically offset and settle existing __NEGATIVE_SALE__ batch deficit
--   when new batch-tracked purchase invoice items are received.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_purchase_invoice_item_batch() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_warehouse_id uuid;
  v_tracking public.item_tracking;
  v_neg_batch_id uuid;
  v_neg_qty numeric;
  v_settle_qty numeric := 0;
  v_batch_qty numeric;
BEGIN
  IF NEW.product_id IS NULL OR NEW.stock_effect IS DISTINCT FROM 'STOCK_RECEIPT' THEN
    RETURN NEW;
  END IF;

  SELECT p.tracking INTO v_tracking
  FROM public.products p
  WHERE p.id = NEW.product_id;

  IF v_tracking <> 'BATCH'::public.item_tracking THEN
    RETURN NEW;
  END IF;

  IF nullif(btrim(coalesce(NEW.batch_number, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Batch-tracked purchase items require a batch number'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT pi.warehouse_id INTO v_warehouse_id
  FROM public.purchase_invoices pi
  WHERE pi.id = NEW.invoice_id;

  -- فحص ما إذا كانت هناك دفعة عجز سالبة سابقة ناتجة عن بيع بالسالب
  SELECT pb.id, pb.quantity INTO v_neg_batch_id, v_neg_qty
    FROM public.product_batches pb
   WHERE pb.product_id = NEW.product_id
     AND pb.warehouse_id = v_warehouse_id
     AND pb.is_negative_balance = true
     AND pb.quantity < 0
   FOR UPDATE;

  IF FOUND THEN
    v_settle_qty := least(abs(v_neg_qty), NEW.quantity);
    IF v_settle_qty > 0 THEN
      UPDATE public.product_batches
         SET quantity = round(quantity + v_settle_qty, 3),
             updated_at = now()
       WHERE id = v_neg_batch_id;
    END IF;
  END IF;

  -- الكمية المتبقية لتسجيلها في الدفعة المستلمة بعد تغطية العجز السابق
  v_batch_qty := round(NEW.quantity - v_settle_qty, 3);

  INSERT INTO public.product_batches (
    product_id, warehouse_id, batch_number, expiry_date, quantity, unit_cost, created_by
  )
  VALUES (
    NEW.product_id, v_warehouse_id, btrim(NEW.batch_number), NEW.expiry_date,
    v_batch_qty, NEW.unit_cost, auth.uid()
  )
  ON CONFLICT (product_id, warehouse_id, batch_number) DO UPDATE
  SET quantity = round(public.product_batches.quantity + EXCLUDED.quantity, 3),
      unit_cost = CASE
        WHEN public.product_batches.quantity + EXCLUDED.quantity > 0 THEN
          round((public.product_batches.quantity * public.product_batches.unit_cost +
                 EXCLUDED.quantity * EXCLUDED.unit_cost) /
                (public.product_batches.quantity + EXCLUDED.quantity), 4)
        ELSE public.product_batches.unit_cost
      END,
      expiry_date = coalesce(EXCLUDED.expiry_date, public.product_batches.expiry_date),
      updated_at = now();

  RETURN NEW;
END;
$$;

COMMIT;
