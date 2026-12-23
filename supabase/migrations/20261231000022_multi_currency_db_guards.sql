-- ============================================================================
-- 20261231000022_multi_currency_db_guards.sql
-- نطاق: قواعد قاعدة البيانات للعملات (بند 2.3 من خطة الإغلاق) —
--       1) منع حركة مالية (قبض/صرف/تحويل/سند) بعملة تخالف عملة وعائها الثابتة
--          (صندوق/حساب بنكي) إلا عبر تحويل صرافة صريح.
--       2) التحقق من أن العملة كود ISO صحيح وفعّال (مُعرّف في currencies ونشط).
--       3) التحقق من أن سعر الصرف موجب (> 0) على المستندات.
-- ----------------------------------------------------------------------------
-- * إضافات فقط، قابلة للتكرار (CREATE OR REPLACE / DROP TRIGGER IF EXISTS).
-- * الحراسة في قاعدة البيانات (طبقة أخيرة) فوق تحقق الخدمة القائم
--   (assertVesselCurrency في treasury / assertTenderVesselCurrency في sales/purchasing).
-- * لا نُعدّل أي جدول/عمود قائم؛ فقط قيود/مشغلات جديدة.
-- ============================================================================

BEGIN;

-- ── 1) دالة مساعدة: عملة الوعاء (صندوق/بنك) الثابتة ─────────────────────────
CREATE OR REPLACE FUNCTION public.fn_vessel_currency(
  p_cashbox_id uuid,
  p_bank_account_id uuid
)
RETURNS char(3)
LANGUAGE sql
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_cashbox_id IS NOT NULL THEN (
      SELECT cb.currency_code FROM public.cashboxes cb WHERE cb.id = p_cashbox_id
    )
    WHEN p_bank_account_id IS NOT NULL THEN (
      SELECT ba.currency_code FROM public.company_bank_accounts ba WHERE ba.id = p_bank_account_id
    )
    ELSE NULL
  END;
$$;

COMMENT ON FUNCTION public.fn_vessel_currency(uuid, uuid) IS
  'عملة الوعاء المالي الثابتة (صندوق أو حساب بنكي) — أو NULL إن لم يُحدد الوعاء.';

-- ── 2) دالة مساعدة: التحقق من أن العملة ISO صحيحة وفعّالة ──────────────────
CREATE OR REPLACE FUNCTION public.fn_assert_currency_active(p_currency text)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p_currency, '')));
  v_active boolean;
BEGIN
  IF v_code = '' THEN
    RETURN; -- لا عملة محددة (افتراضي الأساسية في الخدمة)
  END IF;
  IF v_code !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'رمز العملة "%" غير صالح (يجب ISO 4217 — ثلاثة أحرف كبيرة)', p_currency
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT is_active INTO v_active FROM public.currencies WHERE code = v_code;
  IF v_active IS NULL THEN
    RAISE EXCEPTION 'العملة % غير موجودة في كتالوج العملات', v_code
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NOT v_active THEN
    RAISE EXCEPTION 'العملة % غير فعّالة (معطّلة)', v_code
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_assert_currency_active(text) IS
  'يتحقق أن رمز العملة ISO 4217 صالح وموجود في كتالوج العملات وفعّال.';

-- ── 3) دالة مساعدة: التحقق من تطابق عملة الحركة مع عملة الوعاء ──────────────
-- تُستدعى من مشغّلات الجداول. تتسامح مع سعر الأساس/غياب العملة (توافق خلفي).
CREATE OR REPLACE FUNCTION public.fn_assert_movement_vessel_currency(
  p_currency text,
  p_cashbox_id uuid,
  p_bank_account_id uuid
)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_code text := upper(btrim(coalesce(p_currency, '')));
  v_vessel char(3) := public.fn_vessel_currency(p_cashbox_id, p_bank_account_id);
