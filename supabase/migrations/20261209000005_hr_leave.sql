-- ============================================================================
-- 20261209000005_hr_leave.sql
-- نطاق: HR — المرحلة 4: أنواع الإجازات، الأرصدة، دفتر الحركات، الطلبات
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق أعمال.
--
-- قرار تصميمي مهم:
--   الرصيد **مشتق** لا مخزّن. المصدر الوحيد للحقيقة هو `hr_leave_ledger`:
--     الرصيد = entitled_days (من الأرصدة) + Σ(ledger.days)
--   * استحقاق شهري = صف ACCRUAL بمفتاح الفترة 'YYYY-MM' مع قيد فريد
--     (employee, type, year, period_key, entry_type) ⇒ تشغيل الاستحقاق مرتين
--     لا يُضاعف الرصيد (بوابة الخطة §15 المرحلة 4).
--   * اعتماد إجازة = صف USAGE سالب؛ إلغاؤها بعد الاعتماد = صف USAGE_REVERSAL
--     موجب. لا حذف ولا تعديل على الحركات.
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_leave_status') THEN
    CREATE TYPE public.hr_leave_status AS ENUM (
      'DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_leave_accrual_method') THEN
    CREATE TYPE public.hr_leave_accrual_method AS ENUM ('MONTHLY', 'ANNUAL', 'NONE');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_leave_ledger_entry') THEN
    CREATE TYPE public.hr_leave_ledger_entry AS ENUM (
      'ACCRUAL', 'USAGE', 'USAGE_REVERSAL', 'ADJUSTMENT', 'ENCASHMENT', 'OPENING'
    );
  END IF;
END $$;

-- ── أنواع الإجازات ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_leave_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name_ar text NOT NULL,
    name_en text,
    is_paid boolean NOT NULL DEFAULT true,
    accrual_method public.hr_leave_accrual_method NOT NULL DEFAULT 'ANNUAL',
    accrual_days numeric(6,2) NOT NULL DEFAULT 0,
    max_carry_forward numeric(6,2) NOT NULL DEFAULT 0,
    requires_attachment boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_leave_types_code_not_blank CHECK (btrim(code) <> ''),
    CONSTRAINT hr_leave_types_name_not_blank CHECK (btrim(name_ar) <> ''),
    CONSTRAINT hr_leave_types_accrual_check CHECK (accrual_days >= 0 AND accrual_days <= 366),
    CONSTRAINT hr_leave_types_carry_check CHECK (max_carry_forward >= 0 AND max_carry_forward <= 366),
    CONSTRAINT hr_leave_types_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_leave_types_active_idx
  ON public.hr_leave_types (is_active, sort_order);

-- ── أرصدة الإجازات (الاستحقاق السنوي المُدخل يدوياً + تعديلات) ─────────────

CREATE TABLE IF NOT EXISTS public.hr_leave_balances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    year integer NOT NULL,
    entitled_days numeric(6,2) NOT NULL DEFAULT 0,
    carried_forward numeric(6,2) NOT NULL DEFAULT 0,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_leave_balances_year_check CHECK (year BETWEEN 2000 AND 2100),
    CONSTRAINT hr_leave_balances_days_check
      CHECK (entitled_days >= 0 AND carried_forward >= 0),
    CONSTRAINT hr_leave_balances_unique UNIQUE (employee_id, leave_type_id, year),
    CONSTRAINT hr_leave_balances_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_leave_balances_type_fkey
      FOREIGN KEY (leave_type_id) REFERENCES public.hr_leave_types(id) ON DELETE RESTRICT,
    CONSTRAINT hr_leave_balances_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_leave_balances_employee_idx
  ON public.hr_leave_balances (employee_id, year);

