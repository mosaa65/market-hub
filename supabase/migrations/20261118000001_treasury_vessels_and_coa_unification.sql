-- ============================================================================
-- 20261118000001_treasury_vessels_and_coa_unification.sql
--
-- المرحلة 1 — توحيد قاعدة البيانات والبذور للأوعية المالية ودليل الحسابات:
--   1. ربط حساب 1101 (النقدية بالصندوق) بالحساب الأب 1100 في شجرة الحسابات.
--   2. ضمان وجود وعاء افتراضي واحد فقط لكل قناة (نقد / بنك / محفظة) عبر
--      تطبيع أي تكرار سابق وفرض فهارس جزئية فريدة (Partial Unique Indexes).
--   3. إنشاء «الحساب البنكي الرئيسي» و«المحفظة الإلكترونية الرئيسية» لقواعد
--      البيانات القائمة التي تخلو من أوعية بنكية أو محافظ إلكترونية، بشكل
--      محايد ومتكرر بأمان (Idempotent) دون المساس بحسابات المنشآت المخصّصة.
--   4. تحديث دالة resolve_document_settlement_account وإضافة دالة مساعدة
--      resolve_default_settlement_vessel لتوحيد منطق اختيار الوعاء والحساب
--      عبر الصندوق والبنك والمحفظة.
-- ============================================================================

BEGIN;

-- ── 1. إصلاح ربط الحساب 1101 بالأب 1100 (والتحقق من 1111 و 1131) ─────────────
UPDATE public.accounts child
   SET parent_id = parent.id
  FROM (VALUES
    ('1101', '1100'),
    ('1111', '1100'),
    ('1131', '1100')
  ) AS links(child_code, parent_code)
  JOIN public.accounts parent ON parent.code = links.parent_code
 WHERE child.code = links.child_code
   AND child.parent_id IS DISTINCT FROM parent.id;

-- ── 2. تطبيع أي تعدد في علامة is_default قبل فرض الفهارس الفريدة ───────────────
WITH ranked_cashboxes AS (
  SELECT id,
         row_number() OVER (
           ORDER BY is_active DESC, (code = 'CASH-MAIN') DESC, created_at ASC, id ASC
         ) AS rn
    FROM public.cashboxes
   WHERE is_default = true
)
UPDATE public.cashboxes c
   SET is_default = false,
       updated_at = now()
  FROM ranked_cashboxes r
 WHERE c.id = r.id
   AND r.rn > 1;

WITH ranked_bank_accounts AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY kind
           ORDER BY is_active DESC, updated_at DESC, created_at ASC, id ASC
         ) AS rn
    FROM public.company_bank_accounts
   WHERE is_default = true
)
UPDATE public.company_bank_accounts b
   SET is_default = false,
       updated_at = now()
  FROM ranked_bank_accounts r
 WHERE b.id = r.id
   AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS ux_cashboxes_single_default
  ON public.cashboxes (is_default)
  WHERE is_default = true;

CREATE UNIQUE INDEX IF NOT EXISTS ux_company_bank_accounts_single_default_per_kind
  ON public.company_bank_accounts (kind)
  WHERE is_default = true;

-- ── 3. تهيئة الأوعية الافتراضية في قواعد البيانات القائمة (إذا كانت الحسابات موجودة)
INSERT INTO public.cashboxes (name_ar, name_en, code, account_id, is_default, is_active)
SELECT
  'الصندوق الرئيسي',
  'Main Cashbox',
  'CASH-MAIN',
  a.id,
  NOT EXISTS (SELECT 1 FROM public.cashboxes WHERE is_default = true),
  true
FROM public.accounts a
WHERE a.code = '1101'
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.company_bank_accounts (
  name_ar, name_en, kind, bank_name, currency, account_id, is_default, is_active, notes
)
SELECT
  'الحساب البنكي الرئيسي',
  'Main Bank Account',
  'BANK',
  'حساب بنكي عام',
  coalesce((SELECT nullif(btrim(cs.currency), '') FROM public.company_settings cs WHERE cs.id = 1), 'YER'),
  a.id,
  NOT EXISTS (SELECT 1 FROM public.company_bank_accounts WHERE kind = 'BANK' AND is_default = true),
  true,
  'حساب بنكي افتراضي عام للتحويلات المصرفية حتى إضافة حسابات المنشأة الخاصة.'
