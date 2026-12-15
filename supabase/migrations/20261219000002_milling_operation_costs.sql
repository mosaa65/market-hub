BEGIN;

CREATE TABLE public.milling_operation_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL UNIQUE,
  operation_number text NOT NULL UNIQUE,
  milling_document_id uuid REFERENCES public.milling_service_documents(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  diesel_product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  diesel_quantity numeric(14,3) NOT NULL CHECK (diesel_quantity > 0),
  diesel_unit_cost numeric(14,4) NOT NULL DEFAULT 0 CHECK (diesel_unit_cost >= 0),
  diesel_total_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (diesel_total_cost >= 0),
  direct_labor_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (direct_labor_cost >= 0),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_milling_operation_costs_created_at
  ON public.milling_operation_costs(created_at);
CREATE INDEX idx_milling_operation_costs_customer_created
  ON public.milling_operation_costs(customer_id, created_at)
  WHERE customer_id IS NOT NULL;
CREATE INDEX idx_milling_operation_costs_document
  ON public.milling_operation_costs(milling_document_id)
  WHERE milling_document_id IS NOT NULL;

ALTER TABLE public.milling_operation_costs ENABLE ROW LEVEL SECURITY;
CREATE POLICY milling_operation_costs_read
  ON public.milling_operation_costs
  FOR SELECT TO authenticated
  USING (public.can_view_milling());
GRANT SELECT ON public.milling_operation_costs TO authenticated;
GRANT ALL ON public.milling_operation_costs TO service_role;

COMMENT ON COLUMN public.milling_operation_costs.customer_id IS
  'Customer receiving the milling service; used for customer-filtered cost reports.';

COMMIT;
