-- 20261119000001_sync_moving_average_cost_price.sql
-- ============================================================================
-- تصحيح محاسبي: مزامنة متوسط التكلفة المتحرك للمنتجات من طبقات التكلفة (item_cost_layers)
-- يضمن أن تكلفة المنتجات التامة الناتجة عن التشغيلات والتكاليف الصناعية تدخل مباشرة في
-- متوسط التكلفة المرجح لبطاقة الصنف ولا تتحول لمصروف إلا عند البيع (COGS).
-- ============================================================================

BEGIN;

-- 1. تحديث البيانات التاريخية: مزامنة تكلفة الصنف مع المتوسط المرجح الفعلي الحالي
UPDATE public.products p
   SET cost_price = round(c.total_val / c.total_qty, 4),
       updated_at = now()
  FROM (
    SELECT product_id,
           sum(quantity) AS total_qty,
           sum(total_value) AS total_val
      FROM public.item_cost_layers
     WHERE owner_type = 'COMPANY'
     GROUP BY product_id
    HAVING sum(quantity) > 0 AND sum(total_value) > 0
  ) c
 WHERE p.id = c.product_id
   AND (p.cost_price IS NULL OR abs(p.cost_price - round(c.total_val / c.total_qty, 4)) > 0.0001);

-- 2. دالة وتريجر لمزامنة cost_price تلقائيًا عند أي حركة مخزنية تؤثر على طبقات التكلفة
CREATE OR REPLACE FUNCTION public.sync_product_cost_price_from_layer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_avg_cost numeric;
BEGIN
  IF (TG_OP = 'DELETE') THEN
    SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 4) ELSE NULL END
      INTO v_avg_cost
      FROM public.item_cost_layers
     WHERE product_id = OLD.product_id AND owner_type = 'COMPANY';

    IF v_avg_cost IS NOT NULL AND v_avg_cost > 0 THEN
      UPDATE public.products SET cost_price = v_avg_cost, updated_at = now() WHERE id = OLD.product_id;
    END IF;
    RETURN OLD;
  ELSE
    IF NEW.owner_type = 'COMPANY' THEN
      SELECT CASE WHEN sum(quantity) > 0 THEN round(sum(total_value) / sum(quantity), 4) ELSE NULL END
        INTO v_avg_cost
        FROM public.item_cost_layers
       WHERE product_id = NEW.product_id AND owner_type = 'COMPANY';

      IF v_avg_cost IS NOT NULL AND v_avg_cost > 0 THEN
        UPDATE public.products SET cost_price = v_avg_cost, updated_at = now() WHERE id = NEW.product_id;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_product_cost_price ON public.item_cost_layers;

CREATE TRIGGER trg_sync_product_cost_price
AFTER INSERT OR UPDATE OF quantity, total_value OR DELETE ON public.item_cost_layers
FOR EACH ROW
EXECUTE FUNCTION public.sync_product_cost_price_from_layer();

COMMIT;
