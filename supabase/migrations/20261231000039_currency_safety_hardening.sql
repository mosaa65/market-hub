-- ============================================================================
--  20261231000039_currency_safety_hardening.sql
--  M1 — حزمة migration للسلامة (بند M1 من خطة 2026-12-24) — موسى العواضي
-- ----------------------------------------------------------------------------
--  المحتوى:
--   1) FK من أعمدة currency_code إلى currencies(code) (H8) بعد تنظيف القيم
--      اليتيمة داخل المعاملة نفسها (فقط القيم الفارغة/غير المعروفة تُنظَّف
--      إلى العملة الأساسية من company_settings — راجع ملاحظة كل قسم).
--   2) Trigger يمنع تغيير عملة البنك/المحفظة (currency_code) وعَدّل
--      account_id أي وعاء له حركات (H4).
--   3) ON DELETE RESTRICT بدل SET NULL لمراجع الأوعية في جداول الحركات
--      المالية الحرجة (H9) — حذف صندوق له حركات يُرفض بدل ضياع الأثر.
--   4) [B] currency_code NOT NULL على جداول الحركات النقدية مع backfill
--      محافظ بالعملة الأساسية فقط للسجلات ذات exchange_rate = 1.
--   5) أعمدة عمولة التحويل fee_amount / fee_currency_code / fee_borne_by
--      على treasury_transfers (عقد Y9).
--   6) backfill سطور دفع البيع: currency_code = currency_code (توسم صريح
--      لسطور البيع القديمة — يكمل M2/M8).
--   7) مزامنة company_bank_accounts.currency مع currency_code (M8 جزئي).
--
--  قواعد الملزمة: إضافات فقط، قابلة للتكرار، لا إعادة تسمية ولا تغيير أنواع.
--  الشرط: M0 (docs/operations/m0-currency-health-check.sql) شُغّل أولاً
--  وتمت مراجعة نتائجه — التنظيف الآلي هنا محافظ ولا يمس سجلاً له سعر ≠ 1.
-- ============================================================================

BEGIN;

-- ── 0) العملة الأساسية كدالة (تُستخدم في التنظيف والـ backfill) ──────────────
CREATE OR REPLACE FUNCTION public.fn_base_currency()
RETURNS char(3)
LANGUAGE sql STABLE
SET search_path TO 'public'
AS $$
  SELECT coalesce(
    NULLIF(upper(btrim(currency)), ''),
    'YER'
  )::char(3)
  FROM public.company_settings WHERE id = 1
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.fn_base_currency() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_base_currency() TO service_role;

-- ── 1) تنظيف القيم اليتيمة ثم FK (H8) ────────────────────────────────────────
-- القاعدة: القيمة اليتيمة تُستبدل بالأساسية فقط عندما يكون سعر الصرف 1 أو NULL
-- (أي كان يُعامَل كأساسي فعلاً). ما عدا ذلك يُترك ليُراجع يدوياً (يرفع الفشل).

DO $$
DECLARE
  t text;
  base char(3) := public.fn_base_currency();
  cleaned bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'treasury_vouchers','customer_payments','supplier_payments',
    'customer_payment_splits','expense_payments','expense_entries',
    'cheques_register','sales_invoices','purchase_invoices',
    'sales_returns','purchase_returns','journal_entries','journal_lines',
    'customer_ledger','supplier_ledger','cashboxes','company_bank_accounts'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name=t AND column_name='currency_code'
    ) THEN CONTINUE; END IF;

    EXECUTE format(
      'UPDATE public.%I SET currency_code = $1
        WHERE currency_code IS NOT NULL
          AND currency_code::text NOT IN (SELECT code FROM public.currencies)
          AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns c2
                 WHERE c2.table_schema=''public'' AND c2.table_name=%L
                   AND c2.column_name=''exchange_rate'')
          OR (currency_code::text NOT IN (SELECT code FROM public.currencies)
              AND coalesce(exchange_rate, 1) = 1)',
      t, t
    ) USING base;
    GET DIAGNOSTICS cleaned = ROW_COUNT;
    IF cleaned > 0 THEN
      RAISE NOTICE 'cleaned % orphan currency rows in %', cleaned, t;
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'treasury_vouchers','customer_payments','supplier_payments',
    'customer_payment_splits','expense_payments','expense_entries',
    'cheques_register','sales_invoices','purchase_invoices',
    'sales_returns','purchase_returns','journal_entries','journal_lines',
    'customer_ledger','supplier_ledger'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name=t AND column_name='currency_code'
    ) THEN CONTINUE; END IF;

    EXECUTE format(
      'ALTER TABLE public.%I
         ADD CONSTRAINT %I FOREIGN KEY (currency_code)
         REFERENCES public.currencies(code)',
      t, t || '_currency_code_fkey'
    );
  EXCEPTION WHEN duplicate_object THEN
    RAISE NOTICE 'FK on % already exists — skipping', t;
  WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'M1: قيم عملة يتيمة في % (بسعر ≠ 1) — راجع فحص M0 رقم 6 ونظّفها يدوياً قبل إعادة المحاولة', t;
  END LOOP;
