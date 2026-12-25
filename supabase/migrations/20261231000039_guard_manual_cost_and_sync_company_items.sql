-- ==============================================================================
-- 20261231000039_guard_manual_cost_and_sync_company_items.sql
--
-- 1) حماية تكلفة الصنف من التعديل اليدوي حين يكون له رصيد.
--    تكلفة الصنف (`products.cost_price`) هي المتوسط المتحرك لطبقات تكلفة الشركة
--    (`item_cost_layers`). تعديلها يدوياً والصنف له رصيد لا يغيّر الطبقات، فيمسحه
--    محرك المخزون عند أول حركة تالية ويُنتج فرقاً بين تكلفة الصنف وقيمة المخزون.
--    القرار المعتمد: التعديل اليدوي مسموح فقط عندما يكون رصيد الشركة صفراً.
--    الكتابات المسموحة دائماً:
--      • من محرك المخزون (يضبط `app.cost_source = 'stock_engine'` داخل المعاملة).
--      • من الـ trigger الذي يزامن التكلفة من الطبقات (pg_trigger_depth() > 1).
--      • قيمة تساوي المتوسط الحالي للطبقات (لا تغيّر شيئاً فعلياً).
--
-- 2) مزامنة `company_items` مع `products`.
--    كل الشاشات والتقارير تقرأ `COALESCE(company_items.default_cost, products.cost_price)`
--    و`COALESCE(company_items.default_sale_price, products.sale_price)`، ولا يوجد ما
--    يحدّث `company_items`، فكانت أي قيمة قديمة فيه تُخفي تعديلات الصنف ونتائج الشراء.
--    من الآن: كلما تغيّرت تكلفة الصنف أو سعر بيعه يُحدَّث الحقل المقابل في
--    `company_items` إن كان مضبوطاً، وتُصحَّح القيم القديمة مرة واحدة هنا.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_manual_product_cost_edit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_qty numeric;
  v_avg numeric;
BEGIN
  IF NEW.cost_price IS NOT DISTINCT FROM OLD.cost_price THEN
    RETURN NEW;
  END IF;

  IF pg_trigger_depth() > 1
     OR coalesce(current_setting('app.cost_source', true), '') = 'stock_engine' THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(sum(l.quantity), 0),
         CASE WHEN sum(l.quantity) > 0 THEN round(sum(l.total_value) / sum(l.quantity), 9) END
    INTO v_qty, v_avg
    FROM public.item_cost_layers l
   WHERE l.product_id = NEW.id
     AND l.owner_type = 'COMPANY';

  IF v_qty = 0 THEN
    RETURN NEW;
  END IF;

  IF v_avg IS NOT NULL AND round(coalesce(NEW.cost_price, 0), 9) = v_avg THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'P0001',
    MESSAGE = 'لا يمكن تعديل تكلفة صنف له رصيد في المخزون؛ التكلفة تُحسب تلقائياً من المشتريات (المتوسط المتحرك). يمكن تعديلها يدوياً فقط عندما يكون الرصيد صفراً.',
    HINT = 'PRODUCT_COST_LOCKED_BY_STOCK';
END;
$$;

DROP TRIGGER IF EXISTS products_guard_manual_cost_edit ON public.products;
CREATE TRIGGER products_guard_manual_cost_edit
  BEFORE UPDATE OF cost_price ON public.products
  FOR EACH ROW
  WHEN (NEW.cost_price IS DISTINCT FROM OLD.cost_price)
  EXECUTE FUNCTION public.guard_manual_product_cost_edit();

CREATE OR REPLACE FUNCTION public.sync_company_items_from_product()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  UPDATE public.company_items ci
     SET default_cost = CASE
           WHEN ci.default_cost IS NOT NULL AND NEW.cost_price IS DISTINCT FROM OLD.cost_price
             THEN NEW.cost_price
           ELSE ci.default_cost
         END,
         default_sale_price = CASE
           WHEN ci.default_sale_price IS NOT NULL AND NEW.sale_price IS DISTINCT FROM OLD.sale_price
             THEN NEW.sale_price
           ELSE ci.default_sale_price
         END
   WHERE ci.item_id = NEW.id
     AND (
       (ci.default_cost IS NOT NULL AND NEW.cost_price IS DISTINCT FROM OLD.cost_price)
       OR (ci.default_sale_price IS NOT NULL AND NEW.sale_price IS DISTINCT FROM OLD.sale_price)
     );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_sync_company_items ON public.products;
CREATE TRIGGER products_sync_company_items
  AFTER UPDATE OF cost_price, sale_price ON public.products
  FOR EACH ROW
  WHEN (NEW.cost_price IS DISTINCT FROM OLD.cost_price
        OR NEW.sale_price IS DISTINCT FROM OLD.sale_price)
  EXECUTE FUNCTION public.sync_company_items_from_product();

-- تصحيح لمرة واحدة: القيم المخزنة في company_items تتبع الصنف.
UPDATE public.company_items ci
   SET default_cost = p.cost_price
  FROM public.products p
 WHERE p.id = ci.item_id
   AND ci.default_cost IS NOT NULL
   AND coalesce(p.cost_price, 0) > 0
   AND ci.default_cost IS DISTINCT FROM p.cost_price;

UPDATE public.company_items ci
   SET default_sale_price = p.sale_price
  FROM public.products p
 WHERE p.id = ci.item_id
   AND ci.default_sale_price IS NOT NULL
   AND coalesce(p.sale_price, 0) > 0
   AND ci.default_sale_price IS DISTINCT FROM p.sale_price;

REVOKE ALL ON FUNCTION public.guard_manual_product_cost_edit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_company_items_from_product() FROM PUBLIC, anon, authenticated;

COMMIT;
