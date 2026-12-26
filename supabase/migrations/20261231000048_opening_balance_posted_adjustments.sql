-- ============================================================================
--  20261231000048_opening_balance_posted_adjustments.sql
--  تعديل مستندات الأرصدة الافتتاحية المرحّلة بقيد تسوية بالفرق.
-- ----------------------------------------------------------------------------
--  1) أعمدة تتبع المراجعات على opening_balance_documents.
--  2) جدول opening_balance_revisions: لقطة البنود قبل/بعد + قيد التسوية والسبب.
--  3) إعادة إنشاء opening_balance_summary بإضافة أعمدة المراجعة في نهايتها.
--  كل التغييرات إضافية: لا يُحذف أي مستند أو قيد أو حركة قائمة.
-- ============================================================================

BEGIN;

ALTER TABLE public.opening_balance_documents
  ADD COLUMN IF NOT EXISTS revision_count integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_edited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_edit_reason text;

CREATE TABLE IF NOT EXISTS public.opening_balance_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.opening_balance_documents(id) ON DELETE RESTRICT,
  revision_no integer NOT NULL,
  reason text NOT NULL,
  before_lines jsonb NOT NULL,
  after_lines jsonb NOT NULL,
  before_notes text,
  after_notes text,
  adjustment_journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT opening_balance_revisions_document_revision_key UNIQUE (document_id, revision_no)
);

CREATE INDEX IF NOT EXISTS opening_balance_revisions_document_idx
  ON public.opening_balance_revisions (document_id, revision_no DESC);

ALTER TABLE public.opening_balance_revisions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  CREATE POLICY opening_balance_revisions_read ON public.opening_balance_revisions
    FOR SELECT TO authenticated
    USING (
      public.has_role(auth.uid(), 'owner'::public.app_role)
      OR public.has_role(auth.uid(), 'manager'::public.app_role)
      OR public.has_role(auth.uid(), 'accountant'::public.app_role)
    );
EXCEPTION WHEN duplicate_object THEN
  RAISE NOTICE 'opening_balance_revisions_read already exists';
END $$;

GRANT SELECT ON TABLE public.opening_balance_revisions TO authenticated;
GRANT ALL ON TABLE public.opening_balance_revisions TO service_role;

CREATE OR REPLACE VIEW public.opening_balance_summary WITH (security_invoker='true') AS
 SELECT d.id,
    d.document_number,
    d.effective_date,
    d.status,
    d.fiscal_year,
    d.total_assets,
    d.total_liabilities,
    d.capital_required,
    d.notes,
    COALESCE(s.stock_amount, (0)::numeric) AS stock_amount,
    COALESCE(s.receivable_amount, (0)::numeric) AS receivable_amount,
    COALESCE(s.payable_amount, (0)::numeric) AS payable_amount,
    COALESCE(s.cash_amount, (0)::numeric) AS cash_amount,
    COALESCE(s.bank_amount, (0)::numeric) AS bank_amount,
    COALESCE(s.asset_amount, (0)::numeric) AS asset_amount,
    COALESCE(s.liability_amount, (0)::numeric) AS liability_amount,
    COALESCE(s.capital_amount, (0)::numeric) AS capital_amount,
    COALESCE(s.debit, (0)::numeric) AS total_debits,
    COALESCE(s.credit, (0)::numeric) AS total_credits,
    round((COALESCE(s.debit, (0)::numeric) - COALESCE(s.credit, (0)::numeric)), 2) AS capital_required_now,
    (COALESCE(s.debit, (0)::numeric) = COALESCE(s.credit, (0)::numeric)) AS is_balanced,
    d.created_at,
    d.posted_at,
    d.reverses_document_id,
    d.revision_count,
    d.last_edited_at,
    d.last_edit_reason
   FROM (public.opening_balance_documents d
     LEFT JOIN LATERAL ( SELECT sum(l.amount) FILTER (WHERE (l.side = 'DEBIT'::text)) AS debit,
            sum(l.amount) FILTER (WHERE (l.side = 'CREDIT'::text)) AS credit,
            sum(l.amount) FILTER (WHERE (l.section = 'STOCK'::text)) AS stock_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'RECEIVABLE'::text)) AS receivable_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'PAYABLE'::text)) AS payable_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'CASH'::text)) AS cash_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'BANK'::text)) AS bank_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'ASSET'::text)) AS asset_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'LIABILITY'::text)) AS liability_amount,
            sum(l.amount) FILTER (WHERE (l.section = 'CAPITAL'::text)) AS capital_amount
           FROM public.opening_balance_lines l
          WHERE (l.document_id = d.id)) s ON (true));

GRANT SELECT ON TABLE public.opening_balance_summary TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
