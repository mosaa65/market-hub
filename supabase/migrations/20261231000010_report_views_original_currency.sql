-- ============================================================================
-- 20261231000010_report_views_original_currency.sql
-- نطاق: العملات المتعددة — بند المتابعة 14.6: إظهار العملة الأصلية في تقارير
--        المستندات (سجل المبيعات/سجل المشتريات).
-- ----------------------------------------------------------------------------
-- ما يضيفه هذا الترحيل:
--   أعمدة العملة في العرضين sales_register و purchase_register:
--     * currency_code       عملة الفاتورة (char(3)، افتراضي العملة الأساسية)
--     * exchange_rate       السعر المجمّد (1 للعملة الأساسية)
--     * original_unit_price السعر الأصلي للوحدة (sales_register)
--     * original_unit_cost  التكلفة الأصلية للوحدة (purchase_register)
--     * original_total      إجمالي البند بالعملة الأصلية
--
--   المبالغ الأساسية (unit_price, unit_cost, total) لا تتغير — تبقى بالأساسي.
--   الأعمدة تُضاف في نهاية قائمة الأعمدة (CREATE OR REPLACE VIEW يسمح بالإضافة).
--   قيم افتراضية آمنة للصفوف القديمة: العملة الأساسية للفاتورة، سعر 1، والأصل = الأساسي.
--
-- ملاحظات:
--   * لا تعديل على البيانات؛ العروض فقط.
--   * security_invoker=true يُحافظ عليه (كالعرضين الحاليين).
--   * قابل للتكرار (CREATE OR REPLACE VIEW).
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
    COALESCE(i.original_total, i.total) AS original_total
   FROM ((((public.sales_invoice_items i
     JOIN public.sales_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))));

COMMENT ON VIEW public.sales_register IS
  'Invoice register: quantity/unit_price/total remain base-currency values; entered_quantity/entered_unit_price and UoM labels preserve the document unit; currency_code/exchange_rate/original_unit_price/original_total expose the original invoice currency (item 14.6).';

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
    COALESCE(i.original_total, i.total) AS original_total
   FROM ((((public.purchase_invoice_items i
     JOIN public.purchase_invoices s ON ((s.id = i.invoice_id)))
     LEFT JOIN public.products p ON ((p.id = i.product_id)))
     LEFT JOIN public.units u ON ((u.id = COALESCE(i.uom_id, p.base_uom_id, p.unit_id))))
     LEFT JOIN public.units base_u ON ((base_u.id = COALESCE(p.base_uom_id, p.unit_id))));

COMMENT ON VIEW public.purchase_register IS
  'Invoice register: quantity/unit_cost/total remain base-currency values; entered_quantity/entered_unit_cost and UoM labels preserve the document unit; currency_code/exchange_rate/original_unit_cost/original_total expose the original invoice currency (item 14.6).';

COMMIT;
NOTIFY pgrst, 'reload schema';