BEGIN
  IF v_code = '' OR v_vessel IS NULL THEN
    RETURN; -- لا عملة على الحركة أو الوعاء بلا عملة محددة
  END IF;
  IF v_vessel <> v_code THEN
    RAISE EXCEPTION
      'عملة الحركة % لا تطابق عملة الوعاء الثابتة % — استخدم تحويل صرافة صريح لتغيير العملة',
      v_code, v_vessel
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_assert_movement_vessel_currency(text, uuid, uuid) IS
  'يمنع حركة بعملة تخالف عملة وعائها الثابت (صندوق/حساب بنكي).';

-- ── 4) مشغّلات على جداول الحركات المالية ────────────────────────────────────

-- 4.1) سندات الخزينة العامة (قبض/صرف)
CREATE OR REPLACE FUNCTION public.tg_treasury_vouchers_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر الصرف في سند الخزينة يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  -- الوعاء قد يُختار صراحةً؛ نتحقق من تطابق العملة.
  PERFORM public.fn_assert_movement_vessel_currency(
    NEW.currency_code::text, NEW.cashbox_id, NEW.bank_account_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_treasury_vouchers_currency_guard ON public.treasury_vouchers;
CREATE TRIGGER trg_treasury_vouchers_currency_guard
  BEFORE INSERT OR UPDATE ON public.treasury_vouchers
  FOR EACH ROW EXECUTE FUNCTION public.tg_treasury_vouchers_currency_guard();

-- 4.2) تحويلات الخزينة: نفس العملة ⇒ تحويل عادي (عملة واحدة للطرفين)؛
--      عملتان مختلفتان ⇒ تحويل صرافة صريح (مسموح) مع تحقق صلاحية العملتين والسعر موجب.
CREATE OR REPLACE FUNCTION public.tg_treasury_transfers_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_from_vessel char(3);
  v_to_vessel char(3);
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.from_currency_code::text);
  PERFORM public.fn_assert_currency_active(NEW.to_currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف التحويل يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  v_from_vessel := public.fn_vessel_currency(NEW.from_cashbox_id, NEW.from_bank_account_id);
  v_to_vessel := public.fn_vessel_currency(NEW.to_cashbox_id, NEW.to_bank_account_id);
  IF v_from_vessel IS NOT NULL AND NEW.from_currency_code IS NOT NULL
     AND btrim(v_from_vessel) <> upper(btrim(NEW.from_currency_code::text)) THEN
    RAISE EXCEPTION 'عملة المصدر % لا تطابق عملة الوعاء المصدر %',
      NEW.from_currency_code, v_from_vessel USING ERRCODE = 'check_violation';
  END IF;
  IF v_to_vessel IS NOT NULL AND NEW.to_currency_code IS NOT NULL
     AND btrim(v_to_vessel) <> upper(btrim(NEW.to_currency_code::text)) THEN
    RAISE EXCEPTION 'عملة الوجهة % لا تطابق عملة الوعاء الوجهة %',
      NEW.to_currency_code, v_to_vessel USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_treasury_transfers_currency_guard ON public.treasury_transfers;
CREATE TRIGGER trg_treasury_transfers_currency_guard
  BEFORE INSERT OR UPDATE ON public.treasury_transfers
  FOR EACH ROW EXECUTE FUNCTION public.tg_treasury_transfers_currency_guard();

-- 4.3) دفعات العملاء (سند القبض) — تطابق عملة الدفعة مع عملة الصندوق/البنك.
CREATE OR REPLACE FUNCTION public.tg_customer_payments_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف دفعة العميل يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.fn_assert_movement_vessel_currency(
    NEW.currency_code::text, NEW.cashbox_id, NEW.bank_account_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customer_payments_currency_guard ON public.customer_payments;
CREATE TRIGGER trg_customer_payments_currency_guard
  BEFORE INSERT OR UPDATE ON public.customer_payments
  FOR EACH ROW EXECUTE FUNCTION public.tg_customer_payments_currency_guard();

-- 4.4) أقساط دفعات العملاء — نفس القاعدة على كل قسط.
CREATE OR REPLACE FUNCTION public.tg_customer_payment_splits_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف قسط الدفع يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.fn_assert_movement_vessel_currency(
    NEW.currency_code::text, NEW.cashbox_id, NEW.bank_account_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_customer_payment_splits_currency_guard ON public.customer_payment_splits;
CREATE TRIGGER trg_customer_payment_splits_currency_guard
  BEFORE INSERT OR UPDATE ON public.customer_payment_splits
  FOR EACH ROW EXECUTE FUNCTION public.tg_customer_payment_splits_currency_guard();

-- 4.5) دفعات الموردين (سند الصرف) — تطابق عملة الدفعة مع عملة الصندوق/البنك.
CREATE OR REPLACE FUNCTION public.tg_supplier_payments_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف دفعة المورد يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.fn_assert_movement_vessel_currency(
    NEW.currency_code::text, NEW.cashbox_id, NEW.bank_account_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_supplier_payments_currency_guard ON public.supplier_payments;
CREATE TRIGGER trg_supplier_payments_currency_guard
  BEFORE INSERT OR UPDATE ON public.supplier_payments
  FOR EACH ROW EXECUTE FUNCTION public.tg_supplier_payments_currency_guard();

-- 4.6) سجل الشيكات — العملة وسعرها موجبان.
CREATE OR REPLACE FUNCTION public.tg_cheques_register_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف الشيك يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cheques_register_currency_guard ON public.cheques_register;
CREATE TRIGGER trg_cheques_register_currency_guard
  BEFORE INSERT OR UPDATE ON public.cheques_register
  FOR EACH ROW EXECUTE FUNCTION public.tg_cheques_register_currency_guard();

