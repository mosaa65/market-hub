-- ============================================================================
-- 20261231000042_reports_flat_data_sources.sql
-- نطاق: طبقة بيانات التقارير (خطة تطوير التقارير، المهندس 2: S0، S2، S4، S5، S6).
-- ----------------------------------------------------------------------------
-- القاعدة (القسم 6.0 في docs/plans/2026-12-25_plan_reports-erp-completion-team-split-ar.md):
--   قاعدة البيانات تُخزّن وتُفلتر فقط، وكل تجميع وحساب للتقارير يتم في خادم التطبيق.
--   لذلك كل العروض الجديدة هنا مسطحة: صف واحد لكل صف مصدر، ربط JOIN وأعمدة خام،
--   بلا GROUP BY ولا دوال تجميع ولا دوال نوافذ ولا LATERAL ولا CASE تصنيفي ولا دوال أعمال.
--
-- ما يغيّره:
--   S0  purchase_register: يضيف payment_method (إصلاح D1: كان الخادم يطلبه فيفشل كل
--       تقرير مشتريات تجميعي)، وwarehouse_id وcreated_by وpayment_status وsupplier_name.
--   S2  sales_register: يضيف warehouse_id وcreated_by وpayment_status وcustomer_name.
--       الأعمدة في نهاية العرضين فقط، وبقية التعريف منسوخ حرفياً من 20261231000027،
--       فلا يتغير أي عمود قائم ولا قيمته. الحسابات القديمة في العرضين (net_amount،
--       sales_line_cost) تبقى كما هي؛ نقلها قرار مستقل في القسم 11 من الخطة.
--   S4  sales_invoice_register وpurchase_invoice_register: صف لكل رأس فاتورة.
--   S5  sales_return_register وpurchase_return_register (صف لكل بند مرتجع)،
--       وcustomer_receipt_register وsupplier_payment_register (صف لكل سند).
--   S6  customer_ledger_report_rows وsupplier_ledger_report_rows وstock_movement_report_rows.
--
-- الأمان: كل العروض security_invoker=true فتطبّق RLS الجداول المصدر على المستخدم الحالي.
--   القراءة لـ authenticated وservice_role فقط، وتُسحب من anon وPUBLIC صراحة.
-- البيانات: لا تعديل على أي صف. عروض فقط.
-- ============================================================================

BEGIN;

-- ── sales_register (S2) ─────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.sales_register
WITH (security_invoker = true) AS
 SELECT i.id AS invoice_item_id,
    i.invoice_id,
    s.invoice_number,
    s.created_at,
    s.customer_id,
    s.status,
    s.payment_method,
    i.product_id,
    i.description,
    p.name AS item_name,
    p.name_ar AS item_name_ar,
    p.sku,
    i.quantity,
    i.unit_price,
    i.discount,
    i.tax,
    i.total,
    COALESCE(i.line_type,
        CASE
            WHEN (i.product_id IS NULL) THEN 'AD_HOC_SERVICE'::text
            ELSE public.item_line_type(i.product_id, false)
        END) AS line_type,
    COALESCE(i.stock_effect, 'NONE'::text) AS stock_effect,
    i.uom_id,
    public.sales_line_cost(i.product_id, i.invoice_id, i.quantity, i.line_type) AS line_cost,
    COALESCE(i.entered_quantity, i.quantity) AS entered_quantity,
    COALESCE(i.entered_unit_price, i.unit_price) AS entered_unit_price,
    COALESCE(i.uom_conversion_factor, (1)::numeric) AS uom_conversion_factor,
    u.name AS uom_name,
    COALESCE(u.name_ar, u.name) AS uom_name_ar,
    COALESCE(p.base_uom_id, p.unit_id) AS base_uom_id,
    base_u.name AS base_uom_name,
    COALESCE(base_u.name_ar, base_u.name) AS base_uom_name_ar,
    -- بند 14.6: العملة الأصلية للفاتورة (أعمدة مضافة في نهاية العرض).
    COALESCE(s.currency_code, 'YER')::char(3) AS currency_code,
    COALESCE(s.exchange_rate, (1)::numeric) AS exchange_rate,
    COALESCE(i.original_unit_price, i.unit_price) AS original_unit_price,
    COALESCE(i.original_total, i.total) AS original_total,
    -- صافي إيراد السطر بلا ضريبة وبعد نصيبه من خصم رأس الفاتورة = مصدر قيد الإيراد.
    CASE
        WHEN (COALESCE(s.discount, (0)::numeric) > (0)::numeric)
         AND (abs(inv.lines_net - (COALESCE(s.subtotal, (0)::numeric) - s.discount)) > 0.05)
         AND (abs(inv.lines_net - COALESCE(s.subtotal, (0)::numeric)) <= 0.05)
         AND (COALESCE(s.subtotal, (0)::numeric) > (0)::numeric)
        -- فواتير قديمة لم يُوزَّع فيها خصم الرأس على الأسطر: يُوزَّع هنا بنسبة السطر.
        THEN round((i.total - i.tax) * ((1)::numeric - (s.discount / s.subtotal)), 2)
        ELSE (i.total - i.tax)
    END AS net_amount,
    -- 20261231000042 (S2): أعمدة رأس الفاتورة خاماً، بلا أي حساب. تُضاف في النهاية فقط.
    s.warehouse_id,
    s.created_by,
    s.payment_status,
    c.name AS customer_name
   FROM ((((((public.sales_invoice_items i
     JOIN public.sales_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum((x.total - x.tax)), (0)::numeric) AS lines_net
           FROM public.sales_invoice_items x
          WHERE (x.invoice_id = s.id)) inv ON (true))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))))
     LEFT JOIN public.customers c ON ((c.id = s.customer_id)));

