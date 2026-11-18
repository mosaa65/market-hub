-- ============================================================================
-- 20261118000001_purchase_landed_costs.sql
-- بنية تكاليف المشتريات الإضافية (Landed Costs)
-- تشمل: كتالوج أنواع التكاليف، رأس المستند، الفواتير المستهدفة، بنود التكلفة،
-- تفاصيل التوزيع، وتحديثات جداول المشتريات، وإضافة حساب 1317 الوسيط.
-- ============================================================================

BEGIN;

-- 1. إضافة حساب 1317 (وسيط تكاليف مشتريات إضافية قيد التوزيع) في شجرة الحسابات
INSERT INTO public.accounts (
    code,
    name_ar,
    account_type,
    parent_id,
    is_system,
    is_postable,
    requires_reconciliation,
    notes
)
SELECT
    '1317',
    'وسيط تكاليف مشتريات إضافية قيد التوزيع',
    'ASSET',
    p.id,
    true,
    true,
    true,
    'حساب وسيط لتجميع تكاليف الشحن والجمارك والتخليص على المشتريات قبل رسملتها على المخزون أو إقفالها في تكلفة المبيعات.'
FROM public.accounts p
WHERE p.code = '1300'
ON CONFLICT (code) DO UPDATE
SET name_ar = EXCLUDED.name_ar,
    account_type = EXCLUDED.account_type,
    notes = EXCLUDED.notes;

-- 2. جدول أنواع تكاليف المشتريات الإضافية (Landed Cost Types)
CREATE TABLE IF NOT EXISTS public.landed_cost_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text UNIQUE NOT NULL,
    name text NOT NULL,
    name_ar text NOT NULL,
    default_split_method text DEFAULT 'BY_VALUE' NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT landed_cost_types_split_method_check CHECK (
        default_split_method IN ('BY_VALUE', 'BY_QUANTITY', 'BY_WEIGHT', 'MANUAL')
    )
);

-- بذر الأنواع الأساسية القياسية
INSERT INTO public.landed_cost_types (code, name, name_ar, default_split_method) VALUES
    ('FREIGHT', 'Freight & Shipping', 'شحن ونقل بري/بحري', 'BY_WEIGHT'),
    ('CUSTOMS', 'Customs Duties & Tariffs', 'رسوم وضرائب جمركية', 'BY_VALUE'),
    ('CLEARANCE', 'Customs Clearance Fee', 'أتعاب تخليص جمركي', 'BY_VALUE'),
    ('INSURANCE', 'Cargo Insurance', 'تأمين شحنات وبضائع', 'BY_VALUE'),
    ('HANDLING', 'Loading & Unloading', 'مصاريف تحميل وتنزيل وعمالة', 'BY_QUANTITY'),
    ('OTHER', 'Other Purchase Costs', 'تكاليف ومصاريف شراء أخرى', 'BY_VALUE')
ON CONFLICT (code) DO UPDATE
SET name = EXCLUDED.name,
    name_ar = EXCLUDED.name_ar,
    default_split_method = EXCLUDED.default_split_method;

-- 3. تسلسل ترقيم مستندات تكاليف المشتريات
CREATE SEQUENCE IF NOT EXISTS public.landed_cost_voucher_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

-- 4. جدول مستندات تكاليف المشتريات الإضافية (Landed Cost Vouchers)
CREATE TABLE IF NOT EXISTS public.landed_cost_vouchers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_number text UNIQUE NOT NULL,
    status text DEFAULT 'DRAFT' NOT NULL,
    voucher_date date DEFAULT CURRENT_DATE NOT NULL,
    warehouse_id uuid REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    split_method text DEFAULT 'BY_VALUE' NOT NULL,
    total_cost_amount numeric(18,2) DEFAULT 0 NOT NULL,
    total_tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    grand_total numeric(18,2) DEFAULT 0 NOT NULL,
    inventory_absorbed_total numeric(18,2) DEFAULT 0 NOT NULL,
    cogs_absorbed_total numeric(18,2) DEFAULT 0 NOT NULL,
    journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
    note text,
    posted_at timestamptz,
    posted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT landed_cost_vouchers_status_check CHECK (
        status IN ('DRAFT', 'POSTED', 'CANCELLED', 'REVERSED')
    ),
    CONSTRAINT landed_cost_vouchers_split_method_check CHECK (
        split_method IN ('BY_VALUE', 'BY_QUANTITY', 'BY_WEIGHT', 'MANUAL')
    ),
    CONSTRAINT landed_cost_vouchers_amounts_check CHECK (
        total_cost_amount >= 0 AND total_tax_amount >= 0 AND grand_total >= 0
    )
);

-- 5. جدول ربط الفواتير المستهدفة (Target Purchase Invoices)
CREATE TABLE IF NOT EXISTS public.landed_cost_target_invoices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_id uuid NOT NULL REFERENCES public.landed_cost_vouchers(id) ON DELETE CASCADE,
    purchase_invoice_id uuid NOT NULL REFERENCES public.purchase_invoices(id) ON DELETE RESTRICT,
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT uq_landed_cost_target_invoice UNIQUE (voucher_id, purchase_invoice_id)
);

