-- ============================================================================
-- 20261231000001_multi_currency_foundation.sql
-- نطاق: العملات المتعددة — المرحلة 1 (الأساس): كتالوج العملات + أسعار الصرف
--        + حسابات فروقات العملة + رأس/سطور إعادة التقييم.
-- ----------------------------------------------------------------------------
-- المخطط فقط (ADR-008). لا منطق عمل في قاعدة البيانات؛ منطق الأسعار وفروقات
-- العملة يذهب إلى الباك إند (NestJS) في المراحل اللاحقة.
--
-- مبادئ ملزمة:
--   * لا يُعاد تسمية أي كود قائم ولا يُغيَّر نوعه ولا يُربط من جديد.
--   * إضافات فقط، متوافقة إلى الأمام، وقابلة للتكرار (IF NOT EXISTS / ON CONFLICT).
--   * لا بيانات تشغيلية ولا هوية شركة هنا؛ كتالوج العملات النظامي في البذور.
--   * exchange_rates سجل تاريخي ملحق فقط (Append-only): يُمنع UPDATE/DELETE.
--   * كل جدول جديد يحمل company_id (nullable) تمهيداً لتعدد الشركات؛ NULL = مشترك.
--
-- ملاحظة القرارات:
--   * حساب أرباح فروق العملة: كود جديد '4913' تحت 4900 (4900 حقولها قائمة 4911
--     و4912). حساب خسائر فروق العملة يوجد أصلاً: '5711' تحت 5900 (لا نغيّره).
--   * الترحيلات تُطبَّق قبل البذور في إعادة البناء (db reset): دليل الحسابات
--     يُزرع لاحقاً من seeds/01_system/03_chart_of_accounts.sql، ولذلك أُضيف
--     الحساب 4913 إلى البذرة أيضاً (مع بقائه هنا لقواعد سبق زرع دليلها).
--   * العملة الأساسية تبقى في company_settings.currency (موجودة) — نضيف فقط
--     إشارة اختيارية للعملة الأساسية في الكتالوج (is_base_seed لا؛ الأساسية لكل
--     شركة). لا نعدّل company_settings في هذه المرحلة (سيربطها الخادم بالكتالوج).
-- ============================================================================

BEGIN;

-- ── 1) كتالوج العملات ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.currencies (
  code            char(3) PRIMARY KEY,
  name_ar         text NOT NULL,
  name_en         text NOT NULL,
  symbol          text NOT NULL,
  decimal_places  smallint NOT NULL DEFAULT 2,
  is_active       boolean NOT NULL DEFAULT true,
  is_system       boolean NOT NULL DEFAULT false,
  sort_order      integer NOT NULL DEFAULT 100,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT currencies_code_iso CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z]{3}$'),
  CONSTRAINT currencies_decimal_places_range CHECK (decimal_places BETWEEN 0 AND 6),
  CONSTRAINT currencies_names_present CHECK (
    btrim(coalesce(name_ar, '')) <> '' AND btrim(coalesce(name_en, '')) <> '' AND btrim(coalesce(symbol, '')) <> ''
  )
);

COMMENT ON TABLE public.currencies IS
  'كتالوج العملات (ISO 4217). العملة الأساسية ليست هنا بل في company_settings.currency للمنشأة الواحدة وللمستقبل لكل شركة.';
COMMENT ON COLUMN public.currencies.decimal_places IS
  'عدد الكسور العشرية للعرض/التقريب (مثال: YER=0 أو 2، KWD=3، JPY=0). التقريب للأساسي يبقى بمنزلتين محاسبيتين.';
COMMENT ON COLUMN public.currencies.is_system IS
  'عملة من كتالوج النظام: لا تُحذف، وتُستخدم في البذور.';
COMMENT ON COLUMN public.currencies.is_active IS
  'العملات غير النشطة لا تُعرض في الاختيارات الجديدة لكنها تبقى لقراءة التاريخ.';

CREATE INDEX IF NOT EXISTS ix_currencies_active_order
  ON public.currencies (is_active, sort_order, code);

ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS currencies_read_staff ON public.currencies;
CREATE POLICY currencies_read_staff
  ON public.currencies FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS currencies_admin_write ON public.currencies;
