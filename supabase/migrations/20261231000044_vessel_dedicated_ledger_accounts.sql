-- ============================================================================
--  20261231000044_vessel_dedicated_ledger_accounts.sql
--  M6 — حساب أستاذ postable مستقل لكل وعاء تحت حساب أب (خطة 2026-12-24) — موسى
-- ----------------------------------------------------------------------------
--  اليوم تشترك الصناديق افتراضياً في حساب 1101، فلا يمكن مطابقة صندوق بعينه
--  مع الأستاذ، والتحويل بين صندوقين على الحساب نفسه مرفوض في الخدمة. هذا
--  الترحيل:
--   1) ينشئ حساباً فرعياً postable لكل صندوق/بنك له حركات ويشترك حسابه مع
--      غيره، تحت الحساب الأب (1101 النقدية / 1111 البنوك)، بكود تسلسلي 110101…
--   2) يوجّه الوعاء إلى الحساب الجديد (cashboxes.account_id /
--      company_bank_accounts.account_id) — الحركات القديمة تبقى على المشترك.
--   3) يسجل كل تصنيف في vessel_account_reclassification_log للمطابقة اليدوية
--      لما لا يمكن نسبته (يبقى على الحساب المشترك = «غير مخصص»).
--  سكربت ترحيل الأرصدة التاريخية في backend/src/modules/finance-maintenance.
-- ============================================================================

BEGIN;

-- 1) دالة إنشاء حساب فرعي postable لوعاء — تُستخدم هنا وللمستقبل (Y10)
CREATE OR REPLACE FUNCTION public.fn_ensure_vessel_ledger_account(
  p_vessel_name text,
  p_parent_code text
)
RETURNS text
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_code text;
  v_seq int;
  v_parent_id uuid;
BEGIN
  SELECT id INTO v_parent_id FROM public.accounts WHERE code = p_parent_code;
  IF v_parent_id IS NULL THEN
    RAISE EXCEPTION 'M6: الحساب الأب % غير موجود في دليل الحسابات', p_parent_code;
  END IF;

  -- كود فريد تسلسلي تحت الأب: {parent}{خانتان تسلسليتان} — 110101، 110102…
  SELECT coalesce(max(nullif(substr(code, length(p_parent_code) + 1), '')::int), 0) + 1
    INTO v_seq
    FROM public.accounts
   WHERE parent_id = v_parent_id
     AND code ~ ('^' || p_parent_code || '[0-9]{2,3}$');

  v_code := p_parent_code || lpad(coalesce(v_seq, 1)::text, 2, '0');

  INSERT INTO public.accounts (code, name_ar, account_type, parent_id, is_postable, is_active)
  VALUES (v_code, p_vessel_name, (SELECT account_type FROM public.accounts WHERE id = v_parent_id),
          v_parent_id, true, true)
  ON CONFLICT (code) DO NOTHING;

  RETURN v_code;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_ensure_vessel_ledger_account(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ensure_vessel_ledger_account(text, text) TO service_role;

-- 2) إعادة تصنيف الصناديق: صندوق له حركات وحسابه مشترك أو غائب ⇒ حساب فرعي
DO $$
DECLARE
  r record;
  v_code text;
  v_moves bigint;
  v_sharing bigint;
  v_reassigned int := 0;