-- ── دفتر حركات الإجازات (مصدر الحقيقة للرصيد) ─────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_leave_ledger (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    year integer NOT NULL,
    period_key text NOT NULL,
    entry_type public.hr_leave_ledger_entry NOT NULL,
    days numeric(8,2) NOT NULL,
    request_id uuid,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_leave_ledger_year_check CHECK (year BETWEEN 2000 AND 2100),
    CONSTRAINT hr_leave_ledger_days_not_zero CHECK (days <> 0),
    CONSTRAINT hr_leave_ledger_period_not_blank CHECK (btrim(period_key) <> ''),
    CONSTRAINT hr_leave_ledger_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_leave_ledger_type_fkey
      FOREIGN KEY (leave_type_id) REFERENCES public.hr_leave_types(id) ON DELETE RESTRICT,
    CONSTRAINT hr_leave_ledger_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

-- يمنع مضاعفة الاستحقاق لنفس الفترة (idempotent accrual run).
CREATE UNIQUE INDEX IF NOT EXISTS hr_leave_ledger_accrual_unique
  ON public.hr_leave_ledger (employee_id, leave_type_id, year, period_key)
  WHERE entry_type = 'ACCRUAL';

-- يمنع تسجيل استخدام مزدوج لنفس الطلب.
CREATE UNIQUE INDEX IF NOT EXISTS hr_leave_ledger_usage_unique
  ON public.hr_leave_ledger (request_id)
  WHERE entry_type = 'USAGE' AND request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS hr_leave_ledger_employee_idx
  ON public.hr_leave_ledger (employee_id, year, leave_type_id);

-- ── طلبات الإجازات ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_leave_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_number text UNIQUE,
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    days numeric(6,2) NOT NULL,
    status public.hr_leave_status NOT NULL DEFAULT 'DRAFT',
    reason text,
    rejection_reason text,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_leave_requests_dates_ordered CHECK (end_date >= start_date),
    CONSTRAINT hr_leave_requests_days_check CHECK (days > 0 AND days <= 366),
    CONSTRAINT hr_leave_requests_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_leave_requests_type_fkey
      FOREIGN KEY (leave_type_id) REFERENCES public.hr_leave_types(id) ON DELETE RESTRICT,
    CONSTRAINT hr_leave_requests_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_leave_requests_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_leave_requests_employee_idx
  ON public.hr_leave_requests (employee_id, start_date DESC);
CREATE INDEX IF NOT EXISTS hr_leave_requests_status_idx
  ON public.hr_leave_requests (status, start_date DESC);

-- ── Row Level Security ─────────────────────────────────────────────────────

ALTER TABLE public.hr_leave_types ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_leave_types_read ON public.hr_leave_types;
CREATE POLICY hr_leave_types_read ON public.hr_leave_types
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_leave_types_manage ON public.hr_leave_types;
CREATE POLICY hr_leave_types_manage ON public.hr_leave_types
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

ALTER TABLE public.hr_leave_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_leave_balances_read ON public.hr_leave_balances;
CREATE POLICY hr_leave_balances_read ON public.hr_leave_balances
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_leave_balances_manage ON public.hr_leave_balances;
CREATE POLICY hr_leave_balances_manage ON public.hr_leave_balances
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_leave_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_leave_ledger_read ON public.hr_leave_ledger;
CREATE POLICY hr_leave_ledger_read ON public.hr_leave_ledger
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_leave_ledger_manage ON public.hr_leave_ledger;
CREATE POLICY hr_leave_ledger_manage ON public.hr_leave_ledger
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_leave_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_leave_requests_read ON public.hr_leave_requests;
CREATE POLICY hr_leave_requests_read ON public.hr_leave_requests
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_leave_requests_manage ON public.hr_leave_requests;
CREATE POLICY hr_leave_requests_manage ON public.hr_leave_requests
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

-- ── بذور أنواع الإجازات ────────────────────────────────────────────────────
INSERT INTO public.hr_leave_types
  (code, name_ar, name_en, is_paid, accrual_method, accrual_days, max_carry_forward, sort_order)
VALUES
  ('ANNUAL',    'إجازة سنوية',    'Annual leave',    true,  'ANNUAL',  21, 10, 10),
  ('SICK',      'إجازة مرضية',    'Sick leave',      true,  'ANNUAL',  14, 0,  20),
  ('UNPAID',    'إجازة غير مدفوعة','Unpaid leave',   false, 'NONE',    0,  0,  30),
  ('MATERNITY', 'إجازة أمومة',    'Maternity leave', true,  'NONE',    60, 0,  40),
  ('EMERGENCY', 'إجازة طارئة',    'Emergency leave', true,  'NONE',    3,  0,  50)
ON CONFLICT (code) DO NOTHING;

COMMIT;
