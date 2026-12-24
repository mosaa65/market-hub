-- ============================================================================
-- 20261231000034_landed_cost_currency.sql
-- نطاق: بند 2.6 — عملة مستقلة وسعر صرف ومبلغ أصلي لكل بند تكلفة وصول (Landed Cost)
--       مع فرض قاعدة تطابق عملة الوعاء المالي (نفس حارس 2.3).
-- * إضافات فقط، قابلة للتكرار (IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS).
-- ============================================================================

BEGIN;

ALTER TABLE public.landed_cost_items
  ADD COLUMN IF NOT EXISTS currency_code char(3),
  ADD COLUMN IF NOT EXISTS exchange_rate numeric(18,6) DEFAULT 1,
  ADD COLUMN IF NOT EXISTS original_amount numeric(18,2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_landed_cost_items_exchange_rate_pos'
      AND conrelid = 'public.landed_cost_items'::regclass
  ) THEN
    ALTER TABLE public.landed_cost_items
      ADD CONSTRAINT chk_landed_cost_items_exchange_rate_pos
      CHECK (exchange_rate IS NULL OR exchange_rate > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_landed_cost_items_original_amount_nonneg'
      AND conrelid = 'public.landed_cost_items'::regclass
  ) THEN
    ALTER TABLE public.landed_cost_items
      ADD CONSTRAINT chk_landed_cost_items_original_amount_nonneg
      CHECK (original_amount IS NULL OR original_amount >= 0);
  END IF;
END
$$;

COMMENT ON COLUMN public.landed_cost_items.currency_code IS
  'عملة دفع بند التكلفة الإضافية (ISO 4217) — NULL يعني العملة الأساسية/توافق خلفي.';
COMMENT ON COLUMN public.landed_cost_items.exchange_rate IS
  'سعر الصرف المجمّد لبند التكلفة مقابل العملة الأساسية عند الترحيل (> 0).';
COMMENT ON COLUMN public.landed_cost_items.original_amount IS
  'قيمة بند التكلفة بعملة الدفع الأصلية قبل التحويل إلى العملة الأساسية.';

-- حارس قاعدة البيانات: عملة فعّالة، سعر صرف موجب، وتطابق عملة البند مع عملة الوعاء (صندوق/بنك).
CREATE OR REPLACE FUNCTION public.tg_landed_cost_items_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر الصرف في بند تكلفة الوصول يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  IF coalesce(NEW.payment_method, 'cash') <> 'credit' THEN
    PERFORM public.fn_assert_movement_vessel_currency(
      NEW.currency_code::text,
      NEW.cashbox_id,
      NEW.bank_account_id
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_landed_cost_items_currency_guard ON public.landed_cost_items;
CREATE TRIGGER trg_landed_cost_items_currency_guard
  BEFORE INSERT OR UPDATE ON public.landed_cost_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_landed_cost_items_currency_guard();

COMMIT;
