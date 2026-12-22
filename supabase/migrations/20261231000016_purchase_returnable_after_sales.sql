-- ============================================================================
-- 20261231000016_purchase_returnable_after_sales.sql
--
-- الكمية القابلة للإرجاع من كل سطر في فاتورة مشتريات بعد خصم ما بيع منها.
--
-- كانت شاشة المرتجع والخادم يسمحان بإرجاع كامل كمية السطر (ناقص المرتجع سابقًا)
-- حتى لو بيع جزء من البضاعة بعد شرائها، فيخرج من المخزون ما لم يعد موجودًا.
--
-- القاعدة (بالوحدة الأساسية):
--   المباع من الفاتورة = صافي مبيعات الصنف من مستودع الفاتورة بعد دخول بضاعتها
--                        للمخزون (فواتير البيع − مرتجعات البيع − عكس تعديل البيع)،
--                        يوزَّع على أسطر الصنف بالترتيب، بحد أقصى المتبقي من كل سطر.
--   القابل للإرجاع     = كمية السطر − المرتجع سابقًا − المباع منه.
--
-- الأصناف التي لا تدخل المخزون (خدمات/مصروفات) لا يُخصم منها مبيع.
-- قراءة فقط، SECURITY DEFINER، لموظفي المتجر؛ يستخدمها الخادم وشاشة المرتجع.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.purchase_invoice_returnable_quantities(p_invoice_id uuid)
RETURNS TABLE (
  invoice_item_id uuid,
  product_id uuid,
  invoice_quantity numeric,
  returned_quantity numeric,
  sold_quantity numeric,
  returnable_quantity numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_warehouse_id uuid;
BEGIN
  IF v_user IS NOT NULL AND NOT public.is_staff(v_user) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية قراءة فاتورة المشتريات';
  END IF;
  IF p_invoice_id IS NULL THEN
    RAISE EXCEPTION 'معرّف فاتورة المشتريات مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT pi.warehouse_id INTO v_warehouse_id
    FROM public.purchase_invoices pi
   WHERE pi.id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH lines AS (
    SELECT pii.id,
           pii.product_id,
           coalesce(pii.quantity, 0)::numeric AS qty,
           row_number() OVER (PARTITION BY pii.product_id ORDER BY pii.id) AS rn
      FROM public.purchase_invoice_items pii
     WHERE pii.invoice_id = p_invoice_id
  ),
  returned AS (
    -- نفس قاعدة الخادم: سطر المرتجع المرتبط بسطره، والمرتجعات القديمة بلا سطر
    -- تُخصم من كل سطر للصنف نفسه احتياطًا.
    SELECT l.id,
           coalesce((
             SELECT sum(pri.quantity)
               FROM public.purchase_return_items pri
               JOIN public.purchase_returns pr ON pr.id = pri.return_id
              WHERE pr.invoice_id = p_invoice_id
                AND (pri.invoice_item_id = l.id
                     OR (pri.invoice_item_id IS NULL AND pri.product_id = l.product_id))
           ), 0)::numeric AS qty
      FROM lines l
  ),
  received AS (
    -- لحظة دخول بضاعة الفاتورة إلى المخزون لكل صنف.
    SELECT sm.product_id, min(sm.created_at) AS received_at
      FROM public.stock_movements sm
     WHERE sm.source_type = 'purchase_invoice'
       AND sm.source_id = p_invoice_id
       AND sm.quantity > 0
     GROUP BY sm.product_id
  ),
  sold AS (
    SELECT r.product_id,
           greatest(0, -coalesce(sum(sm.quantity), 0))::numeric AS qty
      FROM received r
      JOIN public.stock_movements sm
        ON sm.product_id = r.product_id
       AND sm.warehouse_id = v_warehouse_id
       AND sm.owner_type = 'COMPANY'
       AND sm.created_at > r.received_at
       AND sm.source_type IN ('sales_invoice', 'sales_invoice_edit_reversal', 'sales_return')
     GROUP BY r.product_id
  ),
  base AS (
    SELECT l.id,
           l.product_id,
           l.qty,
           least(l.qty, rt.qty) AS returned_qty,
           greatest(0, l.qty - rt.qty) AS open_qty,
           coalesce(s.qty, 0) AS sold_total,
           l.rn
      FROM lines l
      JOIN returned rt ON rt.id = l.id
      LEFT JOIN sold s ON s.product_id = l.product_id
  ),
  alloc AS (
    SELECT b.*,
           coalesce(sum(b.open_qty) OVER (
             PARTITION BY b.product_id ORDER BY b.rn
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ), 0) AS prior_open
      FROM base b
  )
  SELECT a.id,
         a.product_id,
         round(a.qty, 6),
         round(a.returned_qty, 6),
         round(least(a.open_qty, greatest(0, a.sold_total - a.prior_open)), 6),
         round(a.open_qty - least(a.open_qty, greatest(0, a.sold_total - a.prior_open)), 6)
    FROM alloc a
   ORDER BY a.product_id, a.rn;
END;
$function$;

COMMENT ON FUNCTION public.purchase_invoice_returnable_quantities(uuid) IS
  'الكمية القابلة للإرجاع من كل سطر في فاتورة مشتريات بالوحدة الأساسية بعد خصم المرتجع سابقًا وما بيع من بضاعتها.';

REVOKE ALL ON FUNCTION public.purchase_invoice_returnable_quantities(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_invoice_returnable_quantities(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