-- ── purchase_register (S0) ──────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.purchase_register
WITH (security_invoker = true) AS
 SELECT i.id AS purchase_item_id,
    i.invoice_id,
    s.invoice_number,
    s.created_at,
    s.supplier_id,
    s.status,
    i.product_id,
    p.name AS item_name,
    p.name_ar AS item_name_ar,
    p.sku,
    i.quantity,
    i.unit_cost,
    i.discount,
    i.tax,
    i.total,
    COALESCE(i.line_type,
        CASE
            WHEN (i.product_id IS NULL) THEN 'AD_HOC_SERVICE'::text
            ELSE public.item_line_type(i.product_id, false)
        END) AS line_type,
    COALESCE(i.stock_effect, 'NONE'::text) AS stock_effect,
    (COALESCE(i.stock_effect, 'NONE'::text) = 'STOCK_RECEIPT'::text) AS increases_inventory,
    COALESCE(i.uom_id, p.base_uom_id, p.unit_id) AS uom_id,
    COALESCE(i.entered_quantity, i.quantity) AS entered_quantity,
    COALESCE(i.entered_unit_cost, i.unit_cost) AS entered_unit_cost,
    COALESCE(i.uom_conversion_factor, (1)::numeric) AS uom_conversion_factor,
    u.name AS uom_name,
    COALESCE(u.name_ar, u.name) AS uom_name_ar,
    COALESCE(p.base_uom_id, p.unit_id) AS base_uom_id,
    base_u.name AS base_uom_name,
    COALESCE(base_u.name_ar, base_u.name) AS base_uom_name_ar,
    -- بند 14.6: العملة الأصلية للفاتورة (أعمدة مضافة في نهاية العرض).
    COALESCE(s.currency_code, 'YER')::char(3) AS currency_code,
    COALESCE(s.exchange_rate, (1)::numeric) AS exchange_rate,
    COALESCE(i.original_unit_cost, i.unit_cost) AS original_unit_cost,
    COALESCE(i.original_total, i.total) AS original_total,
    -- صافي قيمة السطر بلا ضريبة وبعد نصيبه من خصم رأس الفاتورة.
    CASE
        WHEN (COALESCE(s.discount, (0)::numeric) > (0)::numeric)
         AND (abs(inv.lines_net - (COALESCE(s.subtotal, (0)::numeric) - s.discount)) > 0.05)
         AND (abs(inv.lines_net - COALESCE(s.subtotal, (0)::numeric)) <= 0.05)
         AND (COALESCE(s.subtotal, (0)::numeric) > (0)::numeric)
        THEN round((i.total - i.tax) * ((1)::numeric - (s.discount / s.subtotal)), 2)
        ELSE (i.total - i.tax)
    END AS net_amount,
    -- التكاليف الإضافية المحمّلة على السطر (شحن/نقل) والتكلفة الفعلية الداخلة للمخزون.
    COALESCE(i.allocated_additional_cost, (0)::numeric) AS allocated_additional_cost,
    COALESCE(i.effective_unit_cost, i.unit_cost) AS effective_unit_cost,
    -- 20261231000042 (S0): إصلاح D1، العمود payment_method كان يطلبه الخادم ولا يوجد في العرض.
    -- أعمدة رأس الفاتورة خاماً، بلا أي حساب. تُضاف في النهاية فقط.
    s.payment_method,
    s.warehouse_id,
    s.created_by,
    s.payment_status,
    sup.name AS supplier_name
   FROM ((((((public.purchase_invoice_items i
     JOIN public.purchase_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum((x.total - x.tax)), (0)::numeric) AS lines_net
           FROM public.purchase_invoice_items x
          WHERE (x.invoice_id = s.id)) inv ON (true))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))))
     LEFT JOIN public.suppliers sup ON ((sup.id = s.supplier_id)));

