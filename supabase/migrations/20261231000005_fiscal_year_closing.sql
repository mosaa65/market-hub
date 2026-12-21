-- ============================================================================
-- 20261231000002_fiscal_year_closing.sql — الإقفال السنوي الرسمي
-- ----------------------------------------------------------------------------
-- 1) fiscal_years: سجل حالة كل سنة مالية (مفتوحة/مقفلة) وقيد إقفالها ونتيجتها.
-- 2) fiscal_year_events: سجل تدقيق مقروء لكل فتح/إقفال/إعادة فتح لسنة أو فترة.
-- 3) قفل الترحيل على مستوى قاعدة البيانات: لا يُنشأ قيد ولا يُنقل تاريخ قيد
--    إلى فترة مقفلة مهما كان المسار (خادم، دالة، استيراد).
-- 4) لا تُعاد فترة إلى OPEN داخل سنة مقفلة إلا من مسار إعادة فتح السنة نفسه.
-- الكتابة كلها من خادم NestJS (service role)؛ القراءة للمالك والمدير والمحاسب.
-- ============================================================================

BEGIN;

-- ─── 1) السنوات المالية ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_years (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year          integer NOT NULL UNIQUE CHECK (fiscal_year BETWEEN 2000 AND 2100),
  status               text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  closing_entry_id     uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  closing_entry_number text,
  revenue_total        numeric(18,2) NOT NULL DEFAULT 0,
  expense_total        numeric(18,2) NOT NULL DEFAULT 0,
  net_result           numeric(18,2) NOT NULL DEFAULT 0,
  drawings_total       numeric(18,2) NOT NULL DEFAULT 0,
  drawings_target_code text,
  retained_account_code text NOT NULL DEFAULT '3911',
  closed_at            timestamptz,
  closed_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reopened_at          timestamptz,
  reopened_by          uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reopen_reason        text,
  reopen_count         integer NOT NULL DEFAULT 0,
  notes                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fiscal_years_closed_has_entry CHECK (
    status = 'OPEN' OR (closed_at IS NOT NULL))
);

COMMENT ON TABLE public.fiscal_years IS
  'حالة السنة المالية: OPEN أو CLOSED. الإقفال يرحّل أرصدة الإيرادات والمصروفات إلى الأرباح المحتجزة بقيد 31/12 ويقفل الفترات الاثنتي عشرة.';

-- كل سنة لها فترات قائمة تُسجَّل مفتوحة (أو مقفلة إن كانت كل فتراتها مقفلة وليس لها قيد إقفال: تبقى OPEN حتى يُقفلها المستخدم رسميًا).
INSERT INTO public.fiscal_years (fiscal_year, status)
SELECT DISTINCT fp.fiscal_year, 'OPEN'
  FROM public.fiscal_periods fp
ON CONFLICT (fiscal_year) DO NOTHING;

CREATE INDEX IF NOT EXISTS fiscal_years_status_idx ON public.fiscal_years (status, fiscal_year DESC);

-- ─── 2) سجل الأحداث ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_year_events (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year          integer NOT NULL,
  action               text NOT NULL CHECK (action IN (
                         'YEAR_OPENED','YEAR_CLOSED','YEAR_REOPENED',
                         'PERIOD_CLOSED','PERIOD_OPENED')),
  period_code          text,
  journal_entry_id     uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
  journal_entry_number text,
  net_result           numeric(18,2),
  reason               text,
  actor_id             uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS fiscal_year_events_year_idx
  ON public.fiscal_year_events (fiscal_year, created_at DESC);

-- ─── صلاحيات القراءة ────────────────────────────────────────────────────────
ALTER TABLE public.fiscal_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fiscal_year_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fiscal_years_select ON public.fiscal_years;
CREATE POLICY fiscal_years_select ON public.fiscal_years
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS fiscal_year_events_select ON public.fiscal_year_events;
CREATE POLICY fiscal_year_events_select ON public.fiscal_year_events
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role) OR
    public.has_role(auth.uid(), 'manager'::public.app_role) OR
    public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

REVOKE INSERT, UPDATE, DELETE ON public.fiscal_years, public.fiscal_year_events FROM authenticated, anon;
GRANT SELECT ON public.fiscal_years, public.fiscal_year_events TO authenticated;
GRANT ALL ON public.fiscal_years, public.fiscal_year_events TO service_role;

-- ─── 3) قفل الترحيل في الفترات المقفلة على مستوى قاعدة البيانات ─────────────
-- assert_period_open يرفض أي تاريخ داخل فترة CLOSED (التواريخ خارج الفترات
-- المعرّفة يحكمها الخادم). المشغّل يغطي الإدخال ونقل التاريخ فقط؛ تغيير الحالة
-- إلى REVERSED على قيد قديم مسموح لأن العكس يُرحَّل بقيد جديد في فترة مفتوحة.
CREATE OR REPLACE FUNCTION public.tg_journal_entries_period_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.entry_date IS DISTINCT FROM OLD.entry_date THEN
    PERFORM public.assert_period_open(NEW.entry_date);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_journal_entries_period_lock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_journal_entries_period_lock() TO service_role;

DROP TRIGGER IF EXISTS trg_journal_entries_period_lock ON public.journal_entries;
CREATE TRIGGER trg_journal_entries_period_lock
  BEFORE INSERT OR UPDATE OF entry_date ON public.journal_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_journal_entries_period_lock();

-- ─── 4) حماية فترات السنة المقفلة ───────────────────────────────────────────
-- فتح فترة داخل سنة مقفلة يكسر نتيجة الإقفال؛ يُسمح به فقط داخل معاملة
-- الإقفال/إعادة الفتح التي تضبط app.fiscal_year_maintenance = 'on' محليًا.
CREATE OR REPLACE FUNCTION public.tg_fiscal_periods_year_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.status = 'OPEN'
     AND OLD.status = 'CLOSED'
     AND coalesce(current_setting('app.fiscal_year_maintenance', true), '') <> 'on'
     AND EXISTS (
       SELECT 1 FROM public.fiscal_years fy
        WHERE fy.fiscal_year = NEW.fiscal_year AND fy.status = 'CLOSED')
  THEN
    RAISE EXCEPTION
      'السنة المالية % مقفلة. لا يمكن فتح الفترة % إلا بإعادة فتح السنة من شاشة الإقفال.',
      NEW.fiscal_year, NEW.code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_fiscal_periods_year_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_fiscal_periods_year_guard() TO service_role;

DROP TRIGGER IF EXISTS trg_fiscal_periods_year_guard ON public.fiscal_periods;
CREATE TRIGGER trg_fiscal_periods_year_guard
  BEFORE UPDATE OF status ON public.fiscal_periods
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_fiscal_periods_year_guard();

-- استعلامات أرصدة الإقفال تمشي على القيود حسب التاريخ.
CREATE INDEX IF NOT EXISTS ix_journal_entries_date_status
  ON public.journal_entries (entry_date, status);
CREATE INDEX IF NOT EXISTS ix_journal_entries_source
  ON public.journal_entries (source_type, source_id);

-- ─── Realtime ───────────────────────────────────────────────────────────────
DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime does not exist; skipping';
    RETURN;
  END IF;
  FOREACH t IN ARRAY ARRAY['fiscal_periods','fiscal_years','fiscal_year_events'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
