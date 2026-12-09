-- ============================================================================
-- 20261209000006_hr_payroll.sql
-- نطاق: HR — المرحلة 5: فترات الرواتب، التشغيلات، السطور، تفصيل المكوّنات
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق أعمال — محرك الحساب في
-- backend/src/modules/hr/domain/payroll.rules.ts.
--
-- ملاحظات:
--   * لا توجد قيود يومية هنا. الترحيل المحاسبي هو المرحلة 6، ويمنعه
--     `journal_entry_id IS NULL` + حالة POSTED التي لا تُبلَغ في هذه المرحلة.
--   * السطور تحمل **لقطة** للإدارة/الفرع/مركز التكلفة، فلا يتغير تقرير
--     تاريخي عند نقل موظف بين إدارات.
--   * تفصيل المكوّنات يحمل لقطة code/type، فلا تتأثر السطور التاريخية
--     بتعديل الدليل لاحقاً.
--   * المال numeric(18,2) دائماً؛ الكميات والنسب numeric(12,4)/(18,4).
-- ============================================================================

BEGIN;

-- ── فترات الرواتب ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_periods (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    year integer NOT NULL,
    month integer NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    pay_date date,
    status public.hr_payroll_period_status NOT NULL DEFAULT 'OPEN',
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_periods_year_check CHECK (year BETWEEN 2000 AND 2100),
    CONSTRAINT hr_payroll_periods_month_check CHECK (month BETWEEN 1 AND 12),
    CONSTRAINT hr_payroll_periods_dates_ordered CHECK (end_date >= start_date),
    CONSTRAINT hr_payroll_periods_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_periods_unique
  ON public.hr_payroll_periods (year, month);

-- ── تشغيلات الرواتب ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_number text UNIQUE,
    period_id uuid NOT NULL,
    status public.hr_payroll_run_status NOT NULL DEFAULT 'DRAFT',
    currency text NOT NULL DEFAULT 'YER',
    currency_symbol text NOT NULL DEFAULT '﷼',
    employee_count integer NOT NULL DEFAULT 0,
    total_earnings numeric(18,2) NOT NULL DEFAULT 0,
    total_deductions numeric(18,2) NOT NULL DEFAULT 0,
    total_employer_contributions numeric(18,2) NOT NULL DEFAULT 0,
    total_net numeric(18,2) NOT NULL DEFAULT 0,
    proration_basis text NOT NULL DEFAULT 'WORKING_DAYS',
    working_days numeric(6,2) NOT NULL DEFAULT 0,
    journal_entry_id uuid,
    reverses_run_id uuid,
    reversed_by_entry_id uuid,
    calculated_at timestamp with time zone,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    posted_by uuid,
    posted_at timestamp with time zone,
    paid_at timestamp with time zone,
    closed_at timestamp with time zone,
    notes text,
    version integer NOT NULL DEFAULT 1,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_runs_totals_check CHECK (
      total_earnings >= 0 AND total_deductions >= 0
      AND total_employer_contributions >= 0 AND total_net >= 0
    ),
    CONSTRAINT hr_payroll_runs_proration_check
      CHECK (proration_basis IN ('CALENDAR_DAYS', 'WORKING_DAYS')),
    CONSTRAINT hr_payroll_runs_period_fkey
      FOREIGN KEY (period_id) REFERENCES public.hr_payroll_periods(id) ON DELETE RESTRICT,
    CONSTRAINT hr_payroll_runs_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_runs_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_runs_posted_by_fkey
      FOREIGN KEY (posted_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_payroll_runs_period_idx
  ON public.hr_payroll_runs (period_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_payroll_runs_status_idx
  ON public.hr_payroll_runs (status, created_at DESC);

-- تشغيل واحد غير ملغى لكل فترة.
CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_runs_period_unique
  ON public.hr_payroll_runs (period_id)
  WHERE status NOT IN ('CANCELLED', 'REVERSED');

-- ── سطور الموظفين ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_lines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    contract_id uuid,
    employee_code text,
    employee_name text NOT NULL,
    department_id uuid,
    department_name text,
    branch_id uuid,
    cost_center_id uuid,
    basic_salary numeric(18,2) NOT NULL DEFAULT 0,
    payable_days numeric(6,2) NOT NULL DEFAULT 0,
    absent_days numeric(6,2) NOT NULL DEFAULT 0,
    unpaid_leave_days numeric(6,2) NOT NULL DEFAULT 0,
    overtime_minutes integer NOT NULL DEFAULT 0,
    earnings numeric(18,2) NOT NULL DEFAULT 0,
    deductions numeric(18,2) NOT NULL DEFAULT 0,
    employer_contributions numeric(18,2) NOT NULL DEFAULT 0,
    net_pay numeric(18,2) NOT NULL DEFAULT 0,
    loans_recovered numeric(18,2) NOT NULL DEFAULT 0,
    tax_amount numeric(18,2) NOT NULL DEFAULT 0,
    social_employee numeric(18,2) NOT NULL DEFAULT 0,
    social_employer numeric(18,2) NOT NULL DEFAULT 0,
    notes text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_lines_days_check CHECK (
      payable_days >= 0 AND absent_days >= 0 AND unpaid_leave_days >= 0
    ),
    CONSTRAINT hr_payroll_lines_amounts_check CHECK (
      basic_salary >= 0 AND earnings >= 0 AND deductions >= 0
      AND employer_contributions >= 0 AND net_pay >= 0
      AND loans_recovered >= 0 AND tax_amount >= 0
      AND social_employee >= 0 AND social_employer >= 0
    ),
    CONSTRAINT hr_payroll_lines_unique UNIQUE (run_id, employee_id),
    CONSTRAINT hr_payroll_lines_run_fkey
      FOREIGN KEY (run_id) REFERENCES public.hr_payroll_runs(id) ON DELETE CASCADE,
    CONSTRAINT hr_payroll_lines_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE RESTRICT,
    CONSTRAINT hr_payroll_lines_contract_fkey
      FOREIGN KEY (contract_id) REFERENCES public.hr_employee_contracts(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_lines_cost_center_fkey
      FOREIGN KEY (cost_center_id) REFERENCES public.expense_cost_centers(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_payroll_lines_run_idx
  ON public.hr_payroll_lines (run_id);
CREATE INDEX IF NOT EXISTS hr_payroll_lines_employee_idx
  ON public.hr_payroll_lines (employee_id);

-- ── تفصيل المكوّنات لكل سطر ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_line_components (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    line_id uuid NOT NULL,
    component_id uuid,
    component_code text NOT NULL,
    component_name text NOT NULL,
    component_type public.hr_component_type NOT NULL,
    calc public.hr_component_calc,
    quantity numeric(12,4),
    rate numeric(18,4),
    amount numeric(18,2) NOT NULL DEFAULT 0,
    source text NOT NULL DEFAULT 'CONTRACT',
    source_ref uuid,
    account_code text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_line_components_source_check CHECK (
      source IN ('CONTRACT','ATTENDANCE','OVERTIME','LEAVE','ADJUSTMENT','LOAN','STATUTORY','ARREARS','TERMINATION')
    ),
    CONSTRAINT hr_payroll_line_components_line_fkey
      FOREIGN KEY (line_id) REFERENCES public.hr_payroll_lines(id) ON DELETE CASCADE,
    CONSTRAINT hr_payroll_line_components_component_fkey
      FOREIGN KEY (component_id) REFERENCES public.hr_salary_components(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_payroll_line_components_line_idx
  ON public.hr_payroll_line_components (line_id);

-- ── التعديلات اليدوية (مكافأة/جزاء/تصحيح) ──────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_adjustments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid,
    employee_id uuid NOT NULL,
    component_id uuid NOT NULL,
    amount numeric(18,2) NOT NULL,
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'PENDING',
    applied_line_id uuid,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_adjustments_amount_check CHECK (amount <> 0),
    CONSTRAINT hr_payroll_adjustments_reason_not_blank CHECK (btrim(reason) <> ''),
    CONSTRAINT hr_payroll_adjustments_status_check
      CHECK (status IN ('PENDING', 'APPLIED', 'CANCELLED')),
    CONSTRAINT hr_payroll_adjustments_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_payroll_adjustments_component_fkey
      FOREIGN KEY (component_id) REFERENCES public.hr_salary_components(id) ON DELETE RESTRICT,
    CONSTRAINT hr_payroll_adjustments_run_fkey
      FOREIGN KEY (run_id) REFERENCES public.hr_payroll_runs(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_adjustments_line_fkey
      FOREIGN KEY (applied_line_id) REFERENCES public.hr_payroll_lines(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_adjustments_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_payroll_adjustments_employee_idx
  ON public.hr_payroll_adjustments (employee_id, status);

-- ── Row Level Security ─────────────────────────────────────────────────────
-- ملاحظة: RLS هنا شبكة أمان فقط؛ الباك إند يخوّل صراحةً قبل أي قراءة/كتابة
-- (ADR-005)، ويحجب حقول الرواتب لمن لا يملك hr.salary.view.

ALTER TABLE public.hr_payroll_periods ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_payroll_periods_read ON public.hr_payroll_periods;
CREATE POLICY hr_payroll_periods_read ON public.hr_payroll_periods
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_payroll_periods_manage ON public.hr_payroll_periods;
CREATE POLICY hr_payroll_periods_manage ON public.hr_payroll_periods
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

ALTER TABLE public.hr_payroll_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_payroll_runs_read ON public.hr_payroll_runs;
CREATE POLICY hr_payroll_runs_read ON public.hr_payroll_runs
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_payroll_runs_manage ON public.hr_payroll_runs;
CREATE POLICY hr_payroll_runs_manage ON public.hr_payroll_runs
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

ALTER TABLE public.hr_payroll_lines ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_payroll_lines_read ON public.hr_payroll_lines;
CREATE POLICY hr_payroll_lines_read ON public.hr_payroll_lines
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_payroll_lines_manage ON public.hr_payroll_lines;
CREATE POLICY hr_payroll_lines_manage ON public.hr_payroll_lines
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

ALTER TABLE public.hr_payroll_line_components ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_payroll_line_components_read ON public.hr_payroll_line_components;
CREATE POLICY hr_payroll_line_components_read ON public.hr_payroll_line_components
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_payroll_line_components_manage ON public.hr_payroll_line_components;
CREATE POLICY hr_payroll_line_components_manage ON public.hr_payroll_line_components
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

ALTER TABLE public.hr_payroll_adjustments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_payroll_adjustments_read ON public.hr_payroll_adjustments;
CREATE POLICY hr_payroll_adjustments_read ON public.hr_payroll_adjustments
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_payroll_adjustments_manage ON public.hr_payroll_adjustments;
CREATE POLICY hr_payroll_adjustments_manage ON public.hr_payroll_adjustments
  FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role)
    OR public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

COMMIT;
