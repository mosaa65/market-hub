-- ============================================================================
-- 20261207000003_hr_employees_contracts.sql
-- نطاق: HR — المرحلة 2: الموظفون، العقود، مكوّنات الراتب
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق أعمال.
--
-- ملاحظات:
--   * employee_code يُولّده الباك إند (EMP-0001) — لا تسلسل في القاعدة.
--   * الراتب الأساسي يعيش على العقد (بسريان زمني)، لا على الموظف.
--   * مكوّنات الراتب قابلة للربط بحساب محاسبي (account_code) ويُتحقق منه وقت
--     الترحيل في الباك إند — لا قيد FK هنا لأن الأكواد عقود نصية في accounts.
--   * expense_entries.employee_id: يُضاف FK بـ NOT VALID حتى لا تُكسر الصفوف
--     التاريخية التي تحمل معرّفات حرة (موثّق في الخطة §16.3)، مع فرضه على
--     كل كتابة جديدة.
-- ============================================================================

BEGIN;

-- ── تعدادات إضافية ─────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_contract_status') THEN
    CREATE TYPE public.hr_contract_status AS ENUM ('DRAFT', 'ACTIVE', 'ENDED', 'CANCELLED');
  END IF;
END $$;

-- ── الموظفون ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_employees (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_code varchar(20) UNIQUE,
    full_name_ar text NOT NULL,
    full_name_en text,
    national_id varchar(40) UNIQUE,
    birth_date date,
    gender text,
    marital_status text,
    phone text,
    email text,
    address text,
    emergency_contact text,
    branch_id uuid,
    department_id uuid,
    position_id uuid,
    user_id uuid UNIQUE,
    hire_date date NOT NULL DEFAULT CURRENT_DATE,
    termination_date date,
    status public.hr_employment_status NOT NULL DEFAULT 'DRAFT',
    bank_name text,
    bank_account text,
    iban text,
    salary_secret boolean NOT NULL DEFAULT false,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_employees_name_not_blank CHECK (btrim(full_name_ar) <> ''),
    CONSTRAINT hr_employees_termination_after_hire
      CHECK (termination_date IS NULL OR termination_date >= hire_date),
    CONSTRAINT hr_employees_branch_fkey
      FOREIGN KEY (branch_id) REFERENCES public.warehouses(id) ON DELETE SET NULL,
    CONSTRAINT hr_employees_department_fkey
      FOREIGN KEY (department_id) REFERENCES public.hr_departments(id) ON DELETE SET NULL,
    CONSTRAINT hr_employees_position_fkey
      FOREIGN KEY (position_id) REFERENCES public.hr_positions(id) ON DELETE SET NULL,
    CONSTRAINT hr_employees_user_fkey
      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_employees_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_employees_status_idx
  ON public.hr_employees (status, department_id);
CREATE INDEX IF NOT EXISTS hr_employees_branch_idx
  ON public.hr_employees (branch_id);
CREATE INDEX IF NOT EXISTS hr_employees_name_idx
  ON public.hr_employees (full_name_ar);

-- ── العقود (بسريان زمني) ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_employee_contracts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    contract_number text UNIQUE,
    contract_type public.hr_contract_type NOT NULL DEFAULT 'PERMANENT',
    status public.hr_contract_status NOT NULL DEFAULT 'DRAFT',
    start_date date NOT NULL,
    end_date date,
    probation_end_date date,
    notice_days integer,
    pay_frequency text NOT NULL DEFAULT 'MONTHLY',
    basic_salary numeric(18,2) NOT NULL DEFAULT 0,
    currency text NOT NULL DEFAULT 'YER',
    weekly_hours numeric(6,2),
    signed_date date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_contracts_dates_ordered CHECK (end_date IS NULL OR end_date >= start_date),
    CONSTRAINT hr_contracts_basic_salary_check CHECK (basic_salary >= 0),
    CONSTRAINT hr_contracts_notice_days_check CHECK (notice_days IS NULL OR notice_days >= 0),
    CONSTRAINT hr_contracts_weekly_hours_check
      CHECK (weekly_hours IS NULL OR (weekly_hours > 0 AND weekly_hours <= 168)),
    CONSTRAINT hr_contracts_pay_frequency_check
      CHECK (pay_frequency IN ('MONTHLY', 'BIWEEKLY', 'WEEKLY', 'DAILY', 'HOURLY')),
    CONSTRAINT hr_contracts_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_contracts_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_contracts_employee_idx
  ON public.hr_employee_contracts (employee_id, start_date DESC);

-- عقد نشط واحد لكل موظف — القاعدة البنيوية الوحيدة المسموح بها هنا.
CREATE UNIQUE INDEX IF NOT EXISTS hr_contracts_one_active_idx
  ON public.hr_employee_contracts (employee_id)
  WHERE status = 'ACTIVE';

-- ── دليل مكوّنات الراتب ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_salary_components (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name_ar text NOT NULL,
    name_en text,
    type public.hr_component_type NOT NULL,
    calc public.hr_component_calc NOT NULL DEFAULT 'FIXED',
    rate numeric(9,4) NOT NULL DEFAULT 0,
    amount numeric(18,2) NOT NULL DEFAULT 0,
    account_code text,
    is_taxable boolean NOT NULL DEFAULT true,
    is_statutory boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_components_code_not_blank CHECK (btrim(code) <> ''),
    CONSTRAINT hr_components_name_not_blank CHECK (btrim(name_ar) <> ''),
    CONSTRAINT hr_components_rate_check CHECK (rate >= 0 AND rate <= 100),
    CONSTRAINT hr_components_amount_check CHECK (amount >= 0),
    CONSTRAINT hr_components_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_components_active_idx
  ON public.hr_salary_components (is_active, type, sort_order);

-- ── إسناد المكوّنات للموظف (بسريان زمني) ───────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_employee_components (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    component_id uuid NOT NULL,
    amount numeric(18,2),
    rate numeric(9,4),
    effective_from date NOT NULL DEFAULT CURRENT_DATE,
    effective_to date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_employee_components_amount_check
      CHECK (amount IS NULL OR amount >= 0),
    CONSTRAINT hr_employee_components_rate_check
      CHECK (rate IS NULL OR (rate >= 0 AND rate <= 100)),
    CONSTRAINT hr_employee_components_dates_ordered
      CHECK (effective_to IS NULL OR effective_to >= effective_from),
    CONSTRAINT hr_employee_components_unique
      UNIQUE (employee_id, component_id, effective_from),
    CONSTRAINT hr_employee_components_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_employee_components_component_fkey
      FOREIGN KEY (component_id) REFERENCES public.hr_salary_components(id) ON DELETE RESTRICT,
    CONSTRAINT hr_employee_components_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_employee_components_employee_idx
  ON public.hr_employee_components (employee_id, effective_from DESC);

-- ── ربط المصروفات بالموظفين (غير هدّام) ────────────────────────────────────
-- NOT VALID: لا يُعاد فحص الصفوف التاريخية، لكنه يُفرض على كل كتابة جديدة.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'expense_entries_employee_hr_fkey'
  ) THEN
    ALTER TABLE public.expense_entries
      ADD CONSTRAINT expense_entries_employee_hr_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id)
      ON DELETE SET NULL
      NOT VALID;
  END IF;
END $$;

-- ── Row Level Security ─────────────────────────────────────────────────────

ALTER TABLE public.hr_employees ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_employees_read ON public.hr_employees;
CREATE POLICY hr_employees_read ON public.hr_employees
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_employees_manage ON public.hr_employees;
CREATE POLICY hr_employees_manage ON public.hr_employees
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_employee_contracts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_contracts_read ON public.hr_employee_contracts;
CREATE POLICY hr_contracts_read ON public.hr_employee_contracts
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_contracts_manage ON public.hr_employee_contracts;
CREATE POLICY hr_contracts_manage ON public.hr_employee_contracts
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

ALTER TABLE public.hr_salary_components ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_components_read ON public.hr_salary_components;
CREATE POLICY hr_components_read ON public.hr_salary_components
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_components_manage ON public.hr_salary_components;
CREATE POLICY hr_components_manage ON public.hr_salary_components
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

ALTER TABLE public.hr_employee_components ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_employee_components_read ON public.hr_employee_components;
CREATE POLICY hr_employee_components_read ON public.hr_employee_components
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_employee_components_manage ON public.hr_employee_components;
CREATE POLICY hr_employee_components_manage ON public.hr_employee_components
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'manager'::public.app_role)
  );