-- 4.7) مدفوعات المصروفات — عملة الدفعة صالحة وسعر الصرف موجب.
--      لا نفرض تطابق الوعاء هنا بعدُ لأن وحدة المصروفات لم تدعم عملة الدفع
--      في خدماتها (بند 2.4) — فرضه الآن قد يكسر مدفوعات قائمة لصناديق بعملة
--      غير الأساسية. يُضاف فحص الوعاء عند إتمام بند 2.4.
CREATE OR REPLACE FUNCTION public.tg_expense_payments_currency_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  PERFORM public.fn_assert_currency_active(NEW.currency_code::text);
  IF NEW.exchange_rate IS NOT NULL AND NEW.exchange_rate <= 0 THEN
    RAISE EXCEPTION 'سعر صرف دفعة المصروف يجب أن يكون أكبر من صفر'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'expense_payments' AND column_name = 'currency_code'
  ) THEN
    DROP TRIGGER IF EXISTS trg_expense_payments_currency_guard ON public.expense_payments;
    CREATE TRIGGER trg_expense_payments_currency_guard
      BEFORE INSERT OR UPDATE ON public.expense_payments
      FOR EACH ROW EXECUTE FUNCTION public.tg_expense_payments_currency_guard();
  END IF;
END;
$$;

-- ── 5) الصلاحيات على الدوال الجديدة ─────────────────────────────────────────
REVOKE ALL ON FUNCTION public.fn_vessel_currency(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_assert_currency_active(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_assert_movement_vessel_currency(text, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.fn_vessel_currency(uuid, uuid) TO service_role;
GRANT ALL ON FUNCTION public.fn_assert_currency_active(text) TO service_role;
GRANT ALL ON FUNCTION public.fn_assert_movement_vessel_currency(text, uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.tg_treasury_vouchers_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_treasury_transfers_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_customer_payments_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_customer_payment_splits_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_supplier_payments_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_cheques_register_currency_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_expense_payments_currency_guard() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.tg_treasury_vouchers_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_treasury_transfers_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_customer_payments_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_customer_payment_splits_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_supplier_payments_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_cheques_register_currency_guard() TO service_role;
GRANT ALL ON FUNCTION public.tg_expense_payments_currency_guard() TO service_role;

COMMIT;