-- 6. جدول بنود التكاليف الإضافية (Landed Cost Items)
CREATE TABLE IF NOT EXISTS public.landed_cost_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_id uuid NOT NULL REFERENCES public.landed_cost_vouchers(id) ON DELETE CASCADE,
    cost_type_id uuid REFERENCES public.landed_cost_types(id) ON DELETE SET NULL,
    description text NOT NULL,
    supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
    amount numeric(18,2) NOT NULL,
    tax_rate numeric(6,3) DEFAULT 0 NOT NULL,
    tax_amount numeric(18,2) DEFAULT 0 NOT NULL,
    total_amount numeric(18,2) NOT NULL,
    payment_method text DEFAULT 'credit' NOT NULL,
    cashbox_id uuid REFERENCES public.cashboxes(id) ON DELETE SET NULL,
    bank_account_id uuid REFERENCES public.company_bank_accounts(id) ON DELETE SET NULL,
    payment_reference text,
    source_expense_id uuid REFERENCES public.expense_entries(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT landed_cost_items_amount_positive CHECK (amount > 0),
    CONSTRAINT landed_cost_items_tax_amount_nonnegative CHECK (tax_amount >= 0),
    CONSTRAINT landed_cost_items_total_amount_positive CHECK (total_amount > 0)
);

-- 7. جدول تفاصيل توزيع التكاليف على سطور أصناف الفواتير (Landed Cost Allocations)
CREATE TABLE IF NOT EXISTS public.landed_cost_allocations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    voucher_id uuid NOT NULL REFERENCES public.landed_cost_vouchers(id) ON DELETE CASCADE,
    purchase_invoice_item_id uuid NOT NULL REFERENCES public.purchase_invoice_items(id) ON DELETE RESTRICT,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    original_qty numeric(14,3) NOT NULL,
    remaining_qty numeric(14,3) NOT NULL,
    original_unit_cost numeric(18,4) NOT NULL,
    allocated_cost numeric(18,2) NOT NULL,
    cost_per_unit numeric(18,6) NOT NULL,
    inventory_absorbed numeric(18,2) DEFAULT 0 NOT NULL,
    cogs_absorbed numeric(18,2) DEFAULT 0 NOT NULL,
    new_unit_cost numeric(18,4) NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT landed_cost_allocations_allocated_cost_check CHECK (allocated_cost >= 0)
);

-- 8. تحديث جداول فواتير المشتريات لإضافة أعمدة التكاليف الإضافية
ALTER TABLE public.purchase_invoices
    ADD COLUMN IF NOT EXISTS additional_costs_total numeric(18,2) DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS landed_cost_status text DEFAULT 'NONE' NOT NULL;

DO $$ BEGIN
    ALTER TABLE public.purchase_invoices
        ADD CONSTRAINT purchase_invoices_landed_status_check
        CHECK (landed_cost_status IN ('NONE', 'PARTIAL', 'ALLOCATED'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE public.purchase_invoice_items
    ADD COLUMN IF NOT EXISTS allocated_additional_cost numeric(18,2) DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS effective_unit_cost numeric(18,6);

-- تحديث قيمة effective_unit_cost الافتراضية للأسطر القائمة
UPDATE public.purchase_invoice_items
   SET effective_unit_cost = COALESCE(base_unit_cost, unit_cost)
 WHERE effective_unit_cost IS NULL;

-- 9. فهارس الأداء
CREATE INDEX IF NOT EXISTS idx_landed_cost_vouchers_status_date
    ON public.landed_cost_vouchers (status, voucher_date DESC);

CREATE INDEX IF NOT EXISTS idx_landed_cost_target_invoices_inv
    ON public.landed_cost_target_invoices (purchase_invoice_id);

CREATE INDEX IF NOT EXISTS idx_landed_cost_items_voucher
    ON public.landed_cost_items (voucher_id);

CREATE INDEX IF NOT EXISTS idx_landed_cost_allocations_item
    ON public.landed_cost_allocations (purchase_invoice_item_id);

CREATE INDEX IF NOT EXISTS idx_landed_cost_allocations_product
    ON public.landed_cost_allocations (product_id);

-- 10. تفعيل RLS والصلاحيات
ALTER TABLE public.landed_cost_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landed_cost_vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landed_cost_target_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landed_cost_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.landed_cost_allocations ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    CREATE POLICY landed_cost_types_read ON public.landed_cost_types
        FOR SELECT TO authenticated USING (true);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE POLICY landed_cost_vouchers_read ON public.landed_cost_vouchers
        FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE POLICY landed_cost_target_invoices_read ON public.landed_cost_target_invoices
        FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE POLICY landed_cost_items_read ON public.landed_cost_items
        FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE POLICY landed_cost_allocations_read ON public.landed_cost_allocations
        FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.landed_cost_types TO service_role;
GRANT SELECT ON TABLE public.landed_cost_types TO authenticated;

GRANT ALL ON TABLE public.landed_cost_vouchers TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.landed_cost_vouchers TO authenticated;

GRANT ALL ON TABLE public.landed_cost_target_invoices TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.landed_cost_target_invoices TO authenticated;

GRANT ALL ON TABLE public.landed_cost_items TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.landed_cost_items TO authenticated;

GRANT ALL ON TABLE public.landed_cost_allocations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.landed_cost_allocations TO authenticated;

GRANT USAGE, SELECT ON SEQUENCE public.landed_cost_voucher_seq TO authenticated, service_role;

COMMIT;
