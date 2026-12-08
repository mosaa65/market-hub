-- ============================================================================
-- 20261207000004_hr_attendance_leave.sql
-- نطاق: HR — المرحلة 3: الورديات، الحضور اليومي، الوقت الإضافي، العطلات
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق أعمال.
--
-- ملاحظات:
--   * `hr_attendance_days` صف واحد لكل (موظف، تاريخ) — قيد فريد يمنع التكرار
--     ويجعل الاستيراد idempotent (upsert).
--   * الدقائق أعداد صحيحة (minutes) لا أرقام عائمة.
--   * الوقت الإضافي مستند باعتماد؛ يُستهلك لاحقاً في محرك الرواتب (المرحلة 5).
--   * العطلات قد تكون على مستوى الشركة (branch_id IS NULL) أو لفرع بعينه.
-- ============================================================================

BEGIN;

-- ── تعدادات ────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_attendance_status') THEN
    CREATE TYPE public.hr_attendance_status AS ENUM (
      'PRESENT', 'ABSENT', 'LATE', 'HALF_DAY', 'LEAVE', 'HOLIDAY', 'REMOTE', 'REST_DAY'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_attendance_source') THEN
    CREATE TYPE public.hr_attendance_source AS ENUM ('MANUAL', 'IMPORT', 'DEVICE', 'SYSTEM');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_overtime_status') THEN
    CREATE TYPE public.hr_overtime_status AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED');
  END IF;
END $$;

-- ── قوالب الورديات ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_shift_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name_ar text NOT NULL,
    name_en text,
    start_time time NOT NULL,
    end_time time NOT NULL,
    break_minutes integer NOT NULL DEFAULT 0,
    grace_minutes integer NOT NULL DEFAULT 0,
    cross_midnight boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_shifts_name_not_blank CHECK (btrim(name_ar) <> ''),
    CONSTRAINT hr_shifts_break_check CHECK (break_minutes >= 0 AND break_minutes <= 720),
    CONSTRAINT hr_shifts_grace_check CHECK (grace_minutes >= 0 AND grace_minutes <= 240),
    CONSTRAINT hr_shifts_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_shifts_active_idx
  ON public.hr_shift_templates (is_active);

-- ── إسناد الجداول (موظف × نطاق تواريخ) ─────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_shift_assignments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    effective_from date NOT NULL,
    effective_to date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_shift_assignments_dates_ordered
      CHECK (effective_to IS NULL OR effective_to >= effective_from),
    CONSTRAINT hr_shift_assignments_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_shift_assignments_shift_fkey
      FOREIGN KEY (shift_id) REFERENCES public.hr_shift_templates(id) ON DELETE RESTRICT,
    CONSTRAINT hr_shift_assignments_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_shift_assignments_employee_idx
  ON public.hr_shift_assignments (employee_id, effective_from DESC);

-- ── العطلات ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_holidays (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    holiday_date date NOT NULL,
    name_ar text NOT NULL,
    name_en text,
    branch_id uuid,
    is_paid boolean NOT NULL DEFAULT true,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_holidays_name_not_blank CHECK (btrim(name_ar) <> ''),
    CONSTRAINT hr_holidays_branch_fkey
      FOREIGN KEY (branch_id) REFERENCES public.warehouses(id) ON DELETE CASCADE,
    CONSTRAINT hr_holidays_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

-- عطلة واحدة لكل (تاريخ، فرع) — NULL فرع يعني على مستوى الشركة.
CREATE UNIQUE INDEX IF NOT EXISTS hr_holidays_unique_idx
  ON public.hr_holidays (holiday_date, COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE INDEX IF NOT EXISTS hr_holidays_date_idx
  ON public.hr_holidays (holiday_date);

-- ── الحضور اليومي ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_attendance_days (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    work_date date NOT NULL,
    shift_id uuid,
    status public.hr_attendance_status NOT NULL DEFAULT 'PRESENT',
    source public.hr_attendance_source NOT NULL DEFAULT 'MANUAL',
    check_in time,
    check_out time,
    worked_minutes integer NOT NULL DEFAULT 0,
    late_minutes integer NOT NULL DEFAULT 0,
    early_minutes integer NOT NULL DEFAULT 0,
    overtime_minutes integer NOT NULL DEFAULT 0,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_attendance_minutes_check CHECK (
      worked_minutes >= 0 AND late_minutes >= 0 AND early_minutes >= 0 AND overtime_minutes >= 0
    ),
    CONSTRAINT hr_attendance_unique UNIQUE (employee_id, work_date),
    CONSTRAINT hr_attendance_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_attendance_shift_fkey
      FOREIGN KEY (shift_id) REFERENCES public.hr_shift_templates(id) ON DELETE SET NULL,
    CONSTRAINT hr_attendance_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_attendance_date_idx
  ON public.hr_attendance_days (work_date, employee_id);
CREATE INDEX IF NOT EXISTS hr_attendance_employee_date_idx
  ON public.hr_attendance_days (employee_id, work_date DESC);

-- ── الوقت الإضافي ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_overtime_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    work_date date NOT NULL,
    minutes integer NOT NULL,
    multiplier numeric(9,4) NOT NULL DEFAULT 1.5000,
    status public.hr_overtime_status NOT NULL DEFAULT 'DRAFT',
    reason text,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_overtime_minutes_check CHECK (minutes > 0 AND minutes <= 1440),
    CONSTRAINT hr_overtime_multiplier_check CHECK (multiplier >= 1 AND multiplier <= 5),
    CONSTRAINT hr_overtime_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_overtime_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_overtime_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_overtime_employee_idx
  ON public.hr_overtime_requests (employee_id, work_date DESC);
CREATE INDEX IF NOT EXISTS hr_overtime_status_idx
  ON public.hr_overtime_requests (status, work_date DESC);

-- ── Row Level Security ─────────────────────────────────────────────────────

ALTER TABLE public.hr_shift_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_shifts_read ON public.hr_shift_templates;
CREATE POLICY hr_shifts_read ON public.hr_shift_templates
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_shifts_manage ON public.hr_shift_templates;
CREATE POLICY hr_shifts_manage ON public.hr_shift_templates
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_shift_assignments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_shift_assignments_read ON public.hr_shift_assignments;
CREATE POLICY hr_shift_assignments_read ON public.hr_shift_assignments
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_shift_assignments_manage ON public.hr_shift_assignments;
CREATE POLICY hr_shift_assignments_manage ON public.hr_shift_assignments
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_holidays ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_holidays_read ON public.hr_holidays;
CREATE POLICY hr_holidays_read ON public.hr_holidays
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_holidays_manage ON public.hr_holidays;
CREATE POLICY hr_holidays_manage ON public.hr_holidays
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_attendance_days ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_attendance_read ON public.hr_attendance_days;
CREATE POLICY hr_attendance_read ON public.hr_attendance_days
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_attendance_manage ON public.hr_attendance_days;
CREATE POLICY hr_attendance_manage ON public.hr_attendance_days
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
    OR public.has_role(auth.uid(), 'warehouse'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
    OR public.has_role(auth.uid(), 'warehouse'::public.app_role)
  );

ALTER TABLE public.hr_overtime_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_overtime_read ON public.hr_overtime_requests;
CREATE POLICY hr_overtime_read ON public.hr_overtime_requests
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_overtime_manage ON public.hr_overtime_requests;
CREATE POLICY hr_overtime_manage ON public.hr_overtime_requests
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

-- ── بذور ورديات افتراضية ───────────────────────────────────────────────────
INSERT INTO public.hr_shift_templates (code, name_ar, name_en, start_time, end_time, break_minutes, grace_minutes)
VALUES
  ('MORNING', 'وردية صباحية', 'Morning shift', '08:00', '17:00', 60, 10),
  ('EVENING', 'وردية مسائية', 'Evening shift', '14:00', '22:00', 30, 10)
ON CONFLICT (code) DO NOTHING;

COMMIT;
