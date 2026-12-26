-- ============================================================================
-- 20261231000044_reports_fetch_indexes.sql
-- نطاق: فهارس جلب صفوف التقارير (خطة تطوير التقارير، المهندس 2: S3، PF2).
-- ----------------------------------------------------------------------------
-- التقارير تجمع في الخادم، لكن الفلترة تبقى في قاعدة البيانات. هذه الفهارس تخدم
-- فلاتر الفترة والطرف والحالة والمستودع والصنف، وربط البنود برؤوسها، حتى لا يُمسح
-- الجدول كاملاً عند كل تقرير.
--
-- IF NOT EXISTS داخل معاملة عادية، وليس CONCURRENTLY: مدقق
-- scripts/checks/check-migrations-order.mjs يرفض أي ترحيل لا يعمل داخل معاملة.
-- على قاعدة كبيرة جداً قد يقفل الإنشاء الكتابة على الجدول لثوانٍ؛ يُطبَّق خارج الذروة.
-- لا تعديل على البيانات.
-- ============================================================================

BEGIN;

-- المبيعات
CREATE INDEX IF NOT EXISTS ix_sales_invoices_created_at
  ON public.sales_invoices (created_at);
CREATE INDEX IF NOT EXISTS ix_sales_invoices_customer_created_at
  ON public.sales_invoices (customer_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_invoices_status_created_at
  ON public.sales_invoices (status, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_invoices_warehouse_created_at
  ON public.sales_invoices (warehouse_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_invoice_items_invoice
  ON public.sales_invoice_items (invoice_id);

-- المشتريات
CREATE INDEX IF NOT EXISTS ix_purchase_invoices_created_at
  ON public.purchase_invoices (created_at);
CREATE INDEX IF NOT EXISTS ix_purchase_invoices_supplier_created_at
  ON public.purchase_invoices (supplier_id, created_at);
CREATE INDEX IF NOT EXISTS ix_purchase_invoices_status_created_at
  ON public.purchase_invoices (status, created_at);
CREATE INDEX IF NOT EXISTS ix_purchase_invoice_items_invoice
  ON public.purchase_invoice_items (invoice_id);

-- المرتجعات
CREATE INDEX IF NOT EXISTS ix_sales_returns_created_at
  ON public.sales_returns (created_at);
CREATE INDEX IF NOT EXISTS ix_sales_returns_invoice
  ON public.sales_returns (invoice_id);
CREATE INDEX IF NOT EXISTS ix_sales_returns_customer_created_at
  ON public.sales_returns (customer_id, created_at);
CREATE INDEX IF NOT EXISTS ix_sales_return_items_return
  ON public.sales_return_items (return_id);
CREATE INDEX IF NOT EXISTS ix_purchase_returns_created_at
  ON public.purchase_returns (created_at);
CREATE INDEX IF NOT EXISTS ix_purchase_returns_invoice
  ON public.purchase_returns (invoice_id);
CREATE INDEX IF NOT EXISTS ix_purchase_returns_supplier_created_at
  ON public.purchase_returns (supplier_id, created_at);
CREATE INDEX IF NOT EXISTS ix_purchase_return_items_return
  ON public.purchase_return_items (return_id);

-- المخزون
CREATE INDEX IF NOT EXISTS ix_stock_movements_product_created_at
  ON public.stock_movements (product_id, created_at);
CREATE INDEX IF NOT EXISTS ix_stock_movements_created_at
  ON public.stock_movements (created_at);

-- السندات والدفاتر
CREATE INDEX IF NOT EXISTS ix_customer_payments_payment_date
  ON public.customer_payments (payment_date);
CREATE INDEX IF NOT EXISTS ix_supplier_payments_payment_date
  ON public.supplier_payments (payment_date);
CREATE INDEX IF NOT EXISTS ix_customer_ledger_occurred_at
  ON public.customer_ledger (occurred_at);
CREATE INDEX IF NOT EXISTS ix_supplier_ledger_occurred_at
  ON public.supplier_ledger (occurred_at);

COMMIT;
