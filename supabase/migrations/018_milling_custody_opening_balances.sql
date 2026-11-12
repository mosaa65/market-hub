-- ============================================================================
-- 018_milling_custody_opening_balances.sql
-- أرصدة أول المدة لأمانات عملاء المطحنة. هذه الأمانات ليست مخزوناً مملوكاً
-- للمنشأة ولا تنشئ قيداً مالياً؛ مصدر الحقيقة التشغيلي يبقى custody_ledger.
-- ============================================================================

ALTER TYPE public.custody_entry_type ADD VALUE IF NOT EXISTS 'OPENING';

CREATE TABLE public.milling_custody_opening_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_number varchar(50) NOT NULL,
    effective_date date NOT NULL,
    status varchar(20) DEFAULT 'DRAFT'::varchar NOT NULL,
    notes text,
    reverses_document_id uuid,
    created_by uuid,
    created_at timestamptz DEFAULT timezone('utc'::text, now()) NOT NULL,
    posted_by uuid,
    posted_at timestamptz,
    CONSTRAINT milling_custody_opening_documents_pkey PRIMARY KEY (id),
    CONSTRAINT milling_custody_opening_documents_number_key UNIQUE (document_number),
    CONSTRAINT milling_custody_opening_documents_status_check
      CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
    CONSTRAINT milling_custody_opening_documents_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT milling_custody_opening_documents_posted_by_fkey
      FOREIGN KEY (posted_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT milling_custody_opening_documents_reverses_fkey
      FOREIGN KEY (reverses_document_id) REFERENCES public.milling_custody_opening_documents(id)
);

CREATE TABLE public.milling_custody_opening_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    warehouse_id uuid NOT NULL,
    item_id uuid NOT NULL,
    stage varchar(20) NOT NULL,
    bags numeric(12,3) DEFAULT 0 NOT NULL,
    kg numeric(12,3) DEFAULT 0 NOT NULL,
    legacy_reference varchar(100),
    notes text,
    CONSTRAINT milling_custody_opening_lines_pkey PRIMARY KEY (id),
    CONSTRAINT milling_custody_opening_lines_quantity_check CHECK (bags >= 0 AND kg >= 0 AND (bags > 0 OR kg > 0)),
    CONSTRAINT milling_custody_opening_lines_stage_check CHECK (stage IN ('RAW_PENDING', 'IN_PROCESS', 'OUTPUT_READY')),
    CONSTRAINT milling_custody_opening_lines_document_fkey
      FOREIGN KEY (document_id) REFERENCES public.milling_custody_opening_documents(id) ON DELETE CASCADE,
    CONSTRAINT milling_custody_opening_lines_customer_fkey
      FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON DELETE RESTRICT,
    CONSTRAINT milling_custody_opening_lines_warehouse_fkey
      FOREIGN KEY (warehouse_id) REFERENCES public.warehouses(id) ON DELETE RESTRICT,
    CONSTRAINT milling_custody_opening_lines_item_fkey
      FOREIGN KEY (item_id) REFERENCES public.products(id) ON DELETE RESTRICT
);

CREATE INDEX idx_milling_custody_opening_document_date
  ON public.milling_custody_opening_documents (effective_date DESC);
CREATE INDEX idx_milling_custody_opening_lines_party
  ON public.milling_custody_opening_lines (customer_id, warehouse_id, item_id);

ALTER TABLE public.milling_custody_opening_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milling_custody_opening_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY milling_custody_opening_documents_read
  ON public.milling_custody_opening_documents FOR SELECT TO authenticated
  USING (public.can_view_milling());
CREATE POLICY milling_custody_opening_lines_read
  ON public.milling_custody_opening_lines FOR SELECT TO authenticated
  USING (public.can_view_milling());

GRANT SELECT ON TABLE public.milling_custody_opening_documents TO authenticated;
GRANT SELECT ON TABLE public.milling_custody_opening_lines TO authenticated;
GRANT ALL ON TABLE public.milling_custody_opening_documents TO service_role;
GRANT ALL ON TABLE public.milling_custody_opening_lines TO service_role;

COMMENT ON TABLE public.milling_custody_opening_documents IS
  'لقطة افتتاحية تشغيلية لأمانات عملاء المطحنة؛ لا تنشئ مخزون شركة أو قيداً مالياً.';
COMMENT ON TABLE public.milling_custody_opening_lines IS
  'RAW_PENDING/IN_PROCESS للمواد الخام وOUTPUT_READY للنواتج الجاهزة للتسليم.';

NOTIFY pgrst, 'reload schema';
