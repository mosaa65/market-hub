-- =============================================================================
-- إصلاح: فواتير خدمة الطحن تظهر «غير مرحّلة» في دفتر الأستاذ رغم ترحيلها.
--
-- السبب: العرض invoice_ledger_status كان يبحث فقط عن قيد مصدره
-- source_type = 'sales_invoice' ومعرّفه = معرّف الفاتورة. أما سندات خدمة الطحن
-- فتُنشئ فاتورة مبيعات مرتبطة (milling_service_documents.sales_invoice_id)
-- لكن قيدها يُرحَّل بمصدر 'milling_service_document' ومعرّف المستند نفسه.
--
-- الحل: اعتبار الفاتورة مرحّلة إذا وُجد قيد غير معكوس لها مباشرة، أو لمستند
-- الطحن المرتبط بها. واختيار قيد واحد فقط (الأحدث) لمنع تكرار الصفوف.
-- الفواتير صفرية القيمة بلا قيد لا تحتاج ترحيلًا فتُصنَّف NEVER_POSTS.
-- =============================================================================

CREATE OR REPLACE VIEW public.invoice_ledger_status WITH (security_invoker = 'true') AS
SELECT
  si.id AS invoice_id,
  si.invoice_number,
  (si.status)::text AS invoice_status,
  si.total,
  si.paid,
  si.tax,
  (si.payment_method)::text AS payment_method,
  je.id AS journal_entry_id,
  je.entry_number,
  CASE
    WHEN je.id IS NOT NULL THEN 'POSTED'::text
    WHEN si.status = ANY (ARRAY['draft'::public.invoice_status, 'cancelled'::public.invoice_status])
      THEN 'NEVER_POSTS'::text
    WHEN COALESCE(si.total, 0) = 0 THEN 'NEVER_POSTS'::text
    ELSE 'NOT_POSTED'::text
  END AS ledger_state,
  CASE
    WHEN je.id IS NOT NULL AND je.total_debit <> je.total_credit THEN 'UNBALANCED'::text
    ELSE 'OK'::text
  END AS integrity
FROM public.sales_invoices si
LEFT JOIN LATERAL (
  SELECT e.id, e.entry_number, e.total_debit, e.total_credit
  FROM public.journal_entries e
  WHERE e.status <> 'REVERSED'::text
    AND (
      (e.source_type = 'sales_invoice'::text AND e.source_id = si.id)
      OR (
        e.source_type = 'milling_service_document'::text
        AND e.source_id IN (
          SELECT d.id FROM public.milling_service_documents d WHERE d.sales_invoice_id = si.id
        )
      )
    )
  ORDER BY e.created_at DESC
  LIMIT 1
) je ON true;

GRANT SELECT ON TABLE public.invoice_ledger_status TO authenticated;
GRANT SELECT ON TABLE public.invoice_ledger_status TO service_role;