END $$;

-- ── 2) منع تغيير عملة البنك/المحفظة أو حساب وعاء له حركات (H4) ───────────────
CREATE OR REPLACE FUNCTION public.tg_vessels_immutable_currency_account()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_has_moves bigint;
BEGIN
  -- البنك/المحفظة: العملة ثابتة بعد إنشائها (النموذج B).
  IF TG_TABLE_NAME = 'company_bank_accounts' THEN
    IF NEW.currency_code IS DISTINCT FROM OLD.currency_code THEN
      SELECT count(*) INTO v_has_moves FROM (
        SELECT 1 FROM public.customer_payments   WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.supplier_payments WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.customer_payment_splits WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.payment_splits  WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.treasury_transfers
          WHERE from_bank_account_id = OLD.id OR to_bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.expense_payments WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.sales_invoices  WHERE bank_account_id = OLD.id
        UNION ALL SELECT 1 FROM public.purchase_invoices WHERE bank_account_id = OLD.id
      ) m;
      IF v_has_moves > 0 THEN
        RAISE EXCEPTION 'لا يمكن تغيير عملة الحساب البنكي/المحفظة بعد تسجيل حركات عليه (% حركة)', v_has_moves
          USING ERRCODE = 'check_violation';
      END IF;
    RETURN NEW;
  END IF;

  -- الصناديق: الحساب المحاسبي لا يُبدَّل بعد وجود حركات (يُفسد المطابقة مع الأستاذ).
  IF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    SELECT count(*) INTO v_has_moves FROM (
      SELECT 1 FROM public.customer_payments   WHERE cashbox_id = OLD.id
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
      UNION ALL SELECT 1 FROM public.hr_payroll_payments WHERE cashbox_id = OLD.id
      UNION ALL SELECT 1 FROM public.owner_drawings  WHERE cashbox_id = OLD.id
    ) m;
    IF v_has_moves > 0 THEN
      RAISE EXCEPTION 'لا يمكن تغيير الحساب المحاسبي للصندوق بعد تسجيل حركات عليه (% حركة) — أنشئ صندوقاً جديداً', v_has_moves
        USING ERRCODE = 'check_violation';
    END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_company_bank_accounts_immutable ON public.company_bank_accounts;
CREATE TRIGGER trg_company_bank_accounts_immutable
  BEFORE UPDATE ON public.company_bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public.tg_vessels_immutable_currency_account();

DROP TRIGGER IF EXISTS trg_cashboxes_immutable_account ON public.cashboxes;
CREATE TRIGGER trg_cashboxes_immutable_account
  BEFORE UPDATE ON public.cashboxes
  FOR EACH ROW EXECUTE FUNCTION public.tg_vessels_immutable_currency_account();

REVOKE ALL ON FUNCTION public.tg_vessels_immutable_currency_account() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.tg_vessels_immutable_currency_account() TO service_role;

-- ── 3) ON DELETE RESTRICT لمراجع الأوعية في جداول الحركات الحرجة (H9) ────────
-- نستبدل القيود القائمة SET NULL بـ RESTRICT على جداول الحركات المالية.
-- (owner_drawings و supplier_advance_refunds قائمان بـ RESTRICT أصلاً.)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conrelid::regclass AS tbl, conname, a1.attname AS col
      FROM pg_constraint c
      JOIN unnest(c.conkey) WITH ORDINALITY u(attnum, ord) ON true
      JOIN pg_attribute a1
        ON a1.attrelid = c.conrelid AND a1.attnum = u.attnum
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.cashboxes'::regclass
       AND c.conname LIKE '%cashbox%'
       AND c.confdeltype = 'n'   -- SET NULL
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.cashboxes(id) ON DELETE RESTRICT',
      r.tbl, r.conname, r.col);
    RAISE NOTICE 'cashboxes FK on % switched to RESTRICT', r.tbl;
  END LOOP;

  FOR r IN
    SELECT conrelid::regclass AS tbl, conname, a1.attname AS col
      FROM pg_constraint c
      JOIN unnest(c.conkey) WITH ORDINALITY u(attnum, ord) ON true
      JOIN pg_attribute a1
        ON a1.attrelid = c.conrelid AND a1.attnum = u.attnum
     WHERE c.contype = 'f'
       AND c.confrelid = 'public.company_bank_accounts'::regclass
       AND c.conname LIKE '%bank%'
       AND c.confdeltype = 'n'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.company_bank_accounts(id) ON DELETE RESTRICT',
      r.tbl, r.conname, r.col);
    RAISE NOTICE 'bank FK on % switched to RESTRICT', r.tbl;
  END LOOP;
