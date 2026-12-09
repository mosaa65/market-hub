-- ============================================================================
-- 20261209000002_hr_foundation.sql
-- نطاق: HR — الأساس (المرحلة 0) + البيانات الرئيسية للتنظيم (المرحلة 1)
-- ============================================================================
-- ما هذا الملف؟
--   المخطط فقط: جداول، قيود، فهارس، تعدادات، RLS.
--   لا منطق أعمال — كل قواعد سير العمل تعيش في backend/src/modules/hr/**.
--
-- المرجع: HRM_SYSTEM_IMPLEMENTATION_PLAN.md §6 (المرحلة 0 و1)
--         ADR-002 (خروج منطق الأعمال من PostgreSQL)
--         ADR-008 (قواعد الترحيلات وإضافة الوحدات)
--
-- ملاحظات تصميمية:
--   * كل الجداول public.* وبأسماء snake_case.
--   * المال numeric(18,2) والنسب numeric(9,4) — لا تُستخدم في هذه المرحلة لكنها
--     مثبتة كاصطلاح للمراحل التالية.
--   * لا tenant_id: المشروع شركة واحدة لكل نشر (تعدد المستأجرين في platform_*).
--   * إعادة استخدام expense_cost_centers كبعد مراكز التكلفة — لا جدول HR موازٍ.
--   * الإدارات والوظائف "بيانات مرجعية" — تُدار من owner/manager.
-- ============================================================================

BEGIN;

-- ── التعدادات ───────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_employment_status') THEN
    CREATE TYPE public.hr_employment_status AS ENUM (
      'DRAFT', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_contract_type') THEN
    CREATE TYPE public.hr_contract_type AS ENUM (
      'PERMANENT', 'FIXED_TERM', 'PART_TIME', 'CONTRACTOR'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_component_type') THEN
    CREATE TYPE public.hr_component_type AS ENUM (
      'EARNING', 'DEDUCTION', 'EMPLOYER_CONTRIBUTION'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_component_calc') THEN
    CREATE TYPE public.hr_component_calc AS ENUM (
      'FIXED', 'PERCENT_OF_BASIC', 'PERCENT_OF_GROSS', 'PER_DAY', 'PER_HOUR', 'FORMULA_REF'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_payroll_run_status') THEN
    CREATE TYPE public.hr_payroll_run_status AS ENUM (
      'DRAFT', 'CALCULATED', 'REVIEWED', 'APPROVED', 'POSTED', 'PAID',
      'CLOSED', 'CANCELLED', 'REVERSED'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_payroll_period_status') THEN
    CREATE TYPE public.hr_payroll_period_status AS ENUM ('OPEN', 'CLOSED');
  END IF;
END $$;

-- ── إعدادات الموارد البشرية ──────────────────────────────────────────────────
-- صف واحد لكل نشر (مثل company_settings.id = 1).
-- الأعمدة المالية غير موجودة هنا: النسب والأساس في JSON قابل للتوسّع.

CREATE TABLE IF NOT EXISTS public.hr_settings (
    id integer PRIMARY KEY DEFAULT 1,
    working_days numeric(4,1) NOT NULL DEFAULT 26,
    weekend_days text[] NOT NULL DEFAULT ARRAY['friday']::text[],
    overtime_multiplier numeric(9,4) NOT NULL DEFAULT 1.5000,
    holiday_overtime_multiplier numeric(9,4) NOT NULL DEFAULT 2.0000,
    proration_basis text NOT NULL DEFAULT 'WORKING_DAYS',
    allow_owner_self_approval boolean NOT NULL DEFAULT false,
    audit_salary_views boolean NOT NULL DEFAULT true,
    enable_performance boolean NOT NULL DEFAULT false,
    enable_self_service boolean NOT NULL DEFAULT false,
    payslip_template text,
    extra jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_by uuid,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_settings_singleton CHECK (id = 1),
    CONSTRAINT hr_settings_proration_basis_check
      CHECK (proration_basis IN ('CALENDAR_DAYS', 'WORKING_DAYS')),
    CONSTRAINT hr_settings_working_days_check
      CHECK (working_days > 0 AND working_days <= 31),
    CONSTRAINT hr_settings_overtime_check
      CHECK (overtime_multiplier >= 1 AND holiday_overtime_multiplier >= 1),
    CONSTRAINT hr_settings_updated_by_fkey
      FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

-- ── منح القدرات (طبقة الصلاحيات الدقيقة) ─────────────────────────────────────
-- الأدوار الخمسة تبقى البوابة الخشنة؛ هذا الجدول يمنح قدرات HR الدقيقة
-- (اعتماد إجازة، اعتماد رواتب، رؤية رواتب…) دون إضافة دور إلى app_role.
-- القدرة نصّ حر (قابلة للتوسّع) ويُتحقق منها في الباك إند.

CREATE TABLE IF NOT EXISTS public.hr_role_grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    capability text NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_role_grants_capability_not_blank
      CHECK (btrim(capability) <> ''),
    CONSTRAINT hr_role_grants_unique UNIQUE (user_id, capability),
    CONSTRAINT hr_role_grants_user_fkey
      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
    CONSTRAINT hr_role_grants_granted_by_fkey
      FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_role_grants_user_idx
  ON public.hr_role_grants (user_id);

-- ── الإدارات (شجرة) ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_departments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text,
    name_ar text NOT NULL,
    name_en text,
    parent_id uuid,
    manager_employee_id uuid,          -- يُربط لاحقاً بـ hr_employees (المرحلة 2)
    cost_center_id uuid,               -- إعادة استخدام expense_cost_centers
    is_active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_departments_name_not_blank CHECK (btrim(name_ar) <> ''),
    CONSTRAINT hr_departments_not_self_parent CHECK (parent_id IS DISTINCT FROM id),
    CONSTRAINT hr_departments_code_unique UNIQUE (code),
    CONSTRAINT hr_departments_parent_fkey
      FOREIGN KEY (parent_id) REFERENCES public.hr_departments(id) ON DELETE RESTRICT,
    CONSTRAINT hr_departments_cost_center_fkey
      FOREIGN KEY (cost_center_id) REFERENCES public.expense_cost_centers(id) ON DELETE SET NULL,
    CONSTRAINT hr_departments_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_departments_parent_idx
  ON public.hr_departments (parent_id);
CREATE INDEX IF NOT EXISTS hr_departments_active_idx
  ON public.hr_departments (is_active, sort_order);

-- ── الوظائف / الدرجات ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_positions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text,
    title_ar text NOT NULL,
    title_en text,
    department_id uuid,
    grade text,
    default_basic_salary numeric(18,2),
    reports_to_position_id uuid,
    is_active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_positions_title_not_blank CHECK (btrim(title_ar) <> ''),
    CONSTRAINT hr_positions_not_self_reports CHECK (reports_to_position_id IS DISTINCT FROM id),
    CONSTRAINT hr_positions_default_salary_check
      CHECK (default_basic_salary IS NULL OR default_basic_salary >= 0),
    CONSTRAINT hr_positions_code_unique UNIQUE (code),
    CONSTRAINT hr_positions_department_fkey
      FOREIGN KEY (department_id) REFERENCES public.hr_departments(id) ON DELETE RESTRICT,
    CONSTRAINT hr_positions_reports_to_fkey
      FOREIGN KEY (reports_to_position_id) REFERENCES public.hr_positions(id) ON DELETE SET NULL,
    CONSTRAINT hr_positions_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_positions_department_idx
  ON public.hr_positions (department_id);
CREATE INDEX IF NOT EXISTS hr_positions_active_idx
  ON public.hr_positions (is_active, sort_order);

-- ── Row Level Security ──────────────────────────────────────────────────────
-- النمط مطابق لبقية المشروع: قراءة لكل موظف نشط (is_staff)، وإدارة للمالك/المدير.

ALTER TABLE public.hr_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_settings_read ON public.hr_settings;
CREATE POLICY hr_settings_read ON public.hr_settings
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_settings_manage ON public.hr_settings;
CREATE POLICY hr_settings_manage ON public.hr_settings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

ALTER TABLE public.hr_role_grants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_role_grants_read_own ON public.hr_role_grants;
CREATE POLICY hr_role_grants_read_own ON public.hr_role_grants
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.has_role(auth.uid(), 'owner'::public.app_role));
DROP POLICY IF EXISTS hr_role_grants_manage ON public.hr_role_grants;
CREATE POLICY hr_role_grants_manage ON public.hr_role_grants
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

ALTER TABLE public.hr_departments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_departments_read ON public.hr_departments;
CREATE POLICY hr_departments_read ON public.hr_departments
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_departments_manage ON public.hr_departments;
CREATE POLICY hr_departments_manage ON public.hr_departments
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_positions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_positions_read ON public.hr_positions;
CREATE POLICY hr_positions_read ON public.hr_positions
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_positions_manage ON public.hr_positions;
CREATE POLICY hr_positions_manage ON public.hr_positions
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

-- ── الصف الافتراضي لإعدادات HR ──────────────────────────────────────────────
-- بدون صف افتراضي تفشل شاشة الإعدادات على أول تشغيل. القيم محايدة وتُعدّل من الواجهة.

INSERT INTO public.hr_settings (id) VALUES (1)
ON CONFLICT (id) DO NOTHING;

COMMIT;
