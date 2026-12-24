-- Allow one physical cashbox to receive and pay in multiple currencies.
-- The currency recorded on each movement remains authoritative; cashboxes.currency_code
-- is retained as a suggested/default display currency for compatibility.
BEGIN;

CREATE OR REPLACE FUNCTION public.fn_vessel_currency(
  p_cashbox_id uuid,
  p_bank_account_id uuid
)
RETURNS char(3)
LANGUAGE sql
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN p_bank_account_id IS NOT NULL THEN (
      SELECT ba.currency_code
        FROM public.company_bank_accounts ba
       WHERE ba.id = p_bank_account_id
    )
    ELSE NULL::char(3)
  END;
$$;

COMMENT ON FUNCTION public.fn_vessel_currency(uuid, uuid) IS
  'عملة الحساب البنكي أو المحفظة الثابتة؛ الصناديق النقدية تقبل عملات متعددة.';

COMMENT ON COLUMN public.cashboxes.currency_code IS
  'عملة افتراضية مقترحة للصندوق؛ لا تقيّد عملات الحركات المسجلة عليه.';

COMMENT ON FUNCTION public.fn_assert_movement_vessel_currency(text, uuid, uuid) IS
  'يتحقق من تطابق عملة الحركة مع الحساب البنكي/المحفظة الثابتة؛ الصندوق النقدي متعدد العملات.';

NOTIFY pgrst, 'reload schema';
COMMIT;