FROM public.accounts a
WHERE a.code = '1111'
  AND NOT EXISTS (SELECT 1 FROM public.company_bank_accounts WHERE kind = 'BANK');

INSERT INTO public.company_bank_accounts (
  name_ar, name_en, kind, bank_name, currency, account_id, is_default, is_active, notes
)
SELECT
  'المحفظة الإلكترونية الرئيسية',
  'Main E-Wallet',
  'WALLET',
  'محفظة إلكترونية عامة',
  coalesce((SELECT nullif(btrim(cs.currency), '') FROM public.company_settings cs WHERE cs.id = 1), 'YER'),
  a.id,
  NOT EXISTS (SELECT 1 FROM public.company_bank_accounts WHERE kind = 'WALLET' AND is_default = true),
  true,
  'محفظة إلكترونية افتراضية عامة حتى إضافة محافظ المنشأة الخاصة.'
FROM public.accounts a
WHERE a.code = '1131'
  AND NOT EXISTS (SELECT 1 FROM public.company_bank_accounts WHERE kind = 'WALLET');

-- إذا وُجدت أوعية مفعّلة سابقة بدون أي وعاء افتراضي مُعلَّم، نُعيّن الأقدم كافتراضي.
WITH first_active_cashbox AS (
  SELECT id
    FROM public.cashboxes
   WHERE is_active = true
   ORDER BY created_at ASC, id ASC
   LIMIT 1
)
UPDATE public.cashboxes c
   SET is_default = true,
       updated_at = now()
  FROM first_active_cashbox f
 WHERE c.id = f.id
   AND NOT EXISTS (SELECT 1 FROM public.cashboxes WHERE is_default = true);

WITH first_active_bank AS (
  SELECT DISTINCT ON (kind) id, kind
    FROM public.company_bank_accounts
   WHERE is_active = true
   ORDER BY kind, created_at ASC, id ASC
)
UPDATE public.company_bank_accounts b
   SET is_default = true,
       updated_at = now()
  FROM first_active_bank f
 WHERE b.id = f.id
   AND NOT EXISTS (
     SELECT 1 FROM public.company_bank_accounts x
      WHERE x.kind = f.kind AND x.is_default = true
   );

