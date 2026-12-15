-- ============================================================================
-- الترحيل 20261217000001_milling_operational_materials_and_costs.sql
--
-- الهدف:
-- 1. إضافة إعدادات المواد التشغيلية للمطحنة على company_settings (مخفية افتراضياً):
--    - milling_track_consumables (false افتراضياً)
--    - milling_default_consumable_item_id / uom_id / basis / rate (اقتراح تلقائي اختياري)
-- 2. إنشاء جدول رأس عمليات الطحن (milling_operations) لربط الدفعة الواحدة (reference_number)
--    ومنع التكرار (idempotency_key) وتوثيق تكاليف المواد والتكاليف المباشرة والعكس.
-- 3. إنشاء جدولي milling_operation_consumables و milling_operation_direct_costs
--    مع سياسات RLS وصلاحيات service_role / authenticated(can_view_milling).
-- ============================================================================

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS milling_track_consumables boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS milling_default_consumable_item_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS milling_default_consumable_uom_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS milling_default_consumable_basis text,
  ADD COLUMN IF NOT EXISTS milling_default_consumable_rate numeric(12,4);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'company_settings_milling_consumable_basis_check'
  ) THEN
    ALTER TABLE public.company_settings
      ADD CONSTRAINT company_settings_milling_consumable_basis_check
      CHECK (
        milling_default_consumable_basis IS NULL
        OR milling_default_consumable_basis IN ('PER_BAG', 'PER_KG')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'company_settings_milling_consumable_rate_check'
  ) THEN
    ALTER TABLE public.company_settings
      ADD CONSTRAINT company_settings_milling_consumable_rate_check
      CHECK (
        milling_default_consumable_rate IS NULL
        OR milling_default_consumable_rate >= 0
      );
  END IF;
END $$;

COMMENT ON COLUMN public.company_settings.milling_track_consumables IS
  'إظهار وتفعيل قسم المواد التشغيلية المصروفة (مثل الديزل) وتكاليف الطحن المباشرة داخل شاشة الطحن.';
COMMENT ON COLUMN public.company_settings.milling_default_consumable_item_id IS
  'الصنف الافتراضي المقترح للمواد التشغيلية أثناء الطحن (اختياري).';
COMMENT ON COLUMN public.company_settings.milling_default_consumable_uom_id IS
  'وحدة القياس الافتراضية للمادة التشغيلية المقترحة (اختياري).';
COMMENT ON COLUMN public.company_settings.milling_default_consumable_basis IS
  'أساس احتساب الكمية المقترحة تلقائياً للمادة التشغيلية: PER_BAG أو PER_KG.';
COMMENT ON COLUMN public.company_settings.milling_default_consumable_rate IS
  'معدل الاستهلاك المقترح لكل وحدة طحن (كيس أو كجم) - قابل للتعديل في كل عملية.';

-- ----------------------------------------------------------------------------
-- جدول رأس عمليات الطحن (milling_operations)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.milling_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number text NOT NULL,
  idempotency_key text,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  milling_document_id uuid REFERENCES public.milling_service_documents(id) ON DELETE SET NULL,
  operation_date date NOT NULL DEFAULT CURRENT_DATE,
  total_grains_bags numeric(18,3) NOT NULL DEFAULT 0 CHECK (total_grains_bags >= 0),
  total_grains_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (total_grains_kg >= 0),
  total_outputs_bags numeric(18,3) NOT NULL DEFAULT 0 CHECK (total_outputs_bags >= 0),
  total_outputs_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (total_outputs_kg >= 0),
  loss_kg numeric(18,3) NOT NULL DEFAULT 0 CHECK (loss_kg >= 0),
  consumables_total_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (consumables_total_cost >= 0),
  direct_costs_total numeric(18,2) NOT NULL DEFAULT 0 CHECK (direct_costs_total >= 0),
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  notes text,
  reversed_at timestamptz,
  reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reversal_reason text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT milling_operations_reference_number_key UNIQUE (reference_number),
  CONSTRAINT milling_operations_idempotency_key_key UNIQUE (idempotency_key)
);

