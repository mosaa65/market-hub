-- ============================================================================
-- Migration: 20261117000001_inventory_constraints_and_cleanup.sql
-- Description:
--   1. Drop conflicting legacy UNIQUE(product_id, warehouse_id) on public.inventory
--      so multi-owner inventory (COMPANY and CUSTOMER) is correctly governed by
--      the composite unique index: inventory_product_warehouse_owner_key.
--   2. Drop duplicate SELECT policy 'inv_view' on public.inventory.
--   3. Add status CHECK constraint on public.stock_transfers.
-- ============================================================================

BEGIN;

-- 1. Remove conflicting constraint that blocks customer-owned stock in the same warehouse
ALTER TABLE public.inventory
  DROP CONSTRAINT IF EXISTS inventory_product_id_warehouse_id_key;

-- 2. Clean up redundant RLS policy (inv_read_only_staff already covers SELECT for is_staff)
DROP POLICY IF EXISTS inv_view ON public.inventory;

-- 3. Add explicit status check constraint for stock transfers
ALTER TABLE public.stock_transfers
  DROP CONSTRAINT IF EXISTS stock_transfers_status_check;

ALTER TABLE public.stock_transfers
  ADD CONSTRAINT stock_transfers_status_check
  CHECK (status IN ('draft', 'pending', 'in_transit', 'completed', 'cancelled'));

COMMIT;