-- ── بذور مكوّنات الراتب الأساسية ───────────────────────────────────────────
-- الحسابات: 5221 رواتب، 5231 مكافآت وتأمينات، 2222/2223/2225 التزامات.
-- لا تُنشأ بنود مالية إلزامية الآن؛ هذه قائمة بداية يمكن للمالك تعديلها.

INSERT INTO public.hr_salary_components
  (code, name_ar, name_en, type, calc, rate, amount, account_code, is_taxable, is_statutory, sort_order)
VALUES
  ('BASIC',    'الراتب الأساسي',        'Basic salary',        'EARNING',                'FIXED', 0, 0, '5221', true,  false, 10),
  ('HOUSING',  'بدل سكن',               'Housing allowance',   'EARNING',                'FIXED', 0, 0, '5221', true,  false, 20),
  ('TRANSPORT','بدل مواصلات',           'Transport allowance', 'EARNING',                'FIXED', 0, 0, '5221', true,  false, 30),
  ('OT',       'الوقت الإضافي',         'Overtime',            'EARNING',                'PER_HOUR', 0, 0, '5221', true, false, 40),
  ('BONUS',    'مكافأة',                'Bonus',               'EARNING',                'FIXED', 0, 0, '5231', true,  false, 50),
  ('SI_EMP',   'تأمينات — حصة الموظف',  'Social insurance — employee', 'DEDUCTION',     'PERCENT_OF_BASIC', 0, 0, NULL, false, true, 60),
  ('SI_ER',    'تأمينات — حصة المنشأة', 'Social insurance — employer', 'EMPLOYER_CONTRIBUTION', 'PERCENT_OF_BASIC', 0, 0, '5231', false, true, 70),
  ('TAX',      'ضريبة كسب/دخل',         'Payroll income tax',  'DEDUCTION',              'FORMULA_REF', 0, 0, NULL, false, true, 80)
ON CONFLICT (code) DO NOTHING;

COMMIT;
