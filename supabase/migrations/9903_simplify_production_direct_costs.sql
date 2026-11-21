BEGIN;

-- Production costs are kept under cost of sales, not under employee wages.
UPDATE public.accounts p
   SET parent_id = parent.id,
       notes = 'حساب تجميعي للتكاليف المباشرة القابلة للإسناد إلى تصنيع مخزون المنشأة.'
  FROM public.accounts parent
 WHERE p.code = '5250'
   AND parent.code = '5100'
   AND p.parent_id IS DISTINCT FROM parent.id;

-- Make the two production-only accounts explicit: shared electricity remains
-- a general expense, while packaging charged here must not already be stocked.
UPDATE public.accounts
   SET name_ar = CASE code
         WHEN '5252' THEN 'وقود وديزل مباشر للإنتاج'
         WHEN '5253' THEN 'مواد تعبئة غير مخزنية للإنتاج'
       END,
       notes = CASE code
         WHEN '5252' THEN 'وقود يمكن قياسه وربطه مباشرة بتشغيلة إنتاج واحدة.'
         WHEN '5253' THEN 'مواد تعبئة مستهلكة غير مدارة كمخزون ومخصصة لتشغيلة واحدة.'
       END
 WHERE code IN ('5252', '5253');

-- Rent and maintenance stay ordinary period expenses. Keep the old accounts
-- inactive for historical journal references, and remove their categories
-- from new production entries.
UPDATE public.accounts
   SET is_active = false,
       notes = 'حساب تاريخي غير مستخدم في تحميل تكاليف التشغيلة؛ تسجل التكاليف المشتركة كمصروفات عامة.'
 WHERE code IN ('5254', '5255') AND is_active;

UPDATE public.expense_categories c
   SET is_active = false,
       production_cost_eligible = false
  FROM public.accounts a
 WHERE a.id = c.account_id
   AND a.code IN ('5254', '5255')
   AND c.is_active;

-- Restore a general maintenance category without changing the historical
-- category previously linked to account 5255.
INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, production_cost_eligible, notes)
SELECT 'General maintenance and repairs', 'صيانة وإصلاح عامة', 50, true, a.id, false,
       'مصروف فترة للصيانة المشتركة وغير المنسوبة مباشرة إلى تشغيلة واحدة.'
  FROM public.accounts a
 WHERE a.code = '5314'
   AND a.account_type::text = 'EXPENSE'
   AND a.is_active
   AND a.is_postable
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       is_active = true,
       account_id = EXCLUDED.account_id,
       production_cost_eligible = false,
       notes = EXCLUDED.notes;

-- The previous costing setup may have moved the only category for these
-- ordinary bills to production-only accounts. Restore general choices.
INSERT INTO public.expense_categories
  (name, name_ar, sort_order, is_active, account_id, production_cost_eligible, notes)
SELECT v.name, v.name_ar, v.sort_order, true, a.id, false, v.notes
  FROM (VALUES
    ('General electricity and utilities', 'كهرباء ومرافق عامة', 51,
     'كهرباء ومرافق مشتركة تسجل مصروف فترة ولا توزع على تشغيلات الإنتاج.'),
    ('General packaging consumables', 'مواد تعبئة عامة غير مخزنية', 52,
     'مواد تعبئة للاستخدام العام لا تخص تشغيلة واحدة مباشرة.')
  ) AS v(name, name_ar, sort_order, notes)
  JOIN public.accounts a ON a.code = CASE v.name
    WHEN 'General electricity and utilities' THEN '5311'
    WHEN 'General packaging consumables' THEN '5316'
  END
 WHERE a.account_type::text = 'EXPENSE'
   AND a.is_active
   AND a.is_postable
   AND NOT EXISTS (
     SELECT 1 FROM public.expense_categories c
      WHERE c.account_id = a.id AND c.is_active
   )
ON CONFLICT (name) DO UPDATE
   SET name_ar = EXCLUDED.name_ar,
       is_active = true,
       account_id = EXCLUDED.account_id,
       production_cost_eligible = false,
       notes = EXCLUDED.notes;

UPDATE public.expense_categories
   SET production_cost_eligible = false
 WHERE production_cost_eligible;

-- Only directly measurable labor, fuel, and non-stock packaging are
-- available as optional production-run costs.
CREATE OR REPLACE FUNCTION public.production_expense_line_available(p_expense_line_id uuid)
RETURNS TABLE (
  eligible_amount numeric,
  allocated_amount numeric,
  available_amount numeric,
  expense_account_code text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT
    round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2),
    coalesce(alloc.allocated_amount, 0)::numeric,
    greatest(
      round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2)
        - coalesce(alloc.allocated_amount, 0), 0
    )::numeric,
    a.code::text
  FROM public.expense_lines el
  JOIN public.expense_entries ee ON ee.id = el.entry_id
  JOIN public.expense_categories ec ON ec.id = el.category_id
  JOIN public.accounts a ON a.id = ec.account_id
  LEFT JOIN LATERAL (
    SELECT sum(pa.amount) AS allocated_amount
      FROM public.production_order_cost_allocations pa
      JOIN public.production_orders po ON po.id = pa.production_order_id
     WHERE pa.expense_line_id = el.id AND po.status <> 'REVERSED'
  ) alloc ON true
  WHERE el.id = p_expense_line_id
    AND ec.is_active
    AND a.code IN ('5251', '5252', '5253')
    AND a.costing_scope = 'MANUFACTURING'
    AND a.is_active AND a.is_postable
    AND a.account_type::text = 'EXPENSE';
$function$;

REVOKE ALL ON FUNCTION public.production_expense_line_available(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_expense_line_available(uuid) TO service_role;

COMMIT;
