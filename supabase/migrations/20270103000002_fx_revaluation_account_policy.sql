-- ============================================================================
--  20270103000002_fx_revaluation_account_policy.sql
--  إصلاح A3 / L1 (مراجعة فروقات العملات 2027-01-02):
--  وفق IAS 21 تُعاد ترجمة البنود النقدية فقط بسعر الإقفال؛ البنود غير النقدية
--  (الإيرادات والمصروفات وحقوق الملكية والمخزون والأصول الثابتة والمدفوعات
--  المقدمة والدفعات المقدمة) تبقى بسعر المعاملة التاريخي.
--
--  accounts.fx_revaluation_policy:
--    AUTO     (افتراضي) يُحدَّد بالقاعدة في public.fx_account_is_revaluable
--    MONETARY يُعاد تقييمه دائماً
--    NONE     لا يُعاد تقييمه أبداً
--  القاعدة الافتراضية لـ AUTO: الأصول والخصوم فقط، باستثناء عائلات غير نقدية
--  معروفة في دليل الحسابات النظامي (13xx مخزون، 14xx أصول ثابتة، 15xx مدفوعات
--  ومصروفات مؤجلة، 1132 سلف الموردين، 2121 دفعات العملاء المقدمة).
--  القاعدة في دالة وليست بيانات، لأن البذور تُطبّق بعد الترحيلات في قاعدة جديدة.
-- ============================================================================

BEGIN;

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS fx_revaluation_policy text NOT NULL DEFAULT 'AUTO';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'accounts_fx_revaluation_policy_check'
       AND conrelid = 'public.accounts'::regclass
  ) THEN
    ALTER TABLE public.accounts
      ADD CONSTRAINT accounts_fx_revaluation_policy_check
      CHECK (fx_revaluation_policy IN ('AUTO', 'MONETARY', 'NONE'));
  END IF;
END $$;

COMMENT ON COLUMN public.accounts.fx_revaluation_policy IS
  'سياسة إعادة تقييم فروق العملة: AUTO حسب القاعدة الافتراضية (بنود نقدية فقط)، MONETARY دائماً، NONE أبداً.';

CREATE OR REPLACE FUNCTION public.fx_account_is_revaluable(
  p_policy text,
  p_account_type text,
  p_code text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path TO 'public'
AS $$
  SELECT CASE upper(coalesce(p_policy, 'AUTO'))
           WHEN 'MONETARY' THEN true
           WHEN 'NONE' THEN false
           ELSE upper(coalesce(p_account_type, '')) IN ('ASSET', 'LIABILITY')
                AND coalesce(p_code, '') !~ '^1[345]'
                AND coalesce(p_code, '') NOT IN ('1132', '2121')
         END
$$;

COMMENT ON FUNCTION public.fx_account_is_revaluable(text, text, text) IS
  'هل يدخل الحساب في إعادة تقييم فروق العملة؟ يطبّق accounts.fx_revaluation_policy مع القاعدة الافتراضية للبنود النقدية.';

REVOKE ALL ON FUNCTION public.fx_account_is_revaluable(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fx_account_is_revaluable(text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
