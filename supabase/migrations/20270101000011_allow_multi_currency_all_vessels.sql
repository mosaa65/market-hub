-- ============================================================================
--  20270101000011_allow_multi_currency_all_vessels.sql
--  السماح بتعدد العملات في جميع الأوعية المالية:
--    1) الصناديق (cashboxes) — متعددة العملات أصلاً منذ 20261231000037.
--    2) البنوك والمحافظ الإلكترونية (company_bank_accounts) — تصبح متعددة العملات
--       مثل الصناديق تماماً: تُعامل currency_code كعملة افتراضية/مقترحة للعرض فقط.
--
--  مع الحفاظ على جميع ضوابط السلامة المحاسبية:
--    • كل حركة تبقى ملزمة بعملة فعّالة (fn_assert_currency_active) وسعر صرف موجب.
--    • الحساب المحاسبي (account_id) لكل صندوق/بنك/محفظة يبقى مقفلاً بعد أول حركة.
-- ============================================================================

BEGIN;

-- ── 1) fn_vessel_currency: جميع الأوعية تقبل كل العملات المفعّلة ─────────────
CREATE OR REPLACE FUNCTION public.fn_vessel_currency(
  p_cashbox_id      uuid,
  p_bank_account_id uuid
)
RETURNS char(3)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  -- جميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية مثل جيب) متعددة العملات:
  -- رصيدها يُحسب لكل (account_id, currency_code) في الأستاذ العام، ولا تُفرض عملة ثابتة.
  SELECT NULL::char(3);
$$;

COMMENT ON FUNCTION public.fn_vessel_currency(uuid, uuid) IS
  'تُرجع NULL لجميع الأوعية (صناديق، بنوك، ومحافظ إلكترونية) لأنها متعددة العملات وتقبل جميع العملات المفعّلة في النظام.';

COMMENT ON COLUMN public.company_bank_accounts.currency_code IS
  'العملة الافتراضية/المقترحة للعرض في البنك أو المحفظة الإلكترونية — الوعاء متعدد العملات ويقبل جميع العملات المفعّلة.';

REVOKE ALL ON FUNCTION public.fn_vessel_currency(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.fn_vessel_currency(uuid, uuid) TO service_role;

-- ── 2) tg_vessels_immutable_currency_account: قفل account_id فقط بعد الحركة ──
CREATE OR REPLACE FUNCTION public.tg_vessels_immutable_currency_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_has_moves bigint;
BEGIN
  IF TG_TABLE_NAME = 'company_bank_accounts' THEN
    IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
      SELECT count(*) INTO v_has_moves FROM (
        SELECT 1 FROM public.customer_payments       WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.supplier_payments WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.customer_payment_splits WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.payment_splits WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.treasury_transfers
          WHERE from_bank_account_id = OLD.id OR to_bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.expense_payments WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.sales_invoices  WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.purchase_invoices WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.landed_cost_items WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.owner_drawings  WHERE bank_account_id = OLD.id
      ) m;
      IF v_has_moves > 0 THEN
        RAISE EXCEPTION 'لا يمكن تغيير الحساب المحاسبي للبنك/المحفظة بعد تسجيل حركات عليه (% حركة) — أنشئ حساباً جديداً', v_has_moves
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    SELECT count(*) INTO v_has_moves FROM (
      SELECT 1 FROM public.customer_payments       WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.supplier_payments WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.customer_payment_splits WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.payment_splits  WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.treasury_transfers
        WHERE from_cashbox_id = OLD.id OR to_cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.treasury_vouchers WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.expense_payments WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.sales_invoices  WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.purchase_invoices WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.sales_returns   WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.purchase_returns WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.landed_cost_items WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.cashier_sessions WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.hr_payroll_payments WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.owner_drawings  WHERE cashbox_id = OLD.id
    ) m;
    IF v_has_moves > 0 THEN
      RAISE EXCEPTION 'لا يمكن تغيير الحساب المحاسبي للصندوق بعد تسجيل حركات عليه (% حركة) — أنشئ صندوقاً جديداً', v_has_moves
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_vessels_immutable_currency_account() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.tg_vessels_immutable_currency_account() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