-- ── 4. توحيد دالة تحديد الوعاء الافتراضي لطريقة الدفع ─────────────────────────
CREATE OR REPLACE FUNCTION public.resolve_default_settlement_vessel(p_method text)
RETURNS TABLE(cashbox_id uuid, bank_account_id uuid, account_code text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_norm text := lower(btrim(coalesce(p_method, '')));
  v_catalog_id text;
  v_ledger_kind text;
BEGIN
  IF v_norm IN ('', 'credit', 'split') THEN
    RETURN;
  END IF;

  v_catalog_id := public.payment_method_resolve_id(v_norm);

  SELECT m.ledger_kind
    INTO v_ledger_kind
    FROM public.payment_methods m
   WHERE m.id = coalesce(v_catalog_id, v_norm)
   LIMIT 1;

  IF v_ledger_kind IS NULL THEN
    IF v_norm = 'cash' THEN
      v_ledger_kind := 'CASH';
    ELSIF v_norm IN ('bank_transfer', 'bank', 'card') THEN
      v_ledger_kind := 'BANK';
    ELSIF v_norm IN ('mobile_money', 'wallet') THEN
      v_ledger_kind := 'WALLET';
    END IF;
  END IF;

  IF v_ledger_kind = 'CASH' THEN
    RETURN QUERY
    SELECT c.id, NULL::uuid, a.code
      FROM public.cashboxes c
      JOIN public.accounts a ON a.id = c.account_id
     WHERE c.is_active = true
     ORDER BY c.is_default DESC, c.created_at ASC, c.id ASC
     LIMIT 1;
    RETURN;
  ELSIF v_ledger_kind IN ('BANK', 'CARD') THEN
    RETURN QUERY
    SELECT NULL::uuid, b.id, a.code
      FROM public.company_bank_accounts b
      JOIN public.accounts a ON a.id = b.account_id
     WHERE b.is_active = true
       AND b.kind = 'BANK'
     ORDER BY b.is_default DESC, b.created_at ASC, b.id ASC
     LIMIT 1;
    RETURN;
  ELSIF v_ledger_kind = 'WALLET' THEN
    RETURN QUERY
    SELECT NULL::uuid, b.id, a.code
      FROM public.company_bank_accounts b
      JOIN public.accounts a ON a.id = b.account_id
     WHERE b.is_active = true
       AND b.kind = 'WALLET'
     ORDER BY b.is_default DESC, b.created_at ASC, b.id ASC
     LIMIT 1;
    RETURN;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_default_settlement_vessel(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_default_settlement_vessel(text) TO authenticated, service_role;

COMMENT ON FUNCTION public.resolve_default_settlement_vessel(text) IS
  'يعيد الوعاء الافتراضي المفعّل (cashbox_id أو bank_account_id) وكود حسابه المالي لقنوات النقد والبنك والمحفظة.';

-- ── 5. تحديث دالة resolve_document_settlement_account لدعم تماثل الأوعية ─────
CREATE OR REPLACE FUNCTION public.resolve_document_settlement_account(
  p_payment_method text,
  p_cashbox_id uuid DEFAULT NULL::uuid,
  p_bank_account_id uuid DEFAULT NULL::uuid,
  p_payment_method_id text DEFAULT NULL::text
) RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_code text;
  v_norm_method text := lower(btrim(coalesce(p_payment_method, '')));
  v_norm_catalog_id text := lower(btrim(coalesce(p_payment_method_id, '')));
  v_resolved_id text;
  v_setting_code text;
  v_catalog_code text;
BEGIN
  -- 0. الآجل والمجزأ كحالة مستند لا تملك حساب تسوية نقدية واحد
  IF v_norm_method IN ('credit', 'split') OR v_norm_catalog_id IN ('credit', 'split') THEN
    RETURN NULL;
  END IF;

  -- 1. الصندوق الممرّر صراحةً
  IF p_cashbox_id IS NOT NULL THEN
    SELECT a.code INTO v_code
      FROM public.cashboxes c
      JOIN public.accounts a ON a.id = c.account_id
     WHERE c.id = p_cashbox_id AND c.is_active = true;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 2. البنك أو المحفظة الممرّرة صراحةً
  IF p_bank_account_id IS NOT NULL THEN
    SELECT a.code INTO v_code
      FROM public.company_bank_accounts b
      JOIN public.accounts a ON a.id = b.account_id
     WHERE b.id = p_bank_account_id AND b.is_active = true;

    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  -- 3. الشيكات التاريخية: 1221 أوراق قبض
  IF v_norm_method = 'cheque' OR v_norm_catalog_id = 'cheque' THEN
    SELECT a.code INTO v_code FROM public.accounts a WHERE a.code = '1221';
    IF v_code IS NOT NULL THEN
      RETURN v_code;
    END IF;
  END IF;

  v_resolved_id := coalesce(
    nullif(v_norm_catalog_id, ''),
    public.payment_method_resolve_id(v_norm_method)
  );

  -- 4. إذا خصّصت المنشأة حساباً فرعياً مختلفاً عن الحساب التجميعي في إعدادات الطريقة، يُقدَّم
  IF v_resolved_id IS NOT NULL AND v_resolved_id <> '' THEN
    SELECT a.code INTO v_setting_code
      FROM public.payment_method_settings s
      JOIN public.accounts a ON a.id = s.default_account_id
     WHERE s.payment_method_id = v_resolved_id;

    SELECT m.default_account_code INTO v_catalog_code
      FROM public.payment_methods m
     WHERE m.id = v_resolved_id;

    IF v_setting_code IS NOT NULL
       AND v_catalog_code IS NOT NULL
       AND v_setting_code <> v_catalog_code THEN
      RETURN v_setting_code;
    END IF;
  END IF;

  -- 5. الوعاء الافتراضي المفعّل للقناة (صندوق افتراضي / بنك افتراضي / محفظة افتراضية)
  SELECT v.account_code INTO v_code
    FROM public.resolve_default_settlement_vessel(coalesce(nullif(v_norm_method, ''), v_resolved_id)) v;
  IF v_code IS NOT NULL THEN
    RETURN v_code;
  END IF;

  -- 6. إعداد المنشأة أو افتراضي الكتالوج ثم المرجع التاريخي
  IF v_setting_code IS NOT NULL THEN
    RETURN v_setting_code;
  END IF;
  IF v_catalog_code IS NOT NULL THEN
    RETURN v_catalog_code;
  END IF;

  RETURN public.ledger_account_code_for_payment_method(coalesce(nullif(v_norm_method, ''), v_norm_catalog_id));
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_document_settlement_account(text, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_document_settlement_account(text, uuid, uuid, text) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
