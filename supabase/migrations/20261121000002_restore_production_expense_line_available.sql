-- Restore the production expense availability helper for installations whose
-- baseline does not include the historical function definition.
-- The production repository also computes this inline so the request path
-- remains compatible while this migration is being rolled out.

CREATE OR REPLACE FUNCTION public.production_expense_line_available(p_expense_line_id uuid)
RETURNS TABLE (
  eligible_amount numeric,
  allocated_amount numeric,
  available_amount numeric,
  expense_account_code text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2),
    coalesce(alloc.allocated_amount, 0)::numeric,
    greatest(
      round(el.net_amount + CASE WHEN ee.tax_recoverable THEN 0 ELSE el.tax_amount END, 2)
        - coalesce(alloc.allocated_amount, 0),
      0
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
    WHERE pa.expense_line_id = el.id
      AND po.status <> 'REVERSED'
  ) alloc ON true
  WHERE el.id = p_expense_line_id
    AND ec.is_active
    AND ec.production_cost_eligible
    AND a.is_active
    AND a.is_postable
    AND a.account_type::text = 'EXPENSE';
$function$;

REVOKE ALL ON FUNCTION public.production_expense_line_available(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_expense_line_available(uuid) TO service_role;
