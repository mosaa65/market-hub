-- ============================================================================
--  20270101000020_sales_invoice_date.sql
--  M2 & M3: عمود تاريخ المستند الفعلي على فواتير المبيعات (sales_invoices.invoice_date)
-- ----------------------------------------------------------------------------
--  • يفصل تاريخ الفاتورة المحاسبي الفعلي عن created_at (لحظة الإدخال).
--  • يعبّئ الفواتير القائمة من created_at بتوقيت Asia/Aden ويضبط مشغّل تعبئة
--    تلقائية عند الإدراج إن لم يُمرّر invoice_date.
--  • يضيف invoice_date إلى عرض sales_invoice_register دون كسر ترتيب الأعمدة.
-- ============================================================================

BEGIN;

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS invoice_date date;

UPDATE public.sales_invoices
   SET invoice_date = (created_at AT TIME ZONE 'Asia/Aden')::date
 WHERE invoice_date IS NULL;

ALTER TABLE public.sales_invoices
  ALTER COLUMN invoice_date SET DEFAULT (now() AT TIME ZONE 'Asia/Aden')::date,
  ALTER COLUMN invoice_date SET NOT NULL;

CREATE INDEX IF NOT EXISTS ix_sales_invoices_invoice_date
  ON public.sales_invoices (invoice_date);

CREATE OR REPLACE FUNCTION public.tg_set_sales_invoice_date()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.invoice_date IS NULL THEN
    NEW.invoice_date := (COALESCE(NEW.created_at, now()) AT TIME ZONE 'Asia/Aden')::date;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_invoices_default_date ON public.sales_invoices;
CREATE TRIGGER trg_sales_invoices_default_date
  BEFORE INSERT ON public.sales_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_set_sales_invoice_date();

CREATE OR REPLACE VIEW public.sales_invoice_register
WITH (security_invoker = true) AS
 SELECT s.id AS invoice_id,
    s.invoice_number,
    s.document_number,
    s.created_at,
    s.status,
    s.payment_status,
    s.payment_method,
    s.payment_method_id,
    s.customer_id,
    c.name AS customer_name,
    c.phone AS customer_phone,
    s.walk_in_name,
    s.warehouse_id,
    w.name AS warehouse_name,
    w.name_ar AS warehouse_name_ar,
    s.created_by,
    u.full_name AS created_by_name,
    s.subtotal,
    s.discount,
    s.tax,
    s.total,
    s.paid,
    s.advance_applied,
    s.in_kind_applied,
    s.currency_code,
    s.exchange_rate,
    s.base_currency_code,
    s.cashbox_id,
    s.bank_account_id,
    s.payment_reference,
    s.revision_count,
    s.company_id,
    s.invoice_date
   FROM public.sales_invoices s
     LEFT JOIN public.customers c ON c.id = s.customer_id
     LEFT JOIN public.warehouses w ON w.id = s.warehouse_id
     LEFT JOIN public.profiles u ON u.id = s.created_by;

COMMENT ON COLUMN public.sales_invoices.invoice_date IS
  'تاريخ الفاتورة التشغيلي الفعلي (YYYY-MM-DD بتوقيت المنشأة) منفصل عن لحظة الإنشاء created_at.';

NOTIFY pgrst, 'reload schema';
COMMIT;
