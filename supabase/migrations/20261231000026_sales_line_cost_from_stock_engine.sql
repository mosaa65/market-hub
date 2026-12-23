-- ============================================================================
-- 20261231000026_sales_line_cost_from_stock_engine.sql
-- نطاق: دقة تكلفة البضاعة المباعة في التقارير (sales_register.line_cost).
-- ----------------------------------------------------------------------------
-- المشكلة:
--   كانت public.sales_line_cost تبحث عن حركة صرف الفاتورة بالأعمدة القديمة
--   reference_type/reference_id وتقرأ unit_cost، بينما محرك المخزون الحالي
--   (backend StockEngine.postStockDelta) يسجّل الحركة بـ source_type='sales_invoice'
--   و source_id = معرّف الفاتورة، ويحفظ القيمة الفعلية في total_cost.
--   النتيجة: لا تُوجد حركة، فتعود التكلفة NULL، ويعرضها التقرير صفرًا، ويظهر
--   هامش ربح 100% مضلل — رغم أن قيد تكلفة البضاعة المباعة في الأستاذ صحيح.
--
-- النظام المتفق عليه (نفس مصدر قيد COGS وشاشة ربح الفاتورة):
--   تكلفة السطر = مجموع total_cost لحركات الصرف الفعالة للفاتورة لهذا الصنف
--                 × (كمية السطر بوحدة الأساس ÷ مجموع كميات الصنف في الفاتورة).
--   أي أن الصنف المكرر في أكثر من سطر يتقاسم تكلفته الفعلية بنسبة الكمية،
--   وحركات المراجعات السابقة (sales_invoice_superseded) لا تُحسب.
--   ثم: التكلفة المعيارية المعلنة (STANDARD) فقط كبديل، وإلا NULL = «غير محسوبة».
--   الخدمات تعود 0 (ليست مفقودة).
--
-- ملاحظات: لا تعديل على البيانات؛ الدالة فقط. التوقيع والصلاحيات كما هي.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sales_line_cost(
  p_item_id uuid,
  p_invoice_id uuid,
  p_quantity numeric,
  p_line_type text DEFAULT NULL::text
) RETURNS numeric
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_issued_cost numeric;
  v_issued_qty  numeric;
  v_lines_qty   numeric;
  v_legacy_unit numeric;
  v_costing     public.costing_method;
  v_reference   numeric;
BEGIN
  -- سطر خدمة لا يحمل تكلفة مخزنية؛ هذه قيمة صحيحة وليست مفقودة.
  IF p_item_id IS NULL OR p_line_type IN ('SERVICE', 'AD_HOC_SERVICE') THEN
    RETURN 0;
  END IF;

  -- (أ) التكلفة الفعلية لما خرج من المخزون لهذه الفاتورة — نفس مصدر قيد COGS.
  SELECT sum(m.total_cost), sum(abs(m.quantity))
    INTO v_issued_cost, v_issued_qty
  FROM public.stock_movements m
  WHERE m.product_id = p_item_id
    AND m.source_type = 'sales_invoice'
    AND m.source_id = p_invoice_id
    AND m.quantity < 0
    AND m.total_cost IS NOT NULL;

  IF v_issued_cost IS NOT NULL AND coalesce(v_issued_qty, 0) > 0 THEN
    -- توزيع تكلفة الصنف على أسطره في الفاتورة بنسبة الكمية الأساسية.
    SELECT sum(i.quantity)
      INTO v_lines_qty
    FROM public.sales_invoice_items i
    WHERE i.invoice_id = p_invoice_id
      AND i.product_id = p_item_id
      AND coalesce(i.stock_effect, 'STOCK_ISSUE') <> 'NONE';

    IF coalesce(v_lines_qty, 0) <= 0 THEN
      v_lines_qty := v_issued_qty;
    END IF;

    RETURN round(v_issued_cost * coalesce(p_quantity, 0) / v_lines_qty, 2);
  END IF;

  -- (ب) حركات قديمة سُجّلت بالأعمدة السابقة reference_type/reference_id.
  SELECT m.unit_cost
    INTO v_legacy_unit
  FROM public.stock_movements m
  WHERE m.product_id = p_item_id
    AND m.reference_id = p_invoice_id
    AND m.reference_type = 'sales_invoice'
    AND m.movement_kind = 'ISSUE'
    AND m.unit_cost IS NOT NULL
  ORDER BY m.created_at DESC
  LIMIT 1;

  IF v_legacy_unit IS NOT NULL THEN
    RETURN round(coalesce(p_quantity, 0) * v_legacy_unit, 2);
  END IF;

  -- (ج) لا حركة: التكلفة المعيارية المعلنة فقط بديل مشروع لأن المنشأة اختارتها صراحة.
  SELECT COALESCE(ci.costing_method, p.costing_method),
         COALESCE(ci.default_cost, p.cost_price)
    INTO v_costing, v_reference
  FROM public.products p
  LEFT JOIN public.company_items ci
    ON ci.item_id = p.id AND ci.company_id = 1 AND ci.is_active
  WHERE p.id = p_item_id;

  IF v_costing = 'STANDARD' AND v_reference IS NOT NULL THEN
    RETURN round(coalesce(p_quantity, 0) * v_reference, 2);
  END IF;

  -- (د) غير معروفة: NULL عمدًا، لا تخمين.
  RETURN NULL;
END $$;

-- CREATE OR REPLACE يحافظ على صلاحيات الدالة الحالية كما هي.

COMMIT;
NOTIFY pgrst, 'reload schema';
