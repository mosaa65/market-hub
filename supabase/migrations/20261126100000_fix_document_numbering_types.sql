-- ============================================================================
-- 20261126000001_fix_document_numbering_types.sql
-- إصلاح: أنواع مستندات يستدعيها الباك اند لكن محرّك الترقيم لا يعرفها
--   customer_receipt · supplier_voucher · custody_receipt · production_order
-- الخطأ الظاهر: Unknown document type: customer_receipt
-- (سند القبض/السندات في الخزينة وأوامر الإنتاج وحركات الأمانات)
-- ============================================================================
-- 1) تسلسلات الأرقام (آمنة: IF NOT EXISTS)
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.customer_receipt_seq
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.supplier_voucher_seq
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.custody_receipt_seq
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE SEQUENCE IF NOT EXISTS public.production_order_seq
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

-- ============================================================================
-- 2) تسجيل الأنواع في دالة محرّك الترقيم
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_document_numbering_sequence_name(p_document_type text)
RETURNS text
    LANGUAGE sql
    IMMUTABLE
    SET search_path TO 'public'
    AS $$
  SELECT CASE p_document_type
    WHEN 'sales_invoice'      THEN 'public.sales_invoice_seq'
    WHEN 'purchase_invoice'   THEN 'public.purchase_invoice_seq'
    WHEN 'sales_return'       THEN 'public.sales_return_seq'
    WHEN 'purchase_return'    THEN 'public.purchase_return_seq'
    WHEN 'stock_transfer'     THEN 'public.stock_transfer_seq'
    WHEN 'expense'            THEN 'public.expense_reference_seq'
    WHEN 'quotation'          THEN 'public.quotation_seq'
    WHEN 'purchase_order'     THEN 'public.purchase_order_seq'
    WHEN 'goods_receipt'      THEN 'public.goods_receipt_seq'
    WHEN 'sales_order'        THEN 'public.sales_order_seq'
    WHEN 'customer_payment'   THEN 'public.customer_payment_seq'
    WHEN 'supplier_payment'   THEN 'public.supplier_payment_seq'
    WHEN 'stock_adjustment'   THEN 'public.stock_adjustment_seq'
    WHEN 'milling_intake'     THEN 'public.milling_intake_seq'
    WHEN 'milling_service'    THEN 'public.milling_service_seq'
    WHEN 'journal_entry'      THEN 'public.journal_entry_seq'
    WHEN 'customer_receipt'   THEN 'public.customer_receipt_seq'
    WHEN 'supplier_voucher'   THEN 'public.supplier_voucher_seq'
    WHEN 'custody_receipt'    THEN 'public.custody_receipt_seq'
    WHEN 'production_order'   THEN 'public.production_order_seq'
    ELSE NULL
  END;
$$;

-- ============================================================================
-- 3) صفوف الإعداد (تظهر في شاشة الترقيم الإدارية وتُعطي بادئة/قالب للرقم)
--    Idempotent: ON CONFLICT على فهرس التعبير نفسه المستخدم في البذرة.
-- ============================================================================

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('customer_receipt', 'receipts',   'سند قبض عميل',   'Customer Receipt', 'CRV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'none'),
  ('supplier_voucher', 'payments',   'سند صرف مورد',   'Supplier Voucher', 'SVV', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'none'),
  ('custody_receipt',  'milling',    'سند حركة أمانة', 'Custody Receipt',  'CR',  '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'none'),
  ('production_order', 'production', 'أمر إنتاج',      'Production Order', 'PRO', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'none')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

-- ============================================================================
-- 4) التحقق الذاتي: كل الأنواع التي يستدعيها الباك اند يجب أن تعمل
-- ============================================================================

DO $$
DECLARE
  v_required text[] := ARRAY[
    'sales_invoice', 'sales_return', 'purchase_invoice', 'purchase_return',
    'stock_transfer', 'expense', 'customer_payment', 'supplier_payment',
    'journal_entry', 'milling_intake', 'milling_service',
    'customer_receipt', 'supplier_voucher', 'custody_receipt', 'production_order'
  ];
  v_missing text[];
  v_test text;
BEGIN
  SELECT array_agg(t) INTO v_missing
  FROM unnest(v_required) AS t
  WHERE public.fn_document_numbering_sequence_name(t) IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'أنواع مستندات بلا تسلسل ترقيم: %', array_to_string(v_missing, ', ');
  END IF;

  -- اختبار توليد فعلي ثم مزامنة التسلسل مع أعلى رقم موجود فعلاً
  v_test := public.fn_next_document_number('customer_receipt');
  IF coalesce(v_test, '') = '' THEN
    RAISE EXCEPTION 'fn_next_document_number(customer_receipt) أعاد قيمة فارغة';
  END IF;

  -- مزامنة التسلسلات مع الأرقام الموجودة في القاعدة (إن وُجدت) حتى لا يتكرر رقم
  -- مع مستندات سابقة أُنشئت بأرقام خارج المحرّك.
  PERFORM setval('public.customer_receipt_seq', GREATEST(
    (SELECT COALESCE(MAX(NULLIF(split_part(voucher_number, '-', 4), '')::bigint), 0)
       FROM public.treasury_vouchers WHERE voucher_number LIKE 'CRV-%'),
    (SELECT last_value FROM public.customer_receipt_seq))::bigint, true);

  PERFORM setval('public.supplier_voucher_seq', GREATEST(
    (SELECT COALESCE(MAX(NULLIF(split_part(voucher_number, '-', 4), '')::bigint), 0)
       FROM public.treasury_vouchers WHERE voucher_number LIKE 'SVV-%'),
    (SELECT last_value FROM public.supplier_voucher_seq))::bigint, true);

  PERFORM setval('public.custody_receipt_seq', GREATEST(
    (SELECT COALESCE(MAX(NULLIF(split_part(doc_number, '-', 4), '')::bigint), 0)
       FROM public.custody_ledger WHERE doc_number LIKE 'CR-%'),
    (SELECT last_value FROM public.custody_receipt_seq))::bigint, true);

  PERFORM setval('public.production_order_seq', GREATEST(
    (SELECT COALESCE(MAX(NULLIF(split_part(order_number, '-', 4), '')::bigint), 0)
       FROM public.production_orders WHERE order_number LIKE 'PRO-%'),
    (SELECT last_value FROM public.production_order_seq))::bigint, true);
END $$;