END $$;

-- ── 4) [B] currency_code NOT NULL على جداول الحركات النقدية ─────────────────
-- backfill محافظ: فقط السجلات ذات exchange_rate = 1 أو NULL تُوسم بالأساسية.
-- ما عداها (سعر ≠ 1 بلا عملة) يُترك NULL ليرفع الفشل ويُراجع يدوياً (الخطة §6).
DO $$
DECLARE
  t text;
  base char(3) := public.fn_base_currency();
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'treasury_vouchers','customer_payments','supplier_payments',
    'customer_payment_splits','expense_payments','cheques_register'
  ]
  LOOP
    EXECUTE format(
      'UPDATE public.%I SET currency_code = $1
        WHERE currency_code IS NULL AND coalesce(exchange_rate, 1) = 1',
      t
    ) USING base;
  END LOOP;
END $$;

DO $$
DECLARE
  t text;
  bad bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'treasury_vouchers','customer_payments','supplier_payments',
    'customer_payment_splits','expense_payments','cheques_register'
  ]
  LOOP
    EXECUTE format(
      'SELECT count(*) FROM public.%I WHERE currency_code IS NULL', t
    ) INTO bad;
    IF bad > 0 THEN
      RAISE EXCEPTION 'M1: % سجل في % بلا عملة وبسعر ≠ 1 — راجعها يدوياً قبل إعادة المحاولة (فحص M0 رقم 4)', bad, t;
    END IF;
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN currency_code SET NOT NULL', t
    );
  END LOOP;
END $$;

-- ── 5) أعمدة عمولة التحويل (عقد Y9) ──────────────────────────────────────────
ALTER TABLE public.treasury_transfers
  ADD COLUMN IF NOT EXISTS fee_amount        numeric(18,2),
  ADD COLUMN IF NOT EXISTS fee_currency_code char(3)
    REFERENCES public.currencies(code),
  ADD COLUMN IF NOT EXISTS fee_borne_by      text
    DEFAULT 'sender'
    CONSTRAINT treasury_transfers_fee_borne_by_check
    CHECK (fee_borne_by IN ('sender','receiver','third_party'));

COMMENT ON COLUMN public.treasury_transfers.fee_amount IS
  'عمولة التحويل بالمبلغ الأصلي للعمولة (اختياري — يُقيَّد كمصروف ضمن قيد التحويل).';
COMMENT ON COLUMN public.treasury_transfers.fee_currency_code IS
  'عملة العمولة (ISO 4217) — قد تختلف عن عملتي الطرفين.';
COMMENT ON COLUMN public.treasury_transfers.fee_borne_by IS
  'من يتحمل العمولة: sender / receiver / third_party.';

-- ── 6) backfill سطور دفع البيع: توسم صريح بعملة الفاتورة (يكمل M2) ──────────
-- سطور الدفع القديمة الموسومة 'YER' افتراضياً مع فاتورة بعملة أخرى وسعر الفاتورة —
-- التوقيع المؤكد لخلل C2 — يُصحَّح بعملة الفاتورة وسعرها؛ الأعمق يُترك لـ M8.
UPDATE public.customer_payment_splits cps
   SET currency_code = si.currency_code,
       exchange_rate = si.exchange_rate
  FROM public.sales_invoices si
 WHERE cps.invoice_id = si.id
   AND si.currency_code IS NOT NULL
   AND cps.currency_code = 'YER'
   AND si.currency_code <> 'YER'
   AND cps.exchange_rate = 1
   AND si.exchange_rate <> 1;

-- ── 7) مزامنة company_bank_accounts.currency مع currency_code (M8 جزئي) ─────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name='company_bank_accounts' AND column_name='currency'
  ) THEN
    UPDATE public.company_bank_accounts
       SET currency = btrim(currency_code::text)
     WHERE currency IS DISTINCT FROM btrim(currency_code::text);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
