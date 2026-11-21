-- ============================================================================
-- 20261121000001_costing_audit_log.sql
-- جدول تدقيق حركات وتعديلات التكلفة (Costing Audit Log)
-- لتوثيق عمليات إعادة التقييم ورسملة تكاليف المشتريات
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.costing_audit_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
    warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE CASCADE,
    method public.costing_method NOT NULL,
    direction text NOT NULL,
    quantity numeric(18,3) DEFAULT 0 NOT NULL,
    incoming_cost numeric(18,4),
    valuation_cost numeric(18,4),
    quantity_after numeric(18,3),
    value_after numeric(18,2),
    source_type text,
    source_id uuid,
    created_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_costing_audit_log_product
    ON public.costing_audit_log (product_id, created_at DESC);

ALTER TABLE public.costing_audit_log ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
    CREATE POLICY costing_audit_log_read ON public.costing_audit_log
        FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE POLICY costing_audit_log_insert ON public.costing_audit_log
        FOR INSERT TO authenticated WITH CHECK (public.is_staff(auth.uid()));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT ALL ON TABLE public.costing_audit_log TO service_role, postgres;
GRANT SELECT, INSERT ON TABLE public.costing_audit_log TO authenticated;
