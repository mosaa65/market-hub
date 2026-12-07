-- ============================================================================
-- 20261207000002_guard_supplier_payments_cash_supplier.sql
-- منع إصدار سندات صرف للمورد النقدي في جدول سندات الصرف على مستوى قاعدة البيانات
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_supplier_payment_cash_supplier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_is_system boolean;
  v_name text;
  v_system_key text;
BEGIN
  SELECT is_system, name, system_key
    INTO v_is_system, v_name, v_system_key
    FROM public.suppliers
   WHERE id = NEW.supplier_id;

  IF coalesce(v_is_system, false) = true
     OR v_system_key = 'CASH_SUPPLIER'
     OR v_name IN ('مورد نقدي', 'Cash Supplier', 'cash supplier', 'walk-in supplier') THEN
    RAISE EXCEPTION 'لا يمكن إصدار سند صرف للمورد النقدي؛ المورد النقدي معاملاته نقدية وفورية دائمًا ورصيده صفر ولا يحمل ذممًا دائنة'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_supplier_payment_cash_supplier ON public.supplier_payments;
CREATE TRIGGER trg_guard_supplier_payment_cash_supplier
  BEFORE INSERT OR UPDATE ON public.supplier_payments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_supplier_payment_cash_supplier();

COMMIT;
