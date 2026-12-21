-- Stock movement unit snapshot.
--
-- stock_movements.quantity / unit_cost / total_cost stay in the item's BASE unit
-- (the only basis for on-hand and moving-average cost). This migration adds a
-- descriptive snapshot of the unit the document line was entered in, so an
-- item's movement card can show "2 كرتون (= 24 حبة)" instead of only "24":
--
--   uom_id                 unit chosen on the document line
--   entered_quantity       quantity in that unit (positive)
--   uom_conversion_factor  factor to base at the time of the movement
--
-- The backend stock engine fills the snapshot for sales/purchase invoices and
-- returns. Rows written before this migration are back-filled only where the
-- source line is unambiguous:
--   * invoices: only the current revision (edited invoices mark older
--     movements as *_superseded, which are skipped), matched to the invoice
--     line of the same item and base quantity; skipped when candidate lines
--     disagree on unit/factor;
--   * returns: matched to the return line of the same item and base quantity,
--     taking the factor of the original invoice line.
-- Everything else (adjustments, transfers, openings, production, reversals)
-- stays NULL and keeps showing the base quantity only.
--
-- stock_movements is engine-only (tg_stock_movements_engine_only); the
-- back-fill opens the guard for this transaction only. Re-running is a no-op.

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS uom_id uuid,
  ADD COLUMN IF NOT EXISTS entered_quantity numeric(18,6),
  ADD COLUMN IF NOT EXISTS uom_conversion_factor numeric(30,12);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_uom_id_fkey'
  ) THEN
    ALTER TABLE public.stock_movements
      ADD CONSTRAINT stock_movements_uom_id_fkey
      FOREIGN KEY (uom_id) REFERENCES public.units(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_movements_uom_snapshot_check'
  ) THEN
    ALTER TABLE public.stock_movements
      ADD CONSTRAINT stock_movements_uom_snapshot_check CHECK (
        (entered_quantity IS NULL AND uom_conversion_factor IS NULL)
        OR (entered_quantity > 0 AND uom_conversion_factor > 0)
      );
  END IF;
END $$;

COMMENT ON COLUMN public.stock_movements.uom_id IS
  'Unit the document line was entered in (descriptive; quantity stays in base unit).';
COMMENT ON COLUMN public.stock_movements.entered_quantity IS
  'Quantity in uom_id as entered on the document (positive).';
COMMENT ON COLUMN public.stock_movements.uom_conversion_factor IS
  'Factor from uom_id to the base unit at the time of the movement.';

SELECT set_config('app.stock_engine', 'on', true);

-- Invoices (current revision only).
WITH candidates AS (
  SELECT m.id AS movement_id,
         abs(m.quantity) AS base_qty,
         COALESCE(si.uom_id, p.base_uom_id, p.unit_id) AS uom_id,
         COALESCE(si.uom_conversion_factor, 1) AS factor
    FROM public.stock_movements m
    JOIN public.sales_invoice_items si
      ON si.invoice_id = m.source_id AND si.product_id = m.product_id
     AND round(si.quantity, 3) = round(abs(m.quantity), 3)
    JOIN public.products p ON p.id = m.product_id
   WHERE m.source_type = 'sales_invoice' AND m.uom_id IS NULL AND m.quantity <> 0
  UNION ALL
  SELECT m.id,
         abs(m.quantity),
         COALESCE(pi.uom_id, p.base_uom_id, p.unit_id),
         COALESCE(pi.uom_conversion_factor, 1)
    FROM public.stock_movements m
    JOIN public.purchase_invoice_items pi
      ON pi.invoice_id = m.source_id AND pi.product_id = m.product_id
     AND round(pi.quantity, 3) = round(abs(m.quantity), 3)
    JOIN public.products p ON p.id = m.product_id
   WHERE m.source_type = 'purchase_invoice' AND m.uom_id IS NULL AND m.quantity <> 0
  UNION ALL
  SELECT m.id,
         abs(m.quantity),
         COALESCE(sr.uom_id, si.uom_id, p.base_uom_id, p.unit_id),
         COALESCE(si.uom_conversion_factor, sr.uom_conversion_factor, 1)
    FROM public.stock_movements m
    JOIN public.sales_return_items sr
      ON sr.return_id = m.source_id AND sr.product_id = m.product_id
     AND round(sr.quantity, 3) = round(abs(m.quantity), 3)
    LEFT JOIN public.sales_invoice_items si ON si.id = sr.invoice_item_id
    JOIN public.products p ON p.id = m.product_id
   WHERE m.source_type = 'sales_return' AND m.uom_id IS NULL AND m.quantity <> 0
  UNION ALL
  SELECT m.id,
         abs(m.quantity),
         COALESCE(pr.uom_id, pi.uom_id, p.base_uom_id, p.unit_id),
         COALESCE(pi.uom_conversion_factor, pr.uom_conversion_factor, 1)
    FROM public.stock_movements m
    JOIN public.purchase_return_items pr
      ON pr.return_id = m.source_id AND pr.product_id = m.product_id
     AND round(pr.quantity, 3) = round(abs(m.quantity), 3)
    LEFT JOIN public.purchase_invoice_items pi ON pi.id = pr.invoice_item_id
    JOIN public.products p ON p.id = m.product_id
   WHERE m.source_type = 'purchase_return' AND m.uom_id IS NULL AND m.quantity <> 0
),
unambiguous AS (
  SELECT movement_id,
         min(base_qty) AS base_qty,
         (array_agg(uom_id))[1] AS uom_id,
         min(factor) AS factor
    FROM candidates
   WHERE uom_id IS NOT NULL AND factor > 0
   GROUP BY movement_id
  HAVING count(DISTINCT uom_id) = 1 AND count(DISTINCT factor) = 1
)
UPDATE public.stock_movements m
   SET uom_id = u.uom_id,
       uom_conversion_factor = u.factor,
       entered_quantity = round(u.base_qty / u.factor, 6)
  FROM unambiguous u
 WHERE m.id = u.movement_id
   AND m.uom_id IS NULL
   AND round(u.base_qty / u.factor, 6) > 0
   AND EXISTS (SELECT 1 FROM public.units un WHERE un.id = u.uom_id);

SELECT set_config('app.stock_engine', 'off', true);