CREATE INDEX IF NOT EXISTS milling_operations_date_idx
  ON public.milling_operations (operation_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS milling_operations_customer_idx
  ON public.milling_operations (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS milling_operations_status_idx
  ON public.milling_operations (status);

ALTER TABLE public.custody_ledger
  ADD COLUMN IF NOT EXISTS milling_operation_id uuid REFERENCES public.milling_operations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS custody_ledger_milling_operation_idx
  ON public.custody_ledger (milling_operation_id)
  WHERE milling_operation_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- جدول المواد التشغيلية المصروفة لعملية الطحن (milling_operation_consumables)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.milling_operation_consumables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.milling_operations(id) ON DELETE CASCADE,
  milling_reference_number text NOT NULL,
  milling_document_id uuid REFERENCES public.milling_service_documents(id) ON DELETE SET NULL,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  uom_id uuid REFERENCES public.units(id) ON DELETE SET NULL,
  entered_quantity numeric(18,3) NOT NULL CHECK (entered_quantity > 0),
  uom_conversion_factor numeric(18,6) NOT NULL DEFAULT 1 CHECK (uom_conversion_factor > 0),
  base_quantity numeric(18,3) NOT NULL CHECK (base_quantity > 0),
  unit_cost numeric(18,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  total_cost numeric(18,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  expense_account_code text NOT NULL DEFAULT '5352' CHECK (expense_account_code IN ('5352', '5354')),
  inventory_account_code text NOT NULL,
  stock_movement_id uuid REFERENCES public.stock_movements(id) ON DELETE SET NULL,
  reversal_stock_movement_id uuid REFERENCES public.stock_movements(id) ON DELETE SET NULL,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS milling_op_consumables_operation_idx
  ON public.milling_operation_consumables (operation_id);
CREATE INDEX IF NOT EXISTS milling_op_consumables_ref_idx
  ON public.milling_operation_consumables (milling_reference_number);
CREATE INDEX IF NOT EXISTS milling_op_consumables_status_created_idx
  ON public.milling_operation_consumables (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- جدول تكاليف العمالة والمصاريف المباشرة لعملية الطحن (5351-5354)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.milling_operation_direct_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL REFERENCES public.milling_operations(id) ON DELETE CASCADE,
  milling_reference_number text NOT NULL,
  category_id uuid NOT NULL REFERENCES public.expense_categories(id) ON DELETE RESTRICT,
  account_code text NOT NULL CHECK (account_code IN ('5351', '5352', '5353', '5354')),
  description text,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL,
  payment_method_id text,
  cashbox_id uuid,
  bank_account_id uuid,
  expense_entry_id uuid REFERENCES public.expense_entries(id) ON DELETE SET NULL,
  expense_line_id uuid REFERENCES public.expense_lines(id) ON DELETE SET NULL,
  expense_payment_id uuid REFERENCES public.expense_payments(id) ON DELETE SET NULL,
  journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS milling_op_direct_costs_operation_idx
  ON public.milling_operation_direct_costs (operation_id);
CREATE INDEX IF NOT EXISTS milling_op_direct_costs_ref_idx
  ON public.milling_operation_direct_costs (milling_reference_number);
CREATE INDEX IF NOT EXISTS milling_op_direct_costs_expense_idx
  ON public.milling_operation_direct_costs (expense_entry_id)
  WHERE expense_entry_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- أمان الصفوف (RLS) والصلاحيات
-- ----------------------------------------------------------------------------

ALTER TABLE public.milling_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milling_operation_consumables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milling_operation_direct_costs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS milling_operations_view ON public.milling_operations;
CREATE POLICY milling_operations_view
  ON public.milling_operations
  FOR SELECT TO authenticated
  USING (public.can_view_milling());

DROP POLICY IF EXISTS milling_operations_service ON public.milling_operations;
CREATE POLICY milling_operations_service
  ON public.milling_operations
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS milling_operation_consumables_view ON public.milling_operation_consumables;
CREATE POLICY milling_operation_consumables_view
  ON public.milling_operation_consumables
  FOR SELECT TO authenticated
  USING (public.can_view_milling());

DROP POLICY IF EXISTS milling_operation_consumables_service ON public.milling_operation_consumables;
CREATE POLICY milling_operation_consumables_service
  ON public.milling_operation_consumables
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS milling_operation_direct_costs_view ON public.milling_operation_direct_costs;
CREATE POLICY milling_operation_direct_costs_view
  ON public.milling_operation_direct_costs
  FOR SELECT TO authenticated
  USING (public.can_view_milling());

DROP POLICY IF EXISTS milling_operation_direct_costs_service ON public.milling_operation_direct_costs;
CREATE POLICY milling_operation_direct_costs_service
  ON public.milling_operation_direct_costs
  FOR ALL TO service_role
  USING (true) WITH CHECK (true);

GRANT SELECT ON TABLE public.milling_operations TO authenticated;
GRANT ALL ON TABLE public.milling_operations TO service_role;

GRANT SELECT ON TABLE public.milling_operation_consumables TO authenticated;
GRANT ALL ON TABLE public.milling_operation_consumables TO service_role;

GRANT SELECT ON TABLE public.milling_operation_direct_costs TO authenticated;
GRANT ALL ON TABLE public.milling_operation_direct_costs TO service_role;
