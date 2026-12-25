-- ============================================================================
-- 20261231000039_treasury_vessel_pages_and_coa_creation.sql
--
-- واجهات مستقلة للصناديق والبنوك والمحافظ + إنشاء حسابات دليل الحسابات.
--
--   1. هوية المحفظة: عمود brand_key في company_bank_accounts (jaib, floosak,
--      one_cash …) لعرض شعار المحفظة، وتسمية المحفظة الافتراضية «جيب».
--   2. next_chart_account_code(parent_id): الرقم التسلسلي التالي تحت أي حساب
--      تجميعي، بحسب مستوى الأب (1000 → 1100، 1100 → 1101 …، 1311 → 131101).
--   3. next_treasury_account_code(kind): الرقم التالي داخل نطاق كل عائلة تحت
--      1100 — الصناديق 1101–1110، البنوك 1111–1130، المحافظ 1131–1199.
--   4. create_chart_account(...): إنشاء حساب تحت أب تجميعي بنفس طبيعته.
--   5. create_treasury_vessel(...): إنشاء صندوق/بنك/محفظة مع حسابه الخاص
--      في الدليل (أو ربطه بحساب قائم) في معاملة واحدة.
--
-- الترقيم آمن ضد السباق: كل تخصيص رقم يأخذ قفلًا استشاريًا على مستوى المعاملة،
-- والرقم يُتحقق من تفرّده على كامل الدليل لا داخل الأب فقط (1132 مثلًا تابع
-- لـ1200 رغم وقوعه رقميًا في نطاق 11xx).
-- ============================================================================

BEGIN;

-- ─── 1. هوية المحفظة ───────────────────────────────────────────────────────
ALTER TABLE public.company_bank_accounts
  ADD COLUMN IF NOT EXISTS brand_key text;

COMMENT ON COLUMN public.company_bank_accounts.brand_key IS
  'هوية المحفظة/البنك للعرض فقط (jaib, floosak, one_cash, kuraimi …). لا أثر محاسبي.';

UPDATE public.company_bank_accounts
   SET name_ar   = 'جيب',
       name_en   = 'Jaib',
       bank_name = 'محفظة جيب',
       brand_key = 'jaib',
       updated_at = now()
 WHERE kind = 'WALLET'
   AND btrim(name_ar) = 'المحفظة الإلكترونية الرئيسية';

-- ─── أداة صلاحيات مشتركة ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.assert_can_manage_chart_accounts()
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (
       public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  ) THEN
    RAISE EXCEPTION 'غير مصرح: إدارة دليل الحسابات والأوعية المالية للمالك والمدير والمحاسب فقط'
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- ─── 2. الرقم التالي تحت أب ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.next_chart_account_code(p_parent_id uuid)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_parent  text;
  v_lo      bigint;
  v_hi      bigint;
  v_step    bigint;
  v_len     int;
  v_max     bigint;
  v_try     bigint;
BEGIN
  SELECT code INTO v_parent FROM public.accounts WHERE id = p_parent_id;
  IF v_parent IS NULL THEN
    RAISE EXCEPTION 'الحساب الأب غير موجود';
  END IF;
  IF v_parent !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'رمز الحساب الأب (%) ليس رقميًا؛ أدخل الرمز يدويًا', v_parent;
  END IF;

  IF v_parent ~ '^[0-9]000$' THEN          -- 1000 → 1100 … 1900
    v_step := 100; v_lo := v_parent::bigint + 100; v_hi := v_parent::bigint + 900;
  ELSIF v_parent ~ '^[0-9]{2}00$' THEN      -- 1100 → 1101 … 1199
    v_step := 1;   v_lo := v_parent::bigint + 1;   v_hi := v_parent::bigint + 99;
  ELSE                                       -- 1311 → 131101 … 131199
    v_step := 1;   v_lo := (v_parent || '01')::bigint; v_hi := (v_parent || '99')::bigint;
  END IF;
  v_len := length(v_lo::text);

  -- تسلسلي: بعد أكبر رمز مستخدم داخل النطاق (على كامل الدليل).
  SELECT max(code::bigint) INTO v_max
    FROM public.accounts
   WHERE code ~ '^[0-9]+$' AND length(code) = v_len
     AND code::bigint BETWEEN v_lo AND v_hi;

  v_try := CASE WHEN v_max IS NULL THEN v_lo
                ELSE v_lo + ((v_max - v_lo) / v_step + 1) * v_step END;
  IF v_try <= v_hi THEN
    RETURN v_try::text;
  END IF;

  -- النطاق ممتلئ من الأعلى: أول فجوة متاحة.
  v_try := v_lo;
  WHILE v_try <= v_hi LOOP
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE code = v_try::text) THEN
      RETURN v_try::text;
    END IF;
    v_try := v_try + v_step;
  END LOOP;
  RAISE EXCEPTION 'لا توجد أرقام متاحة تحت الحساب %', v_parent;
END;
$$;

-- ─── 3. الرقم التالي لعائلة وعاء مالي ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.next_treasury_account_code(p_kind text)
RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_lo  int;
  v_hi  int;
  v_max int;
  v_try int;
