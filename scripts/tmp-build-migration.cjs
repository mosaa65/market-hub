const fs = require("fs");

const legacyPath = "supabase/migrations_legacy/9918_phase2_production_contract_hardening.sql";
const legacy = fs.readFileSync(legacyPath, "utf8");
const start = legacy.indexOf("CREATE OR REPLACE FUNCTION public.production_order_cost_detail(p_order_id uuid)");
const end = legacy.indexOf("$function$;", start) + "$function$;".length;
let fn = legacy.slice(start, end);

// 1) created_at + warehouse/center names in the order object
fn = fn.replace(
  "      'production_date', v_order.production_date,\n      'status', v_order.status,",
  "      'production_date', v_order.production_date,\n      'created_at', v_order.created_at,\n      'status', v_order.status,",
);
fn = fn.replace(
  "      'warehouse_id', v_order.warehouse_id,\n      'cost_center_id', v_order.cost_center_id,",
  "      'warehouse_id', v_order.warehouse_id,\n      'warehouse_name', (SELECT coalesce(w.name_ar, w.name) FROM public.warehouses w WHERE w.id = v_order.warehouse_id),\n      'cost_center_id', v_order.cost_center_id,\n      'cost_center_name', (SELECT coalesce(cc.name_ar, cc.name) FROM public.expense_cost_centers cc WHERE cc.id = v_order.cost_center_id),",
);

// 2) cost_sources: LEFT JOIN the expense document (direct costs always have one)
fn = fn.replace(
  "        JOIN public.expense_entries e ON e.id = a.expense_entry_id",
  "        LEFT JOIN public.expense_entries e ON e.id = a.expense_entry_id",
);

// 3) journals: include direct-cost payment entries
fn = fn.replace(
  "       WHERE (je.source_type IN ('production_material_issue', 'production_completion')",
  "       WHERE (je.source_type IN ('production_material_issue', 'production_completion', 'production_direct_cost_payment')",
);

// 4) the staff check must not break service-role calls
fn = fn.replace(
  "  IF v_user IS NULL OR NOT public.is_staff(v_user) THEN",
  "  IF v_user IS NOT NULL AND NOT public.is_staff(v_user) THEN",
);

const file = `-- ==============================================================================
-- 20261130000001_production_read_functions.sql
--
-- يعيد تعريف دالتي قراءة الإنتاج المطلوبتين لواجهة السجل والتفاصيل. نسختهما
-- لم تكن موجودة على قاعدة الإنتاج الحالية، فكانت تفاصيل التشغيلة ترجع إجماليات
-- فقط بلا مواد ولا نواتج، والسجل لا يحمل وقت التشغيلة.
--
--   1. production_order_cost_detail(uuid)  — تفاصيل التكلفة JSONB (مواد/مصادر/
--      نواتج/فاقد/قيود/مستبعدات/ملخص) مطابقة لعقد الواجهة.
--   2. production_order_history(integer)   — سجل خفيف + created_at للوقت.
--
-- قراءة فقط، SECURITY DEFINER، ولموظف الشركة.
-- ملاحظة: expense_entries يستخدم العمود reference (لا entry_number)؛ أي مرجع
-- يظهر للمستخدم في هذه الدالة هو reference.
-- ==============================================================================

BEGIN;

-- ── 1. تفاصيل تكلفة أمر الإنتاج ──────────────────────────────────────────────
${fn}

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
`;

fs.writeFileSync("supabase/migrations/20261130000001_production_read_functions.sql", file, "utf8");
console.log("written", file.length);
