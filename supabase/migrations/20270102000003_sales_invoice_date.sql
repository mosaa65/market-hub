-- ============================================================================
--  20270102000003_sales_invoice_date.sql
--  M2 & M3 (جزء 1/2): عمود تاريخ المستند الفعلي على فواتير المبيعات
--                     (sales_invoices.invoice_date) + التعبئة الرجعية.
-- ----------------------------------------------------------------------------
--  • يفصل تاريخ الفاتورة المحاسبي الفعلي عن created_at (لحظة الإدخال).
--  • يعبّئ الفواتير القائمة من created_at بتوقيت Asia/Aden.
--
--  ⚠ تُركت القيود (SET DEFAULT / SET NOT NULL) والمشغّل والعرض لملف لاحق
--  (20270102000005): على sales_invoices مشغّل قيد مؤجّل (DEFERRABLE INITIALLY
--  DEFERRED)، فإن UPDATE في هذه المعاملة يُطلق أحداثاً معلّقة، وأي ALTER TABLE
--  على نفس الجدول في نفس المعاملة يفشل بـ "pending trigger events" (55006).
-- ============================================================================

BEGIN;

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS invoice_date date;

UPDATE public.sales_invoices
   SET invoice_date = (created_at AT TIME ZONE 'Asia/Aden')::date
 WHERE invoice_date IS NULL;

COMMENT ON COLUMN public.sales_invoices.invoice_date IS
  'تاريخ الفاتورة التشغيلي الفعلي (YYYY-MM-DD بتوقيت المنشأة) منفصل عن لحظة الإنشاء created_at.';

COMMIT;