-- ── رؤوس الفواتير (S4) ──────────────────────────────────────────────────────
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
    s.company_id
   FROM public.sales_invoices s
     LEFT JOIN public.customers c ON c.id = s.customer_id
     LEFT JOIN public.warehouses w ON w.id = s.warehouse_id
     LEFT JOIN public.profiles u ON u.id = s.created_by;

COMMENT ON VIEW public.sales_invoice_register IS
  'مصدر مسطح للتقارير: صف لكل فاتورة بيع. لا حساب فيه؛ المتبقي والتجميع في خادم التطبيق.';

CREATE OR REPLACE VIEW public.purchase_invoice_register
WITH (security_invoker = true) AS
 SELECT s.id AS invoice_id,
    s.invoice_number,
    s.document_number,
    s.created_at,
    s.status,
    s.payment_status,
    s.payment_method,
    s.payment_method_id,
    s.supplier_id,
    sup.name AS supplier_name,
    sup.phone AS supplier_phone,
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
    s.additional_costs_total,
    s.landed_cost_status,
    s.tax_recoverable,
    s.currency_code,
    s.exchange_rate,
    s.base_currency_code,
    s.cashbox_id,
    s.bank_account_id,
    s.payment_reference,
    s.revision_count,
    s.company_id,
    -- القيد المرحّل إن وجد. uq_journal_source_active يضمن قيداً واحداً غير معكوس لكل مصدر،
    -- فالربط المباشر لا يكرر الصفوف. حالة الترحيل وسلامة القيد يحسبها الخادم.
    je.id AS journal_entry_id,
    je.entry_number AS journal_entry_number,
    je.total_debit AS journal_total_debit,
    je.total_credit AS journal_total_credit
   FROM public.purchase_invoices s
     LEFT JOIN public.suppliers sup ON sup.id = s.supplier_id
     LEFT JOIN public.warehouses w ON w.id = s.warehouse_id
     LEFT JOIN public.profiles u ON u.id = s.created_by
     LEFT JOIN public.journal_entries je
       ON je.source_type = 'purchase_invoice'
      AND je.source_id = s.id
      AND je.status = 'POSTED';

COMMENT ON VIEW public.purchase_invoice_register IS
  'مصدر مسطح للتقارير: صف لكل فاتورة شراء مع قيدها المرحّل. لا حساب فيه.';

-- ── المرتجعات (S5) ──────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.sales_return_register
WITH (security_invoker = true) AS
 SELECT ri.id AS return_item_id,
    ri.return_id,
    r.return_number,
    r.document_number,
    r.created_at,
    r.invoice_id,
    inv.invoice_number,
    ri.invoice_item_id,
    r.customer_id,
    c.name AS customer_name,
    r.warehouse_id,
    w.name AS warehouse_name,
    r.refund_method,
    r.payment_method_id,
    r.cashbox_id,
    r.bank_account_id,
    r.created_by,
    u.full_name AS created_by_name,
    ri.product_id,
    p.name AS item_name,
    p.name_ar AS item_name_ar,
    p.sku,
    ri.line_type,
    ri.quantity,
    ri.base_quantity,
    ri.entered_quantity,
    ri.uom_id,
    ri.uom_conversion_factor,
    ri.unit_price,
    ri.entered_unit_price,
    ri.tax,
    ri.total,
    ri.currency_code,
    ri.exchange_rate,
    ri.original_unit_price,
    ri.original_total,
    r.subtotal AS return_subtotal,
    r.tax AS return_tax,
    r.total AS return_total,
    r.cash_refund_amount,
    r.party_settled_amount,
    r.company_id
   FROM public.sales_return_items ri
     JOIN public.sales_returns r ON r.id = ri.return_id
     LEFT JOIN public.sales_invoices inv ON inv.id = r.invoice_id
     LEFT JOIN public.customers c ON c.id = r.customer_id
     LEFT JOIN public.warehouses w ON w.id = r.warehouse_id
     LEFT JOIN public.profiles u ON u.id = r.created_by
     LEFT JOIN public.products p ON p.id = ri.product_id;