BEGIN
  FOR r IN
    SELECT cb.id, cb.name, cb.account_id,
           (SELECT code FROM public.accounts WHERE id = cb.account_id) AS account_code
      FROM public.cashboxes cb
  LOOP
    SELECT count(*) INTO v_moves FROM (
      SELECT 1 FROM public.customer_payments   WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.supplier_payments WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.customer_payment_splits WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.treasury_vouchers WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.treasury_transfers
        WHERE from_cashbox_id = r.id OR to_cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.expense_payments WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.sales_invoices  WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.purchase_invoices WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.sales_returns   WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.purchase_returns WHERE cashbox_id = r.id
      UNION ALL SELECT 1 FROM public.owner_drawings  WHERE cashbox_id = r.id
    ) m;
    -- الوعاء بلا حركات يبقى كما هو (لا تضخّم دليل الحسابات)
    IF v_moves = 0 THEN CONTINUE; END IF;
    -- الوعاء بلا حساب أصلاً أو حسابه مستخدم من وعاء آخر ⇒ يحتاج حساباً خاصاً
    SELECT count(*) INTO v_sharing
      FROM public.cashboxes cb2
     WHERE (cb2.account_id = r.account_id OR (r.account_id IS NULL AND cb2.account_id IS NULL))
       AND (r.account_id IS NOT NULL OR cb2.id <> r.id);
    IF r.account_id IS NOT NULL AND v_sharing = 0 THEN CONTINUE; END IF;

    v_code := public.fn_ensure_vessel_ledger_account('صندوق: ' || coalesce(r.name, r.id::text), '1101');
    UPDATE public.cashboxes SET account_id = (SELECT id FROM public.accounts WHERE code = v_code)
     WHERE id = r.id;
    INSERT INTO public.vessel_account_reclassification_log
      (vessel_type, vessel_id, vessel_name, old_account, new_account, movement_count)
    VALUES ('cashbox', r.id, r.name, r.account_code, v_code, v_moves);
    v_reassigned := v_reassigned + 1;
    RAISE NOTICE 'cashbox "%" (% حركة) ⇒ حساب %', r.name, v_moves, v_code;
  END LOOP;
  RAISE NOTICE 'reassigned % cashboxes to dedicated accounts', v_reassigned;
END $$;

-- 3) البنوك/المحافظ: نفس المنطق تحت 1111
DO $$
DECLARE
  r record;
  v_code text;
  v_moves bigint;
  v_sharing bigint;
BEGIN
  FOR r IN
    SELECT ba.id, ba.name_ar AS name, ba.account_id,
           (SELECT code FROM public.accounts WHERE id = ba.account_id) AS account_code
      FROM public.company_bank_accounts ba
  LOOP
    SELECT count(*) INTO v_moves FROM (
      SELECT 1 FROM public.customer_payments   WHERE bank_account_id = r.id
      UNION ALL SELECT 1 FROM public.supplier_payments WHERE bank_account_id = r.id
      UNION ALL SELECT 1 FROM public.customer_payment_splits WHERE bank_account_id = r.id
      UNION ALL SELECT 1 FROM public.treasury_transfers
        WHERE from_bank_account_id = r.id OR to_bank_account_id = r.id
      UNION ALL SELECT 1 FROM public.expense_payments WHERE bank_account_id = r.id
    ) m;
    IF v_moves = 0 THEN CONTINUE; END IF;
    SELECT count(*) INTO v_sharing
      FROM public.company_bank_accounts ba2
     WHERE ba2.account_id = r.account_id AND ba2.id <> r.id;
    IF r.account_id IS NOT NULL AND v_sharing = 0 THEN CONTINUE; END IF;

    v_code := public.fn_ensure_vessel_ledger_account('بنك: ' || coalesce(r.name, r.id::text), '1111');
    UPDATE public.company_bank_accounts
       SET account_id = (SELECT id FROM public.accounts WHERE code = v_code)
     WHERE id = r.id;
    INSERT INTO public.vessel_account_reclassification_log
      (vessel_type, vessel_id, vessel_name, old_account, new_account, movement_count)
    VALUES ('bank_account', r.id, r.name, r.account_code, v_code, v_moves);
    RAISE NOTICE 'bank "%" (% حركة) ⇒ حساب %', r.name, v_moves, v_code;
  END LOOP;
END $$;

-- 4) سجل التصنيف للمطابقة اليدوية لاحقاً (ما بقي على المشترك = «غير مخصص»)
CREATE TABLE IF NOT EXISTS public.vessel_account_reclassification_log (
  id            bigserial PRIMARY KEY,
  vessel_type   text NOT NULL CHECK (vessel_type IN ('cashbox','bank_account')),
  vessel_id     uuid NOT NULL,
  vessel_name   text,
  old_account   text,
  new_account   text NOT NULL,
  movement_count bigint NOT NULL,
  migrated      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vessel_account_reclassification_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS vessel_reclass_read_staff ON public.vessel_account_reclassification_log;
CREATE POLICY vessel_reclass_read_staff
  ON public.vessel_account_reclassification_log FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

REVOKE ALL ON TABLE public.vessel_account_reclassification_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.vessel_account_reclassification_log TO authenticated;
GRANT ALL ON TABLE public.vessel_account_reclassification_log TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