BEGIN
  CASE upper(coalesce(p_kind, ''))
    WHEN 'CASH'   THEN v_lo := 1101; v_hi := 1110;
    WHEN 'BANK'   THEN v_lo := 1111; v_hi := 1130;
    WHEN 'WALLET' THEN v_lo := 1131; v_hi := 1199;
    ELSE RAISE EXCEPTION 'نوع وعاء غير معروف: %', p_kind;
  END CASE;

  SELECT max(code::int) INTO v_max
    FROM public.accounts
   WHERE code ~ '^[0-9]{4}$' AND code::int BETWEEN v_lo AND v_hi;

  v_try := coalesce(v_max + 1, v_lo);
  WHILE v_try <= v_hi LOOP
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE code = v_try::text) THEN
      RETURN v_try::text;
    END IF;
    v_try := v_try + 1;
  END LOOP;

  v_try := v_lo;
  WHILE v_try <= v_hi LOOP
    IF NOT EXISTS (SELECT 1 FROM public.accounts WHERE code = v_try::text) THEN
      RETURN v_try::text;
    END IF;
    v_try := v_try + 1;
  END LOOP;
  RAISE EXCEPTION 'نطاق الترقيم ممتلئ لهذا النوع (% – %)', v_lo, v_hi;
END;
$$;

-- ─── 4. إنشاء حساب في الدليل ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_chart_account(
  p_parent_id uuid,
  p_name_ar text,
  p_code text DEFAULT NULL,
  p_is_postable boolean DEFAULT true,
  p_requires_reconciliation boolean DEFAULT false,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_parent public.accounts%ROWTYPE;
  v_code   text;
  v_id     uuid;
  v_name   text := btrim(coalesce(p_name_ar, ''));
BEGIN
  PERFORM public.assert_can_manage_chart_accounts();
  PERFORM pg_advisory_xact_lock(hashtext('chart_account_code_allocation'));

  IF v_name = '' THEN
    RAISE EXCEPTION 'اسم الحساب مطلوب';
  END IF;

  SELECT * INTO v_parent FROM public.accounts WHERE id = p_parent_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الحساب الأب غير موجود';
  END IF;
  IF NOT v_parent.is_active THEN
    RAISE EXCEPTION 'الحساب الأب (%) غير نشط', v_parent.code;
  END IF;
  IF v_parent.is_postable THEN
    RAISE EXCEPTION 'الحساب % حساب ترحيلي؛ اختر حسابًا تجميعيًا ليكون أبًا', v_parent.code;
  END IF;
  IF EXISTS (SELECT 1 FROM public.accounts WHERE parent_id = p_parent_id AND btrim(name_ar) = v_name) THEN
    RAISE EXCEPTION 'يوجد حساب بنفس الاسم تحت %', v_parent.code;
  END IF;

  v_code := nullif(btrim(coalesce(p_code, '')), '');
  IF v_code IS NULL THEN
    v_code := public.next_chart_account_code(p_parent_id);
  ELSE
    IF v_code !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'رمز الحساب يجب أن يكون أرقامًا فقط';
    END IF;
    IF left(v_code, 1) <> left(v_parent.code, 1) THEN
      RAISE EXCEPTION 'رمز الحساب يجب أن يبدأ برقم القسم (%)', left(v_parent.code, 1);
    END IF;
    IF EXISTS (SELECT 1 FROM public.accounts WHERE code = v_code) THEN
      RAISE EXCEPTION 'الرمز % مستخدم بالفعل', v_code;
    END IF;
  END IF;

  INSERT INTO public.accounts
    (code, name_ar, account_type, parent_id, is_system, is_postable, is_active,
     requires_reconciliation, notes)
  VALUES
    (v_code, v_name, v_parent.account_type, v_parent.id, false, coalesce(p_is_postable, true), true,
     coalesce(p_requires_reconciliation, false), nullif(btrim(coalesce(p_notes, '')), ''))
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'code', v_code, 'name_ar', v_name,
                            'account_type', v_parent.account_type);
END;
$$;