COMMENT ON VIEW public.sales_return_register IS
  'مصدر مسطح للتقارير: صف لكل بند مرتجع بيع. طرح المرتجع من بند الفاتورة يتم في الخادم عبر invoice_item_id.';

CREATE OR REPLACE VIEW public.purchase_return_register
WITH (security_invoker = true) AS
 SELECT ri.id AS return_item_id,
    ri.return_id,
    r.return_number,
    r.document_number,
    r.created_at,
    r.invoice_id,
    inv.invoice_number,
    ri.invoice_item_id,
    r.supplier_id,
    sup.name AS supplier_name,
    r.warehouse_id,
    w.name AS warehouse_name,
    r.refund_method,
    r.payment_method_id,
    r.cashbox_id,
    r.bank_account_id,
    r.created_by,
    u.full_name AS created_by_name,
    ri.product_id,
    p.name AS item_name,
    p.name_ar AS item_name_ar,
    p.sku,
    ri.line_type,
    ri.quantity,
    ri.base_quantity,
    ri.entered_quantity,
    ri.uom_id,
    ri.uom_conversion_factor,
    ri.unit_cost,
    ri.entered_unit_cost,
    ri.landed_cost_amount,
    ri.tax,
    ri.total,
    ri.currency_code,
    ri.exchange_rate,
    ri.original_unit_cost,
    ri.original_total,
    r.subtotal AS return_subtotal,
    r.tax AS return_tax,
    r.total AS return_total,
    r.cash_refund_amount,
    r.party_settled_amount,
    r.landed_cost_treatment,
    r.company_id
   FROM public.purchase_return_items ri
     JOIN public.purchase_returns r ON r.id = ri.return_id
     LEFT JOIN public.purchase_invoices inv ON inv.id = r.invoice_id
     LEFT JOIN public.suppliers sup ON sup.id = r.supplier_id
     LEFT JOIN public.warehouses w ON w.id = r.warehouse_id
     LEFT JOIN public.profiles u ON u.id = r.created_by
     LEFT JOIN public.products p ON p.id = ri.product_id;

COMMENT ON VIEW public.purchase_return_register IS
  'مصدر مسطح للتقارير: صف لكل بند مرتجع شراء.';

-- ── السندات (S5) ────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.customer_receipt_register
WITH (security_invoker = true) AS
 SELECT cp.id AS payment_id,
    cp.receipt_number,
    cp.payment_date,
    cp.created_at,
    cp.transaction_type,
    cp.customer_id,
    c.name AS customer_name,
    cp.invoice_id,
    inv.invoice_number,
    cp.amount,
    cp.payment_method,
    cp.payment_method_id,
    cp.payment_reference,
    cp.cashbox_id,
    cb.name_ar AS cashbox_name_ar,
    cp.bank_account_id,
    ba.name_ar AS bank_account_name_ar,
    cp.currency_code,
    cp.exchange_rate,
    cp.original_amount,
    cp.payment_group_id,
    cp.journal_entry_id,
    cp.created_by,
    u.full_name AS created_by_name,
    cp.note
   FROM public.customer_payments cp
     LEFT JOIN public.customers c ON c.id = cp.customer_id
     LEFT JOIN public.sales_invoices inv ON inv.id = cp.invoice_id
     LEFT JOIN public.cashboxes cb ON cb.id = cp.cashbox_id
     LEFT JOIN public.company_bank_accounts ba ON ba.id = cp.bank_account_id
     LEFT JOIN public.profiles u ON u.id = cp.created_by;

COMMENT ON VIEW public.customer_receipt_register IS
  'مصدر مسطح للتقارير: صف لكل سند قبض من عميل.';

