-- ============================================================================
--  c2-backfill-correction-preview.sql
--  M8 — التصحيح التاريخي لخلل C2 (خطة 2026-12-24، D4: قيود تصحيح في الفترة
--       المفتوحة الحالية — لا تعديل للقيود المرحّلة) — موسى العواضي
-- ----------------------------------------------------------------------------
--  هذا ملف **معاينة فقط (قراءة)**. يُظهر:
--   1) سطور قيود البيع المتأثرة بـ C2: original × rate ≠ base أو عملة سطر
--      الدفع مختلَمة بعملة الفاتورة رغم الدفع بعملة أخرى.
--   2) التحويلات المتأثرة بـ C1 (رحّلت بسعر 1 قبل 79b69f3).
--  قيود التصحيح نفسها تُرحَّل من endpoint الخدمة (finance-maintenance controller)
--  حتى تمر عبر createJournalEntryInner وتحصل على ترقيم وتدقيق.
-- ============================================================================

-- 1) سطور فيها original × rate ≠ base (توقيع C2 المباشر)
SELECT je.entry_number, je.entry_date, je.source_type, a.code AS account_code, jl.currency_code,
       jl.exchange_rate, jl.original_debit, jl.original_credit,
       jl.debit, jl.credit,
       abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) AS debit_gap,
       abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) AS credit_gap
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.entry_id
  JOIN public.accounts a ON a.id = jl.account_id
 WHERE je.source_type IN (
         'sales_invoice',
         'sales_return',
         'purchase_invoice',
         'purchase_return',
         'customer_payment',
         'supplier_payment'
       )
   AND je.status = 'POSTED'
   AND je.reversal_of_id IS NULL          -- القيود النشطة فقط
   AND jl.reval_currency_code IS NULL
   AND jl.exchange_rate IS NOT NULL
   AND (abs(coalesce(jl.original_debit, 0) * jl.exchange_rate - jl.debit) > 0.01
     OR abs(coalesce(jl.original_credit, 0) * jl.exchange_rate - jl.credit) > 0.01)
   AND NOT EXISTS (
     SELECT 1 FROM public.journal_entries c
      WHERE c.source_type = 'c2_correction'
        AND c.source_id = je.id
        AND c.status IN ('DRAFT', 'POSTED')
   )
 ORDER BY je.entry_date, je.entry_number;

-- 2) أقساط دفع موسومة YER بسعر 1 بينما فاتورتها أجنبية (توقيع C2 الخفي)
--    (المعالجة الآلية حدثت في M1 قسم 6 — هذا الفحص يبقى لما تبقى بعده)
SELECT cps.id, cps.invoice_id, si.invoice_number, si.currency_code AS invoice_ccy,
       si.exchange_rate AS invoice_rate, cps.currency_code, cps.exchange_rate,
       cps.amount, cps.original_amount
  FROM public.customer_payment_splits cps
  JOIN public.sales_invoices si ON si.id = cps.invoice_id
 WHERE si.currency_code <> cps.currency_code
   AND cps.exchange_rate = 1
   AND si.exchange_rate <> 1;

-- 3) التحويلات المتأثرة بـ C1: من العملة الأجنبية نفسها رُحّلت بسعر 1 قبل الإصلاح
SELECT t.id, t.transfer_number, t.from_currency_code, t.to_currency_code,
       t.exchange_rate, t.amount, t.created_at
  FROM public.treasury_transfers t
 WHERE t.from_currency_code = t.to_currency_code
   AND t.from_currency_code <> (SELECT currency FROM public.company_settings WHERE id = 1)
   AND coalesce(t.exchange_rate, 1) = 1
 ORDER BY t.created_at;