-- ─── 5. إنشاء وعاء مالي مع حسابه ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_treasury_vessel(
  p_kind text,
  p_name_ar text,
  p_name_en text DEFAULT NULL,
  p_currency_code text DEFAULT NULL,
  p_is_default boolean DEFAULT false,
  p_notes text DEFAULT NULL,
  p_account_id uuid DEFAULT NULL,
  p_code text DEFAULT NULL,
  p_warehouse_id uuid DEFAULT NULL,
  p_bank_name text DEFAULT NULL,
  p_account_number text DEFAULT NULL,
  p_iban text DEFAULT NULL,
  p_brand_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_kind      text := upper(btrim(coalesce(p_kind, '')));
  v_name      text := btrim(coalesce(p_name_ar, ''));
  v_currency  text;
  v_root      uuid;
  v_acc_id    uuid := p_account_id;
  v_acc_code  text;
  v_id        uuid;
  v_box_code  text;
BEGIN
  PERFORM public.assert_can_manage_chart_accounts();
  PERFORM pg_advisory_xact_lock(hashtext('chart_account_code_allocation'));

  IF v_kind NOT IN ('CASH', 'BANK', 'WALLET') THEN
    RAISE EXCEPTION 'نوع الوعاء يجب أن يكون صندوقًا أو بنكًا أو محفظة';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'الاسم مطلوب';
  END IF;
  IF v_kind = 'BANK' AND btrim(coalesce(p_bank_name, '')) = '' THEN
    RAISE EXCEPTION 'اسم البنك مطلوب';
  END IF;

  v_currency := upper(coalesce(nullif(btrim(p_currency_code), ''),
    (SELECT nullif(btrim(cs.currency), '') FROM public.company_settings cs WHERE cs.id = 1),
    'YER'));

  IF v_acc_id IS NOT NULL THEN
    -- ربط بحساب قائم: يجب أن يكون أصلًا ترحيليًا نشطًا.
    SELECT code INTO v_acc_code FROM public.accounts
     WHERE id = v_acc_id AND is_postable AND is_active AND account_type::text = 'ASSET';
    IF v_acc_code IS NULL THEN
      RAISE EXCEPTION 'الحساب المختار يجب أن يكون حساب أصول ترحيليًا نشطًا';
    END IF;
  ELSE
    SELECT id INTO v_root FROM public.accounts WHERE code = '1100';
    IF v_root IS NULL THEN
      RAISE EXCEPTION 'الحساب التجميعي 1100 (النقدية وما في حكمها) غير موجود في الدليل';
    END IF;
    v_acc_code := public.next_treasury_account_code(v_kind);
    INSERT INTO public.accounts
      (code, name_ar, account_type, parent_id, is_system, is_postable, is_active,
       requires_reconciliation, notes)
    VALUES
      (v_acc_code, v_name, 'ASSET', v_root, false, true, true, true,
       CASE v_kind WHEN 'CASH' THEN 'حساب صندوق أُنشئ تلقائيًا من شاشة الصناديق'
                   WHEN 'BANK' THEN 'حساب بنكي أُنشئ تلقائيًا من شاشة البنوك'
                   ELSE 'حساب محفظة أُنشئ تلقائيًا من شاشة المحافظ' END)
    RETURNING id INTO v_acc_id;
  END IF;

  IF v_kind = 'CASH' THEN
    v_box_code := upper(nullif(btrim(coalesce(p_code, '')), ''));
    IF v_box_code IS NULL THEN
      v_box_code := 'CB-' || v_acc_code;
      WHILE EXISTS (SELECT 1 FROM public.cashboxes WHERE code = v_box_code) LOOP
        v_box_code := v_box_code || 'A';
      END LOOP;
    ELSIF EXISTS (SELECT 1 FROM public.cashboxes WHERE code = v_box_code) THEN
      RAISE EXCEPTION 'رمز الصندوق % مستخدم بالفعل', v_box_code;
    END IF;

    IF coalesce(p_is_default, false) THEN
      UPDATE public.cashboxes SET is_default = false WHERE is_default;
    END IF;

    INSERT INTO public.cashboxes
      (name_ar, name_en, code, account_id, currency_code, warehouse_id, is_default, is_active, notes)
    VALUES
      (v_name, nullif(btrim(coalesce(p_name_en, '')), ''), v_box_code, v_acc_id, v_currency,
       p_warehouse_id, coalesce(p_is_default, false), true, nullif(btrim(coalesce(p_notes, '')), ''))
    RETURNING id INTO v_id;
  ELSE
    IF coalesce(p_is_default, false) THEN
      UPDATE public.company_bank_accounts SET is_default = false WHERE kind = v_kind AND is_default;
    END IF;

    INSERT INTO public.company_bank_accounts
      (name_ar, name_en, kind, bank_name, account_number, iban, currency, currency_code,
       account_id, is_default, is_active, notes, brand_key)
    VALUES
      (v_name, nullif(btrim(coalesce(p_name_en, '')), ''), v_kind,
       coalesce(nullif(btrim(coalesce(p_bank_name, '')), ''), v_name),
       nullif(btrim(coalesce(p_account_number, '')), ''),
       nullif(upper(replace(coalesce(p_iban, ''), ' ', '')), ''),
       v_currency, v_currency, v_acc_id, coalesce(p_is_default, false), true,
       nullif(btrim(coalesce(p_notes, '')), ''),
       nullif(lower(btrim(coalesce(p_brand_key, ''))), ''))
    RETURNING id INTO v_id;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'kind', v_kind, 'account_id', v_acc_id,
                            'account_code', v_acc_code, 'code', v_box_code);
END;
$$;

REVOKE ALL ON FUNCTION public.assert_can_manage_chart_accounts() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.next_chart_account_code(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.next_treasury_account_code(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_chart_account(uuid, text, text, boolean, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_treasury_vessel(text, text, text, text, boolean, text, uuid, text, uuid, text, text, text, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.assert_can_manage_chart_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_chart_account_code(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.next_treasury_account_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_chart_account(uuid, text, text, boolean, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_treasury_vessel(text, text, text, text, boolean, text, uuid, text, uuid, text, text, text, text) TO authenticated;

COMMIT;
