-- ============================================================================
--  20270101000008_treasury_same_vessel_exchange_and_safety.sql
--  Y2 (H-1) + M1 Follow-up (M-2):
--   1) السماح بالصرافة داخل نفس الوعاء عند اختلاف العملتين (Y2).
--   2) تضمين landed_cost_items وcashier_sessions وowner_drawings في trigger
--      حماية عملة/حساب الأوعية (H4 / 2.6).
--   3) تحويل كل قيود FK الـ SET NULL المرتبطة بـ cashboxes أو company_bank_accounts
--      إلى ON DELETE RESTRICT اعتماداً على pg_constraint مباشرة لا على اسم القيد.
--   4) إضافة FK إلى currencies(code) على landed_cost_items وpayment_splits.
-- ============================================================================

BEGIN;

-- ── 1) Y2: تحديث قيد treasury_transfers_distinct_vessels ────────────────────
ALTER TABLE public.treasury_transfers
  DROP CONSTRAINT IF EXISTS treasury_transfers_distinct_vessels;

ALTER TABLE public.treasury_transfers
  ADD CONSTRAINT treasury_transfers_distinct_vessels CHECK (
    (from_cashbox_id IS DISTINCT FROM to_cashbox_id)
    OR (from_bank_account_id IS DISTINCT FROM to_bank_account_id)
    OR (
      from_currency_code IS NOT NULL
      AND to_currency_code IS NOT NULL
      AND from_currency_code <> to_currency_code
    )
  );

COMMENT ON CONSTRAINT treasury_transfers_distinct_vessels ON public.treasury_transfers IS
  'يمنع التحويل من وعاء إلى نفسه إلا في الصرافة بين عملتين مختلفتين داخل الوعاء نفسه (Y2).';

-- ── 2) تحديث trigger منع تغيير عملة/حساب الأوعية بعد وجود حركات ───────────────
CREATE OR REPLACE FUNCTION public.tg_vessels_immutable_currency_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_has_moves bigint;
BEGIN
  IF TG_TABLE_NAME = 'company_bank_accounts' THEN
    IF NEW.currency_code IS DISTINCT FROM OLD.currency_code
       OR NEW.account_id IS DISTINCT FROM OLD.account_id THEN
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
        RAISE EXCEPTION 'لا يمكن تغيير عملة أو حساب البنك/المحفظة بعد تسجيل حركات عليه (% حركة)', v_has_moves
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

-- ── 3) تحويل كل قيود FK الـ SET NULL للأوعية إلى ON DELETE RESTRICT ──────────
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl,
           c.conname,
           a.attname AS col,
           c.confrelid::regclass AS ref_tbl
      FROM pg_constraint c
      JOIN unnest(c.conkey) WITH ORDINALITY u(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.attnum
     WHERE c.contype = 'f'
       AND c.confrelid IN ('public.cashboxes'::regclass, 'public.company_bank_accounts'::regclass)
       AND c.confdeltype = 'n'   -- SET NULL
       AND array_length(c.conkey, 1) = 1
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s(id) ON DELETE RESTRICT',
      r.tbl, r.conname, r.col, r.ref_tbl
    );
    RAISE NOTICE 'FK % on %.% -> % switched to RESTRICT', r.conname, r.tbl, r.col, r.ref_tbl;
  END LOOP;
END $$;

-- ── 4) FK من currency_code إلى currencies(code) على الجداول التكميلية ───────
DO $$
DECLARE
  t text;
  invalid_count bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['landed_cost_items', 'payment_splits', 'cashier_session_lines', 'cashier_session_variances']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = t AND column_name = 'currency_code'
    ) THEN CONTINUE; END IF;

    EXECUTE format(
      'SELECT count(*) FROM public.%I x
        WHERE x.currency_code IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.currencies c WHERE c.code = x.currency_code)',
      t
    ) INTO invalid_count;
    IF invalid_count > 0 THEN
      RAISE EXCEPTION 'M1 follow-up: % قيمة عملة يتيمة في % — صححها قبل إعادة المحاولة', invalid_count, t;
    END IF;

    BEGIN
      EXECUTE format(
        'ALTER TABLE public.%I
           ADD CONSTRAINT %I FOREIGN KEY (currency_code)
           REFERENCES public.currencies(code)',
        t, t || '_currency_code_fkey'
      );
    EXCEPTION
      WHEN duplicate_object THEN
        NULL;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
