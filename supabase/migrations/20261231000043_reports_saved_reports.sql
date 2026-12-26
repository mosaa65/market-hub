-- ============================================================================
-- 20261231000043_reports_saved_reports.sql
-- نطاق: «تقاريري المحفوظة» (خطة تطوير التقارير، المهندس 2: S1، القسم 5.3).
-- ----------------------------------------------------------------------------
-- يحفظ إعدادات التقرير فقط (الفلاتر والفترة والأعمدة والترتيب) وليس بياناته.
-- عند الفتح تُطبَّق صلاحيات المستخدم الحالي على البيانات كالمعتاد.
--
-- لا مُشغّلات ولا دوال على الجدول (القسم 6.0): updated_at وlast_opened_at وإلغاء
-- الافتراضي السابق عند تعيين افتراضي جديد يكتبها خادم التطبيق (المهندس 3، R11).
-- الفهرس الفريد الجزئي saved_reports_one_default ضمانة فقط.
--
-- RLS:
--   القراءة: المالك، أو أي موظف نشط (is_staff) إذا كانت المشاركة shared.
--   الإضافة والتعديل والحذف: المالك فقط، ولا يمكن نقل الملكية.
-- البيانات: جدول جديد فارغ. نقل localStorage القديم يتم من الواجهة (E10).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.saved_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  report_id text NOT NULL CHECK (char_length(report_id) BETWEEN 1 AND 120),
  domain text NOT NULL CHECK (char_length(domain) BETWEEN 1 AND 60),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
  config_version integer NOT NULL DEFAULT 1 CHECK (config_version >= 1),
  is_default boolean NOT NULL DEFAULT false,
  is_pinned boolean NOT NULL DEFAULT false,
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
  last_opened_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saved_reports_owner_domain_name_key UNIQUE (owner_id, domain, name)
);

COMMENT ON TABLE public.saved_reports IS
  'تقارير المستخدم المحفوظة بإعداداتها (config بعقد القسم 5.2 من خطة التقارير). لا يحفظ بيانات.';
COMMENT ON COLUMN public.saved_reports.config IS
  'حالة التقرير: الفترة (نسبية أو ثابتة)، المقارنة، البحث، الفلاتر، الترتيب، الأعمدة، العرض، حجم الصفحة.';
COMMENT ON COLUMN public.saved_reports.config_version IS
  'إصدار شكل config لترحيل الإعدادات عند تغيّر أعمدة التقرير.';

CREATE UNIQUE INDEX IF NOT EXISTS saved_reports_one_default
  ON public.saved_reports (owner_id, domain) WHERE is_default;
CREATE INDEX IF NOT EXISTS saved_reports_owner
  ON public.saved_reports (owner_id, domain, is_pinned DESC, last_opened_at DESC);
CREATE INDEX IF NOT EXISTS saved_reports_shared
  ON public.saved_reports (domain) WHERE visibility = 'shared';

ALTER TABLE public.saved_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS saved_reports_select ON public.saved_reports;
CREATE POLICY saved_reports_select ON public.saved_reports
  FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR (visibility = 'shared' AND public.is_staff(auth.uid()))
  );

DROP POLICY IF EXISTS saved_reports_insert ON public.saved_reports;
CREATE POLICY saved_reports_insert ON public.saved_reports
  FOR INSERT TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS saved_reports_update ON public.saved_reports;
CREATE POLICY saved_reports_update ON public.saved_reports
  FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS saved_reports_delete ON public.saved_reports;
CREATE POLICY saved_reports_delete ON public.saved_reports
  FOR DELETE TO authenticated
  USING (owner_id = auth.uid());

REVOKE ALL ON public.saved_reports FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.saved_reports TO authenticated;
GRANT ALL ON public.saved_reports TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
