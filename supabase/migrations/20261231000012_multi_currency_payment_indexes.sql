-- فهارس كشف المدفوعات حسب الطرف والعملة والتاريخ.
-- migration قابلة لإعادة التنفيذ ولا تغيّر القيم الأساسية الموجودة.
BEGIN;

CREATE INDEX IF NOT EXISTS ix_customer_payments_party_currency_date
  ON public.customer_payments (customer_id, currency_code, created_at);

CREATE INDEX IF NOT EXISTS ix_customer_payment_splits_payment_currency_date
  ON public.customer_payment_splits (payment_id, currency_code, occurred_at);

CREATE INDEX IF NOT EXISTS ix_supplier_payments_party_currency_date
  ON public.supplier_payments (supplier_id, currency_code, created_at);

CREATE INDEX IF NOT EXISTS ix_payment_splits_document_currency_date
  ON public.payment_splits (document_id, currency_code, occurred_at);

COMMIT;
