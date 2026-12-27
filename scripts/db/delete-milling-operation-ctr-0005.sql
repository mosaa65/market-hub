 -- حذف جذري نظيف لعملية الطحن CTR-2026-12-0005 وكل آثارها.
-- يشغَّل بعد العكس الذري الناجح (reversed_at ليس NULL) وقِبلَه نسخة احتياطية pg_dump.
BEGIN;
-- حرس stock_movements يمنع أي كتابة خارج محرك المخزون؛ نعطّله مؤقتًا لهذا الحذف الجذري فقط.
SET LOCAL session_replication_role = replica;

-- المرحلة 1: الحذف بترتيب الأبناء ثم الآباء.
-- 1. بذور الأجور المسبقة المرتبطة بالعملية
DELETE FROM public.milling_fee_prepaid_ledger
 WHERE source_id = (SELECT operation_id FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005');

-- 2. حركات الأمانة الثلاث للعملية
DELETE FROM public.custody_ledger WHERE doc_number = 'CTR-2026-12-0005';

-- 3. سطور مواد التعبئة والفاتورة المرتبطة والطلب
DELETE FROM public.milling_operation_packaging
 WHERE operation_id = (SELECT operation_id FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005');
DELETE FROM public.milling_operation_requests
 WHERE operation_id = (SELECT operation_id FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005');

-- 4. الفاتورة وبنودها ودفعاتها وذمة العميل المرتبطة بها فقط
-- سجل العملية-الفاتورة يُحذف قبل الفاتورة نفسها (قيد مفتاح أجنبي).
DELETE FROM public.customer_ledger
 WHERE reference_id = (SELECT sales_invoice_id FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005');
DELETE FROM public.customer_payment_splits
 WHERE invoice_id = (SELECT sales_invoice_id FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005');
DELETE FROM public.sales_invoice_items
 WHERE invoice_id = (SELECT sales_invoice_id FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005');
DELETE FROM public.milling_operation_invoices WHERE operation_number = 'CTR-2026-12-0005';
DELETE FROM public.sales_invoices
 WHERE id = '1e99d312-3db4-4cac-9a09-bc85fd73992a'::uuid;

-- 5. حركات المخزون وطبقات التكلفة المرتبطة بالعملية أو بالفاتورة
DELETE FROM public.stock_movements
 WHERE source_id::text IN (
   (SELECT operation_id::text FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005'),
   (SELECT coalesce(sales_invoice_id::text,'') FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005'));

DELETE FROM public.item_cost_transactions
 WHERE source_id::text IN (
   (SELECT operation_id::text FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005'),
   (SELECT coalesce(sales_invoice_id::text,'') FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005'));

DELETE FROM public.costing_audit_log
 WHERE source_id::text IN (
   (SELECT operation_id::text FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005'),
   (SELECT coalesce(sales_invoice_id::text,'') FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005'));

-- 6. القيود اليومية وسطورها (للعملية وللفاتورة)
DELETE FROM public.journal_lines
 WHERE entry_id IN (
   SELECT id FROM public.journal_entries
    WHERE source_id::text IN (
      (SELECT operation_id::text FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005'),
      (SELECT coalesce(sales_invoice_id::text,'') FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005')));
DELETE FROM public.journal_entries
 WHERE source_id::text IN (
   (SELECT operation_id::text FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005'),
   (SELECT coalesce(sales_invoice_id::text,'') FROM public.milling_operation_invoices WHERE operation_number='CTR-2026-12-0005'));

-- 7. سجل التعديلات وسجل التدقيق
DELETE FROM public.invoice_revisions WHERE document_number = 'CTR-2026-12-0005';
DELETE FROM public.audit_logs WHERE entity_id = (SELECT operation_id FROM public.milling_operation_costs WHERE operation_number='CTR-2026-12-0005');

-- 8. أخيرًا: صف العملية نفسه
DELETE FROM public.milling_operation_costs WHERE operation_number = 'CTR-2026-12-0005';

COMMIT;
