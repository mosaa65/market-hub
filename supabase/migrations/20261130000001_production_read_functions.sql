-- ==============================================================================
-- 20261130000001_production_read_functions.sql
--
-- يعيد تعريف دالتي قراءة الإنتاج اللازمتين لواجهة السجل ونافذة التفاصيل. نسختهما
-- لم تكن موجودة على قاعدة الإنتاج الحالية، فكانت نافذة التفاصيل تعرض إجماليات
-- فقط بلا مواد خام ولا نواتج، والسجل بلا وقت للتشغيلة.
--
--   1. production_order_cost_detail(uuid) — تفاصيل التكلفة JSONB.
--   2. production_order_history(integer)  — سجل خفيف + created_at.
--
-- قراءة فقط، SECURITY DEFINER، ولموظفي الشركة.
-- ملاحظة: expense_entries يستخدم العمود reference (لا entry_number)؛ كل مرجع
-- يظهر هنا هو reference.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.production_order_cost_detail(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_order public.production_orders%ROWTYPE;
  v_materials jsonb := '[]'::jsonb;
  v_cost_sources jsonb := '[]'::jsonb;
  v_outputs jsonb := '[]'::jsonb;
  v_losses jsonb := '[]'::jsonb;
  v_journals jsonb := '[]'::jsonb;
  v_excluded jsonb := '[]'::jsonb;
  v_sub_material numeric := 0;
  v_sub_conversion numeric := 0;
  v_total_wip numeric := 0;
  v_variance numeric := 0;
BEGIN
  IF v_user IS NOT NULL AND NOT public.is_staff(v_user) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية قراءة أمر الإنتاج';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'معرّف أمر الإنتاج مطلوب' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_order FROM public.production_orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'أمر الإنتاج غير موجود' USING ERRCODE = 'P0002';
  END IF;

  SELECT coalesce(sum(m.total_cost), 0) INTO v_sub_material
    FROM public.production_order_materials m
   WHERE m.production_order_id = v_order.id;

  SELECT coalesce(sum(a.amount), 0) INTO v_sub_conversion
    FROM public.production_order_cost_allocations a
   WHERE a.production_order_id = v_order.id;

  v_total_wip := round(v_sub_material + v_sub_conversion, 2);
  v_variance := round(
    v_total_wip - coalesce(v_order.output_cost, 0) - coalesce(v_order.abnormal_loss_cost, 0), 2);

  -- المواد المصروفة (مع دفعات كل مادة)
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord, row_id), '[]'::jsonb) INTO v_materials
    FROM (
      SELECT m.created_at AS ord, m.id AS row_id,
             jsonb_build_object(
               'id', m.id,
               'product_id', m.product_id,
               'product_name', coalesce(p.name_ar, p.name),
               'entered_quantity', m.entered_quantity,
               'entered_uom', eu.short_name,
               'base_quantity', m.base_quantity,
               'base_uom', bu.short_name,
               'uom_conversion_factor', m.uom_conversion_factor,
               'mass_kg', m.mass_kg,
               'unit_cost', m.unit_cost,
               'total_cost', m.total_cost,
               'inventory_account_code', m.inventory_account_code,
               'stock_movement_id', m.stock_movement_id,
               'batches', coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                          'batch_id', a.batch_id,
                          'batch_number', pb.batch_number,
                          'base_quantity', a.base_quantity)
                        ORDER BY pb.batch_number)
                   FROM public.production_order_batch_allocations a
                   JOIN public.product_batches pb ON pb.id = a.batch_id
                  WHERE a.material_id = m.id), '[]'::jsonb)
             ) AS row_json
        FROM public.production_order_materials m
        JOIN public.products p ON p.id = m.product_id
        LEFT JOIN public.units eu ON eu.id = m.uom_id
        LEFT JOIN public.units bu ON bu.id = m.base_uom_id
       WHERE m.production_order_id = v_order.id
    ) s;

  -- المصروفات والتكاليف المحملة على التشغيلة
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord, row_id), '[]'::jsonb) INTO v_cost_sources
    FROM (
      SELECT a.created_at AS ord, a.id AS row_id,
             jsonb_build_object(
               'id', a.id,
               'expense_line_id', a.expense_line_id,
               'expense_entry_id', a.expense_entry_id,
               'reference', e.reference,
               'expense_date', e.expense_date,
               'category', coalesce(c.name_ar, c.name),
               'expense_account_code', a.expense_account_code,
               'amount', a.amount,
               'allocation_basis', a.allocation_basis,
               'note', a.note,
               'journal_entry_id', a.journal_entry_id
             ) AS row_json
        FROM public.production_order_cost_allocations a
        LEFT JOIN public.expense_entries e ON e.id = a.expense_entry_id
        LEFT JOIN public.expense_lines el ON el.id = a.expense_line_id
        LEFT JOIN public.expense_categories c ON c.id = el.category_id
       WHERE a.production_order_id = v_order.id
    ) s;

  -- النواتج التامة والنواتج الجانبية
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord, row_id), '[]'::jsonb) INTO v_outputs
    FROM (
      SELECT o.created_at AS ord, o.id AS row_id,
             jsonb_build_object(
               'id', o.id,
               'product_id', o.product_id,
               'product_name', coalesce(p.name_ar, p.name),
               'item_class', p.item_class,
               'entered_quantity', o.entered_quantity,
               'entered_uom', eu.short_name,
               'base_quantity', o.base_quantity,
               'base_uom', bu.short_name,
               'mass_kg', o.mass_kg,
               'allocation_value_per_base', o.allocation_value_per_base,
               'allocation_weight', round(o.base_quantity * o.allocation_value_per_base, 6),
               'allocated_cost', o.allocated_cost,
               'actual_stock_cost', o.actual_stock_cost,
               'unit_cost', o.unit_cost,
               'inventory_account_code', o.inventory_account_code,
               'batch_id', o.batch_id,
               'batch_number', o.batch_number,
               'expiry_date', o.expiry_date,
               'stock_movement_id', o.stock_movement_id
             ) AS row_json
        FROM public.production_order_outputs o
        JOIN public.products p ON p.id = o.product_id
        LEFT JOIN public.units eu ON eu.id = o.uom_id
        LEFT JOIN public.units bu ON bu.id = o.base_uom_id
       WHERE o.production_order_id = v_order.id
    ) s;

  -- الفاقد
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord, row_id), '[]'::jsonb) INTO v_losses
    FROM (
      SELECT l.created_at AS ord, l.id AS row_id,
             jsonb_build_object(
               'id', l.id,
               'loss_type', l.loss_type,
               'quantity', l.quantity,
               'uom', u.short_name,
               'mass_kg', l.mass_kg,
               'reason', l.reason,
               'charged_cost', CASE
                 WHEN l.loss_type = 'ABNORMAL' AND coalesce(v_order.abnormal_loss_cost, 0) > 0
                 THEN round(
                   v_order.abnormal_loss_cost * l.mass_kg
                   / nullif((
                       SELECT sum(x.mass_kg) FROM public.production_order_losses x
                        WHERE x.production_order_id = v_order.id
                          AND x.loss_type = 'ABNORMAL'), 0), 2)
                 ELSE 0 END
             ) AS row_json
        FROM public.production_order_losses l
        LEFT JOIN public.units u ON u.id = l.uom_id
       WHERE l.production_order_id = v_order.id
    ) s;

  -- القيود المحاسبية المرتبطة (صرف المواد، التكاليف المباشرة، الإقفال، التحميلات)
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord, row_id), '[]'::jsonb) INTO v_journals
    FROM (
      SELECT je.created_at AS ord, je.id AS row_id,
             jsonb_build_object(
               'id', je.id,
               'entry_number', je.entry_number,
               'entry_date', je.entry_date,
               'memo', je.memo,
               'source_type', je.source_type,
               'status', je.status
             ) AS row_json
        FROM public.journal_entries je
       WHERE (je.source_type IN ('production_material_issue',
                                 'production_completion',
                                 'production_direct_cost_payment')
              AND je.source_id = v_order.id)
          OR je.id IN (
              SELECT a.journal_entry_id
                FROM public.production_order_cost_allocations a
               WHERE a.production_order_id = v_order.id
                 AND a.journal_entry_id IS NOT NULL)
    ) s;

  -- مصروفات مستبعدة من التحميل على هذه التشغيلة
  SELECT coalesce(jsonb_agg(row_json ORDER BY ord DESC, reference), '[]'::jsonb) INTO v_excluded
    FROM (
      SELECT e.expense_date AS ord, e.reference,
             jsonb_build_object(
               'expense_line_id', l.id,
               'expense_entry_id', e.id,
               'reference', e.reference,
               'expense_date', e.expense_date,
               'category', coalesce(c.name_ar, c.name),
               'net_amount', l.net_amount,
               'tax_amount', l.tax_amount,
               'tax_recoverable', coalesce(e.tax_recoverable, false),
               'cost_center_matches',
                 (coalesce(l.cost_center_id, e.cost_center_id) IS NOT DISTINCT FROM v_order.cost_center_id),
               'category_eligible', (coalesce(aa.costing_scope, '') = 'MANUFACTURING'),
               'reason', CASE
                 WHEN coalesce(aa.costing_scope, '') <> 'MANUFACTURING'
                   THEN 'تصنيف غير مؤهل للرسملة'
                 WHEN e.status::text NOT IN ('POSTED', 'PARTIALLY_PAID', 'PAID', 'CLOSED')
                   THEN 'المصروف غير مرحّل'
                 WHEN e.expense_date > v_order.production_date
                   THEN 'تاريخ المصروف بعد تاريخ التشغيلة'
                 WHEN coalesce(l.cost_center_id, e.cost_center_id) IS DISTINCT FROM v_order.cost_center_id
                   THEN 'مركز تكلفة مختلف'
                 WHEN l.net_amount <= 0
                   THEN 'صافي السطر غير موجب'
                 ELSE NULL END
             ) AS row_json
        FROM public.expense_lines l
        JOIN public.expense_entries e ON e.id = l.entry_id
        LEFT JOIN public.expense_categories c ON c.id = l.category_id
        LEFT JOIN public.accounts aa ON aa.id = c.account_id
       WHERE e.expense_date <= v_order.production_date
         AND (coalesce(aa.costing_scope, '') <> 'MANUFACTURING'
              OR coalesce(l.cost_center_id, e.cost_center_id) IS DISTINCT FROM v_order.cost_center_id)
    ) s;

  RETURN jsonb_build_object(
    'order', jsonb_build_object(
      'id', v_order.id,
      'order_number', v_order.order_number,
      'production_date', v_order.production_date,
      'created_at', v_order.created_at,
      'status', v_order.status,
      'warehouse_id', v_order.warehouse_id,
      'warehouse_name', (SELECT coalesce(w.name_ar, w.name)
                           FROM public.warehouses w WHERE w.id = v_order.warehouse_id),
      'cost_center_id', v_order.cost_center_id,
      'cost_center_name', (SELECT coalesce(cc.name_ar, cc.name)
                             FROM public.expense_cost_centers cc WHERE cc.id = v_order.cost_center_id),
      'material_cost', v_order.material_cost,
      'conversion_cost', v_order.conversion_cost,
      'total_cost', v_order.total_cost,
      'output_cost', v_order.output_cost,
      'abnormal_loss_cost', v_order.abnormal_loss_cost,
      'reversed_at', v_order.reversed_at,
      'reversal_reason', v_order.reversal_reason,
      'completed_at', v_order.completed_at,
      'notes', v_order.notes
    ),
    'materials', v_materials,
    'cost_sources', v_cost_sources,
    'outputs', v_outputs,
    'losses', v_losses,
    'journals', v_journals,
    'excluded_expenses', v_excluded,
    'summary', jsonb_build_object(
      'wip_debit', round(coalesce((
        SELECT sum(jl.debit)
          FROM public.journal_lines jl
          JOIN public.journal_entries je ON je.id = jl.entry_id
         WHERE je.source_type IN ('production_material_issue', 'production_completion')
           AND je.source_id = v_order.id
           AND jl.account_id = (SELECT id FROM public.accounts WHERE code = '1312')
      ), 0), 2),
      'wip_credit', round(coalesce((
        SELECT sum(jl.credit)
          FROM public.journal_lines jl
          JOIN public.journal_entries je ON je.id = jl.entry_id
         WHERE je.source_type IN ('production_material_issue', 'production_completion')
           AND je.source_id = v_order.id
           AND jl.account_id = (SELECT id FROM public.accounts WHERE code = '1312')
      ), 0), 2),
      'conversion_from_expenses', round(v_sub_conversion, 2),
      'unallocated_conversion', round(coalesce(v_order.conversion_cost, 0) - v_sub_conversion, 2),
      'material_subtotal', round(v_sub_material, 2),
      'conversion_subtotal', round(v_sub_conversion, 2),
      'wip_total_from_parts', v_total_wip,
      'rounding_variance', v_variance,
      'wip_balanced', (v_total_wip = coalesce(v_order.total_cost, 0) AND abs(v_variance) < 0.01),
      'allocation_basis', 'RELATIVE_SALES_VALUE'
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.production_order_cost_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_cost_detail(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.production_order_cost_detail(uuid) IS
  'تفاصيل تكلفة أمر إنتاج: المواد والمصادر المحملة والنواتج والفاقد والقيود. مرجع المصروف هو expense_entries.reference.';

-- ── 2. سجل أوامر الإنتاج ─────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.production_order_history(integer);

CREATE FUNCTION public.production_order_history(p_limit integer DEFAULT 250)
RETURNS TABLE (
  id uuid,
  order_number text,
  production_date date,
  created_at timestamptz,
  status text,
  warehouse_id uuid,
  cost_center_id uuid,
  material_cost numeric,
  conversion_cost numeric,
  total_cost numeric,
  output_cost numeric,
  abnormal_loss_cost numeric,
  notes text,
  completed_at timestamptz,
  reversed_at timestamptz,
  reversal_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 250), 1), 500);
BEGIN
  IF v_user IS NOT NULL AND NOT public.is_staff(v_user) THEN
    RAISE EXCEPTION 'ليس لديك صلاحية قراءة سجل الإنتاج';
  END IF;
  RETURN QUERY
    SELECT o.id, o.order_number, o.production_date, o.created_at, o.status, o.warehouse_id,
           o.cost_center_id, o.material_cost, o.conversion_cost, o.total_cost,
           o.output_cost, o.abnormal_loss_cost, o.notes, o.completed_at,
           o.reversed_at, o.reversal_reason
      FROM public.production_orders o
     ORDER BY o.created_at DESC
     LIMIT v_limit;
END;
$function$;

REVOKE ALL ON FUNCTION public.production_order_history(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_history(integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.production_order_history(integer) IS
  'سجل أوامر الإنتاج للعرض: الأعمدة الأساسية + created_at (وقت الترحيل) بحد أقصى 500 سطر.';

COMMIT;

NOTIFY pgrst, 'reload schema';
