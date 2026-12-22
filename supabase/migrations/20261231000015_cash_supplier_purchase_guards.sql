-- ============================================================================
-- 20261231000015_cash_supplier_purchase_guards.sql
--
-- المورد النقدي للنظام (system_key = CASH_SUPPLIER) معاملاته نقدية وفورية دائمًا
-- ورصيده صفر. هذا الترحيل يمنع على مستوى قاعدة البيانات أي مسار يجعل له علينا
-- ذمة أو يجعل لنا عنده رصيدًا، كخط دفاع ثانٍ بعد فحوص الخادم:
--
--   1. public.is_cash_supplier(uuid)           — تعريف موحّد للمورد النقدي.
--   2. guard_purchase_invoice_cash_supplier     — لا فاتورة شراء آجلة (كليًا أو جزئيًا).
--   3. guard_purchase_return_cash_supplier      — لا مرتجع مشتريات على حسابه؛ يُسترد نقدًا.
--
-- الفواتير التاريخية الآجلة على المورد النقدي لا تُرفض عند سدادها أو إرجاعها؛
-- المشغّل يرفض فقط ما يزيد المتبقي عليها أو يُنشئها آجلة.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.is_cash_supplier(p_supplier_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    (SELECT coalesce(s.is_system, false) OR s.system_key = 'CASH_SUPPLIER'
       FROM public.suppliers s
      WHERE s.id = p_supplier_id),
    false
  );
$$;

COMMENT ON FUNCTION public.is_cash_supplier(uuid) IS
  'يتحقق أن المورد هو المورد النقدي للنظام (is_system أو CASH_SUPPLIER).';

REVOKE ALL ON FUNCTION public.is_cash_supplier(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_cash_supplier(uuid) TO authenticated, service_role;

-- ── 2. فاتورة الشراء ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_purchase_invoice_cash_supplier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_new_open numeric := round(coalesce(NEW.total, 0) - coalesce(NEW.paid, 0), 2);
  v_old_open numeric;
BEGIN
  IF NEW.supplier_id IS NULL
     OR NEW.status::text IN ('draft', 'cancelled')
     OR v_new_open <= 0
     OR NOT public.is_cash_supplier(NEW.supplier_id) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.supplier_id IS NOT DISTINCT FROM OLD.supplier_id
     AND OLD.status::text NOT IN ('draft', 'cancelled') THEN
    v_old_open := round(coalesce(OLD.total, 0) - coalesce(OLD.paid, 0), 2);
    -- فاتورة تاريخية: يُسمح بما يقلل المتبقي (سداد/مرتجع)، ويُرفض ما يزيده.
    IF v_new_open <= v_old_open THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'لا يمكن الشراء بالآجل من المورد النقدي؛ يجب سداد كامل قيمة الفاتورة أو اختيار مورد مسجّل'
    USING ERRCODE = 'restrict_violation';
END;
$$;

REVOKE ALL ON FUNCTION public.guard_purchase_invoice_cash_supplier() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_purchase_invoice_cash_supplier() TO service_role;

DROP TRIGGER IF EXISTS trg_guard_purchase_invoice_cash_supplier ON public.purchase_invoices;
CREATE TRIGGER trg_guard_purchase_invoice_cash_supplier
  BEFORE INSERT OR UPDATE OF supplier_id, total, paid, status ON public.purchase_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_purchase_invoice_cash_supplier();

-- ── 3. مرتجع المشتريات ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_purchase_return_cash_supplier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_party numeric;
BEGIN
  IF NEW.supplier_id IS NULL OR NOT public.is_cash_supplier(NEW.supplier_id) THEN
    RETURN NEW;
  END IF;

  -- ما يُسوّى على حساب المورد؛ الصفوف بلا العمود تُعامل حسب طريقة الاسترداد.
  v_party := round(coalesce(
    NEW.party_settled_amount,
    CASE WHEN NEW.refund_method::text = 'credit' THEN NEW.total ELSE 0 END
  ), 2);

  IF v_party > 0 OR NEW.refund_method::text = 'credit' THEN
    RAISE EXCEPTION 'لا يمكن تسجيل مرتجع على حساب المورد النقدي؛ المورد النقدي لا يحمل رصيدًا، فيجب استرداد قيمة المرتجع نقدًا أو بنكيًا'
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_purchase_return_cash_supplier() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_purchase_return_cash_supplier() TO service_role;

DROP TRIGGER IF EXISTS trg_guard_purchase_return_cash_supplier ON public.purchase_returns;
CREATE TRIGGER trg_guard_purchase_return_cash_supplier
  BEFORE INSERT ON public.purchase_returns
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_purchase_return_cash_supplier();

NOTIFY pgrst, 'reload schema';

COMMIT;
