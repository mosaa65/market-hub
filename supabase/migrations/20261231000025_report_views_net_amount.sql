-- ============================================================================
-- 20261231000025_report_views_net_amount.sql
-- نطاق: دقة صافي المبيعات والمشتريات والخصومات في التقارير.
-- ----------------------------------------------------------------------------
-- المشكلة:
--   * التقارير كانت تجمع i.total كـ«صافي مبيعات/مشتريات»، و i.total يشمل الضريبة،
--     فيتضخم الصافي ويتضخم هامش الربح بمقدار الضريبة.
--   * عمود i.discount لا يكتبه الخادم (يبقى 0)؛ خصم رأس الفاتورة يوزَّع داخل total،
--     فكانت «الخصومات» في التقارير صفرًا دائمًا.
--
-- ما يضيفه هذا الترحيل (أعمدة في نهاية العرضين؛ CREATE OR REPLACE يسمح بالإضافة):
--   sales_register.net_amount     صافي السطر = total − tax، وهو نصيب السطر من
--                                 (subtotal − discount) المرحّل لحساب الإيراد.
--   purchase_register.net_amount  مثله للمشتريات.
--   purchase_register.allocated_additional_cost  التكاليف الإضافية المحمّلة على السطر.
--   purchase_register.effective_unit_cost        تكلفة الوحدة الفعلية الداخلة للمخزون.
--
--   للفواتير القديمة التي لم يُوزَّع فيها خصم الرأس على الأسطر يُوزَّع الخصم هنا
--   بنسبة صافي السطر، فيبقى مجموع net_amount = subtotal − discount دائمًا.
--   الخصم في التقرير يُشتق: (الكمية × سعر الوحدة) − net_amount.
--
-- ملاحظات: لا تعديل على البيانات؛ العروض فقط. security_invoker=true كما هو.
-- ============================================================================

BEGIN;

-- ── sales_register ──────────────────────────────────────────────────────────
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
    END AS net_amount
   FROM (((((public.sales_invoice_items i
     JOIN public.sales_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum((x.total - x.tax)), (0)::numeric) AS lines_net
           FROM public.sales_invoice_items x
          WHERE (x.invoice_id = s.id)) inv ON (true))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))));

-- ── purchase_register ───────────────────────────────────────────────────────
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
    COALESCE(i.effective_unit_cost, i.unit_cost) AS effective_unit_cost
   FROM (((((public.purchase_invoice_items i
     JOIN public.purchase_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN LATERAL ( SELECT COALESCE(sum((x.total - x.tax)), (0)::numeric) AS lines_net
           FROM public.purchase_invoice_items x
          WHERE (x.invoice_id = s.id)) inv ON (true))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))));

COMMIT;
NOTIFY pgrst, 'reload schema';