CREATE POLICY currencies_admin_write
  ON public.currencies FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role)
      OR public.has_role(auth.uid(), 'manager'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role)
           OR public.has_role(auth.uid(), 'manager'::public.app_role));

REVOKE ALL ON TABLE public.currencies FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.currencies TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.currencies TO service_role;

-- ── 2) أسعار الصرف (سجل تاريخي ملحق فقط — Append-only) ─────────────────────
CREATE TABLE IF NOT EXISTS public.exchange_rates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_currency  char(3) NOT NULL REFERENCES public.currencies(code),
  to_currency    char(3) NOT NULL REFERENCES public.currencies(code),
  rate           numeric(24,10) NOT NULL,
  effective_date date NOT NULL,
  source         text,
  company_id     uuid,
  created_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exchange_rates_rate_positive CHECK (rate > 0),
  CONSTRAINT exchange_rates_pair_differs CHECK (from_currency <> to_currency)
);

COMMENT ON TABLE public.exchange_rates IS
  'سجل أسعار الصرف التاريخي (Append-only). المعنى: 1 وحدة من from_currency = rate وحدة من to_currency بتاريخ effective_date. لا تُعدَّل الصفوف القديمة؛ التصحيح بإضافة سعر جديد. company_id NULL = مشترك بين الشركات.';
COMMENT ON COLUMN public.exchange_rates.source IS
  'مصدر السعر: MANUAL / API / BANK — للتوثيق والتدقيق.';

-- سعر واحد لكل زوج/تاريخ/شركة. company_id NULL لا يُقارَن بـ UNIQUE عادي عبر
-- NULLS NOT DISTINCT (متاح من PG15). نستخدم فهرس فريد مركّباً مع coalesce.
CREATE UNIQUE INDEX IF NOT EXISTS ux_exchange_rates_pair_date_company
  ON public.exchange_rates (from_currency, to_currency, effective_date, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE INDEX IF NOT EXISTS ix_exchange_rates_lookup
  ON public.exchange_rates (from_currency, to_currency, effective_date DESC);

-- حارس الالتزام بالإلحاق فقط: يُمنع تعديل/حذف أي سعر صرف.
CREATE OR REPLACE FUNCTION public.tg_exchange_rates_append_only()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  RAISE EXCEPTION
    'exchange_rates is append-only: % is forbidden. Insert a new rate with a later effective_date instead.',
    TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS trg_exchange_rates_append_only ON public.exchange_rates;
CREATE TRIGGER trg_exchange_rates_append_only
  BEFORE UPDATE OR DELETE ON public.exchange_rates
  FOR EACH ROW EXECUTE FUNCTION public.tg_exchange_rates_append_only();

ALTER TABLE public.exchange_rates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exchange_rates_read_staff ON public.exchange_rates;
CREATE POLICY exchange_rates_read_staff
  ON public.exchange_rates FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- الكتابة عبر الخادم فقط (service_role) لضمان الالتزام بسياسات السعر؛
-- لا منح INSERT/UPDATE/DELETE لـ authenticated.
REVOKE ALL ON TABLE public.exchange_rates FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.exchange_rates TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.exchange_rates TO service_role;

REVOKE ALL ON FUNCTION public.tg_exchange_rates_append_only() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.tg_exchange_rates_append_only() TO service_role;

-- ── 3) إعادة تقييم فروق العملة (رؤوس + سطور) ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.fx_revaluations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revaluation_date  date NOT NULL,
  status            text NOT NULL DEFAULT 'DRAFT',
  journal_entry_id  uuid,
  total_gain        numeric(18,2) NOT NULL DEFAULT 0,
  total_loss        numeric(18,2) NOT NULL DEFAULT 0,
  notes             text,
  company_id        uuid,
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fx_revaluations_status_check CHECK (status = ANY (ARRAY['DRAFT'::text, 'POSTED'::text, 'REVERSED'::text])),
  CONSTRAINT fx_revaluations_totals_nonneg CHECK (total_gain >= 0 AND total_loss >= 0)
);

