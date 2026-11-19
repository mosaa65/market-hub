-- Migration: Add created_at, posted_at, and reverses_document_id to opening_balance_summary view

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
    d.reverses_document_id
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
GRANT SELECT,INSERT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.opening_balance_summary TO service_role;