CREATE OR REPLACE VIEW public.supplier_payment_register
WITH (security_invoker = true) AS
 SELECT sp.id AS payment_id,
    sp.voucher_number,
    sp.payment_date,
    sp.created_at,
    sp.supplier_id,
    sup.name AS supplier_name,
    sp.amount,
    sp.payment_method,
    sp.account_code,
    sp.cashbox_id,
    cb.name_ar AS cashbox_name_ar,
    sp.bank_account_id,
    ba.name_ar AS bank_account_name_ar,
    sp.currency_code,
    sp.exchange_rate,
    sp.original_amount,
    sp.journal_entry_id,
    sp.created_by,
    u.full_name AS created_by_name,
    sp.notes
   FROM public.supplier_payments sp
     LEFT JOIN public.suppliers sup ON sup.id = sp.supplier_id
     LEFT JOIN public.cashboxes cb ON cb.id = sp.cashbox_id
     LEFT JOIN public.company_bank_accounts ba ON ba.id = sp.bank_account_id
     LEFT JOIN public.profiles u ON u.id = sp.created_by;

COMMENT ON VIEW public.supplier_payment_register IS
  'مصدر مسطح للتقارير: صف لكل سند صرف لمورد.';

-- ── الدفاتر والمخزون (S6) ───────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.customer_ledger_report_rows
WITH (security_invoker = true) AS
 SELECT l.id AS ledger_entry_id,
    l.customer_id,
    c.name AS customer_name,
    c.phone AS customer_phone,
    c.credit_limit,
    c.is_active AS customer_is_active,
    c.is_system AS customer_is_system,
    l.entry_type,
    l.debit,
    l.credit,
    l.occurred_at,
    l.reference_type,
    l.reference_id,
    l.currency_code,
    l.exchange_rate,
    l.original_amount,
    l.created_by,
    l.note
   FROM public.customer_ledger l
     JOIN public.customers c ON c.id = l.customer_id;

COMMENT ON VIEW public.customer_ledger_report_rows IS
  'مصدر مسطح للتقارير: صف لكل حركة في دفتر العميل. الأرصدة والأعمار تُحسب في الخادم.';

CREATE OR REPLACE VIEW public.supplier_ledger_report_rows
WITH (security_invoker = true) AS
 SELECT l.id AS ledger_entry_id,
    l.supplier_id,
    sup.name AS supplier_name,
    sup.phone AS supplier_phone,
    sup.is_active AS supplier_is_active,
    sup.is_system AS supplier_is_system,
    l.entry_type,
    l.debit,
    l.credit,
    l.due_date,
    l.occurred_at,
    l.reference_type,
    l.reference_id,
    l.currency_code,
    l.exchange_rate,
    l.original_amount,
    l.created_by,
    l.note
   FROM public.supplier_ledger l
     JOIN public.suppliers sup ON sup.id = l.supplier_id;

COMMENT ON VIEW public.supplier_ledger_report_rows IS
  'مصدر مسطح للتقارير: صف لكل حركة في دفتر المورد. الأرصدة والأعمار تُحسب في الخادم.';

CREATE OR REPLACE VIEW public.stock_movement_report_rows
WITH (security_invoker = true) AS
 SELECT m.id AS movement_id,
    m.created_at,
    m.product_id,
    p.name AS item_name,
    p.name_ar AS item_name_ar,
    p.sku,
    p.category_id,
    p.min_stock,
    p.base_uom_id,
    m.warehouse_id,
    w.name AS warehouse_name,
    w.name_ar AS warehouse_name_ar,
    m.movement_type,
    m.movement_kind,
    m.quantity,
    m.unit_cost,
    m.total_cost,
    m.reference,
    m.reference_type,
    m.reference_id,
    m.source_type,
    m.source_id,
    m.owner_type,
    m.owner_id,
    m.production_order_id,
    m.adjustment_reason,
    m.uom_id,
    m.entered_quantity,
    m.uom_conversion_factor,
    m.created_by,
    m.note
   FROM public.stock_movements m
     LEFT JOIN public.products p ON p.id = m.product_id
     LEFT JOIN public.warehouses w ON w.id = m.warehouse_id;

COMMENT ON VIEW public.stock_movement_report_rows IS
  'مصدر مسطح للتقارير: صف لكل حركة مخزون. الأرصدة وملخص الحركة تُحسب في الخادم.';

-- ── المنح ───────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v text;
BEGIN
  FOREACH v IN ARRAY ARRAY[
    'sales_register', 'purchase_register',
    'sales_invoice_register', 'purchase_invoice_register',
    'sales_return_register', 'purchase_return_register',
    'customer_receipt_register', 'supplier_payment_register',
    'customer_ledger_report_rows', 'supplier_ledger_report_rows',
    'stock_movement_report_rows'
  ] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', v);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', v);
  END LOOP;
END $$;

COMMIT;
NOTIFY pgrst, 'reload schema';
