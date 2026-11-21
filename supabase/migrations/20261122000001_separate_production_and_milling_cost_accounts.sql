BEGIN;

-- Scope is part of the chart of accounts. Production eligibility is no longer
-- a user-editable flag on expense categories.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS costing_scope text NOT NULL DEFAULT 'GENERAL';

ALTER TABLE public.accounts
  DROP CONSTRAINT IF EXISTS accounts_costing_scope_check;
ALTER TABLE public.accounts
  ADD CONSTRAINT accounts_costing_scope_check
  CHECK (costing_scope IN ('GENERAL', 'MANUFACTURING', 'MILLING_SERVICE'));

-- Dedicated posting accounts live under their own chart groups. Existing
-- general accounts (rent, repairs, depreciation, etc.) remain untouched.
INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, is_active, costing_scope, notes)
SELECT v.code, v.name_ar, 'EXPENSE'::public.account_type, p.id,
       true, v.is_postable, true, v.costing_scope, v.notes
  FROM (VALUES
    ('5250', 'تكاليف التصنيع والإنتاج', false, 'MANUFACTURING', 'حساب تجميعي لتكاليف التحويل الخاصة بتصنيع مخزون المنشأة.'),
    ('5350', 'تكاليف خدمة الطحن', false, 'MILLING_SERVICE', 'حساب تجميعي لتكاليف تقديم خدمة طحن حبوب العملاء.')
  ) AS v(code, name_ar, is_postable, costing_scope, notes)
  JOIN public.accounts p ON p.code = CASE WHEN v.code = '5250' THEN '5200' ELSE '5300' END
 WHERE NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = v.code);

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, is_active, costing_scope, notes)
SELECT v.code, v.name_ar, 'EXPENSE'::public.account_type, p.id,
       true, true, true, v.costing_scope, v.notes
  FROM (VALUES
    ('5251', 'أجور عمالة الإنتاج', 'MANUFACTURING', 'أجور العمالة المباشرة للتصنيع والإنتاج.'),
    ('5252', 'طاقة ووقود الإنتاج', 'MANUFACTURING', 'الطاقة والوقود المستهلكان في التصنيع.'),
    ('5253', 'مواد التعبئة المستهلكة في الإنتاج', 'MANUFACTURING', 'مواد التعبئة المستهلكة في إنتاج مخزون المنشأة.'),
    ('5254', 'إيجار مرافق الإنتاج', 'MANUFACTURING', 'الجزء المنسوب إلى مرافق التصنيع وفق أساس توزيع موثق.'),
    ('5255', 'صيانة معدات الإنتاج', 'MANUFACTURING', 'الصيانة المنسوبة مباشرة إلى مرافق ومعدات التصنيع.'),
    ('5351', 'عمالة خدمة الطحن', 'MILLING_SERVICE', 'أجور مرتبطة بتقديم خدمة الطحن.'),
    ('5352', 'طاقة ووقود خدمة الطحن', 'MILLING_SERVICE', 'الطاقة والوقود المرتبطان بتقديم خدمة الطحن.'),
    ('5353', 'صيانة معدات خدمة الطحن', 'MILLING_SERVICE', 'صيانة معدات المطحنة المستخدمة في تقديم الخدمة.'),
    ('5354', 'مواد تشغيل خدمة الطحن', 'MILLING_SERVICE', 'مواد تشغيل مستهلكة لتقديم خدمة الطحن.')
  ) AS v(code, name_ar, costing_scope, notes)
  JOIN public.accounts p ON p.code = CASE WHEN v.code LIKE '525%' THEN '5250' ELSE '5350' END
 WHERE NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.code = v.code);

UPDATE public.accounts
   SET costing_scope = CASE WHEN code LIKE '525%' THEN 'MANUFACTURING'
                            WHEN code LIKE '535%' THEN 'MILLING_SERVICE'
                            ELSE costing_scope END
 WHERE code LIKE '525%' OR code LIKE '535%';

CREATE OR REPLACE FUNCTION public.assign_account_costing_scope_from_parent()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.code = '5250' THEN
    NEW.costing_scope := 'MANUFACTURING';
  ELSIF NEW.code = '5350' THEN
    NEW.costing_scope := 'MILLING_SERVICE';
  ELSIF NEW.parent_id IS NOT NULL THEN
    SELECT p.costing_scope INTO NEW.costing_scope
      FROM public.accounts p WHERE p.id = NEW.parent_id;
    NEW.costing_scope := coalesce(NEW.costing_scope, 'GENERAL');
  ELSE
    NEW.costing_scope := 'GENERAL';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_accounts_costing_scope ON public.accounts;
CREATE TRIGGER trg_accounts_costing_scope
  BEFORE INSERT OR UPDATE ON public.accounts
  FOR EACH ROW EXECUTE FUNCTION public.assign_account_costing_scope_from_parent();

-- Preserve the dedicated legacy production categories but point them at the
-- new production-only posting accounts. Their journal history is unchanged.
UPDATE public.expense_categories c
   SET account_id = a.id,
       production_cost_eligible = false
  FROM public.accounts old_a
  JOIN public.accounts a ON a.code = CASE old_a.code
    WHEN '5211' THEN '5251'
    WHEN '5311' THEN '5252'
    WHEN '5316' THEN '5253'
    WHEN '5313' THEN '5254'
    WHEN '5314' THEN '5255'
  END
 WHERE c.account_id = old_a.id
   AND old_a.code IN ('5211', '5311', '5316', '5313', '5314')
   AND c.production_cost_eligible;

-- Create a single category per dedicated account if a tenant has not yet had
-- the older production category seed applied.
INSERT INTO public.expense_categories
  (name, name_ar, account_id, is_active, sort_order, notes, production_cost_eligible)
SELECT 'COA-' || a.code, a.name_ar, a.id, true, 10, a.notes, false
  FROM public.accounts a
 WHERE a.code IN ('5251', '5252', '5253', '5254', '5255', '5351', '5352', '5353', '5354')
   AND NOT EXISTS (
     SELECT 1 FROM public.expense_categories c WHERE c.account_id = a.id AND c.is_active
   );

-- Remove the deprecated per-category switch as an authority. Keep the column
-- temporarily for compatibility with older clients and historical migrations.
UPDATE public.expense_categories SET production_cost_eligible = false
 WHERE production_cost_eligible;

-- A production order is already the production cost object. Cost centers stay
-- available for analytic reporting but are optional for orders and allocations.
ALTER TABLE public.production_orders ALTER COLUMN cost_center_id DROP NOT NULL;
ALTER TABLE public.production_order_cost_allocations ALTER COLUMN cost_center_id DROP NOT NULL;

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
    AND a.costing_scope = 'MANUFACTURING'
    AND a.is_active AND a.is_postable
    AND a.account_type::text = 'EXPENSE';
$function$;

REVOKE ALL ON FUNCTION public.production_expense_line_available(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.production_expense_line_available(uuid) TO service_role;

COMMIT;