COMMENT ON TABLE public.fx_revaluations IS
  'رأس عملية إعادة تقييم الأرصدة بعملة أجنبية (Unrealized FX) في تاريخ نهاية فترة. يُنشأ من الخادم ويُرحّل قيده عند POSTED.';

CREATE TABLE IF NOT EXISTS public.fx_revaluation_lines (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revaluation_id  uuid NOT NULL REFERENCES public.fx_revaluations(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL REFERENCES public.accounts(id),
  partner_type    text,
  partner_id      uuid,
  currency_code   char(3) NOT NULL REFERENCES public.currencies(code),
  foreign_balance numeric(18,2) NOT NULL,
  old_rate        numeric(24,10) NOT NULL,
  new_rate        numeric(24,10) NOT NULL,
  base_before     numeric(18,2) NOT NULL,
  base_after      numeric(18,2) NOT NULL,
  gain_loss       numeric(18,2) NOT NULL,
  CONSTRAINT fx_revaluation_lines_rates_positive CHECK (old_rate > 0 AND new_rate > 0)
);

COMMENT ON TABLE public.fx_revaluation_lines IS
  'سطر إعادة تقييم: رصيد بعملة أجنبية على حساب/طرف، السعر القديم والجديد، والقيمة بالأساسي قبل/بعد، ومقدار الفرق (موجب=ربح، سالب=خسارة).';

CREATE INDEX IF NOT EXISTS ix_fx_revaluation_lines_reval
  ON public.fx_revaluation_lines (revaluation_id);
CREATE INDEX IF NOT EXISTS ix_fx_revaluation_lines_account
  ON public.fx_revaluation_lines (account_id);

ALTER TABLE public.fx_revaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fx_revaluation_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fx_revaluations_read_finance ON public.fx_revaluations;
CREATE POLICY fx_revaluations_read_finance
  ON public.fx_revaluations FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

DROP POLICY IF EXISTS fx_revaluation_lines_read_finance ON public.fx_revaluation_lines;
CREATE POLICY fx_revaluation_lines_read_finance
  ON public.fx_revaluation_lines FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

-- الكتابة عبر الخادم فقط (service_role).
REVOKE ALL ON TABLE public.fx_revaluations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.fx_revaluation_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.fx_revaluations TO authenticated;
GRANT SELECT ON TABLE public.fx_revaluation_lines TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.fx_revaluations TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.fx_revaluation_lines TO service_role;

-- ── 4) حساب أرباح فروق العملة (خسائرها موجود '5711' تحت 5900) ──────────────
-- 4911 «إيرادات أخرى» و4912 «إيرادات جزاءات وخصومات»؛ نختار 4913.
INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '4913', 'أرباح فروق العملة', 'REVENUE', p.id, true, true, false,
       'ربح محقق/غير محقق من تغيّر أسعار الصرف مقابل العملة الأساسية. يُستخدم حساب خسائر فروق العملة الموجود 5711 للطرف المقابل.'
FROM public.accounts p
WHERE p.code = '4900'
ON CONFLICT (code) DO NOTHING;

DO $verify_fx_accounts$
BEGIN
  -- في db reset تُطبَّق الترحيلات قبل البذور فيكون جدول accounts فارغاً هنا؛
  -- يُزرع 4913/5711 من 03_chart_of_accounts.sql بعد الترحيلات. نتحقق فقط من
  -- قاعدة دليلها مزروع فعلاً (ترقية قاعدة قائمة).
  IF NOT EXISTS (SELECT 1 FROM public.accounts) THEN
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.accounts WHERE code IN ('4913') AND is_postable AND is_active AND account_type::text = 'REVENUE') <> 1 THEN
    RAISE EXCEPTION 'Multi-currency foundation: FX gain account 4913 is missing or misconfigured';
  END IF;
  IF (SELECT count(*) FROM public.accounts WHERE code = '5711' AND is_postable AND is_active AND account_type::text = 'EXPENSE') <> 1 THEN
    RAISE EXCEPTION 'Multi-currency foundation: FX loss account 5711 is missing or misconfigured';
  END IF;
END;
$verify_fx_accounts$;

COMMIT;
NOTIFY pgrst, 'reload schema';
