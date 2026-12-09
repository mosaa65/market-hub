-- ============================================================================
-- 20261209000009_hr_phase7_loans_payments_terminations_documents_assets.sql
-- نطاق: HR — المرحلة 7: المدفوعات، القروض/السلف، الإنهاء، المستندات، العهد
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق أعمال — الخدمات في
-- backend/src/modules/hr/services/*.
--
-- مبادئ:
--   * المال numeric(18,2)؛ الكميات/الأيام numeric(6,2).
--   * كل مستند بحالة + أثر تدقيق (audit_logs) من الباك إند.
--   * القروض أصل مدين (1232) وليست مصروفاً.
--   * الدفعات تُنشئ قيد تسوية (P-02) لكل حزمة دفع؛ والترحيل المزدوج ممنوع
--     بفهرس فريد على (source_type, source_id) من المرحلة 6.
--   * RLS كشبكة أمان؛ الباك إند يخوّل صراحةً (ADR-005).
-- ============================================================================

BEGIN;

-- ── 1) تعدادات المرحلة 7 ───────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_loan_status') THEN
    CREATE TYPE public.hr_loan_status AS ENUM (
      'DRAFT', 'ACTIVE', 'SETTLED', 'WRITTEN_OFF', 'CANCELLED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_loan_kind') THEN
    CREATE TYPE public.hr_loan_kind AS ENUM ('LOAN', 'ADVANCE');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_payment_status') THEN
    CREATE TYPE public.hr_payment_status AS ENUM ('POSTED', 'REVERSED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_termination_type') THEN
    CREATE TYPE public.hr_termination_type AS ENUM (
      'RESIGNATION', 'DISMISSAL', 'CONTRACT_END', 'RETIREMENT', 'DEATH'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_termination_status') THEN
    CREATE TYPE public.hr_termination_status AS ENUM (
      'DRAFT', 'APPROVED', 'SETTLED', 'CANCELLED'
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'hr_asset_status') THEN
    CREATE TYPE public.hr_asset_status AS ENUM ('ASSIGNED', 'RETURNED', 'LOST', 'DAMAGED');
  END IF;
END $$;

-- ── 2) القروض والسلف ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_loans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    loan_number text UNIQUE,
    employee_id uuid NOT NULL,
    kind public.hr_loan_kind NOT NULL DEFAULT 'LOAN',
    principal numeric(18,2) NOT NULL,
    outstanding numeric(18,2) NOT NULL,
    installment_amount numeric(18,2) NOT NULL DEFAULT 0,
    installments_count integer NOT NULL DEFAULT 0,
    start_period_id uuid,
    status public.hr_loan_status NOT NULL DEFAULT 'DRAFT',
    disbursement_entry_id uuid,
    disbursed_at timestamp with time zone,
    reason text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_loans_amounts_check CHECK (
      principal > 0 AND outstanding >= 0 AND outstanding <= principal
      AND installment_amount >= 0 AND installments_count >= 0
    ),
    CONSTRAINT hr_loans_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE RESTRICT,
    CONSTRAINT hr_loans_period_fkey
      FOREIGN KEY (start_period_id) REFERENCES public.hr_payroll_periods(id) ON DELETE SET NULL,
    CONSTRAINT hr_loans_entry_fkey
      FOREIGN KEY (disbursement_entry_id) REFERENCES public.journal_entries(id) ON DELETE SET NULL,
    CONSTRAINT hr_loans_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_loans_employee_idx
  ON public.hr_loans (employee_id, status);
CREATE INDEX IF NOT EXISTS hr_loans_status_idx
  ON public.hr_loans (status, created_at DESC);

-- أقساط القرض: سطر لكل قسط مستحق، يُربط بسطر الرواتب عند الاسترداد.
CREATE TABLE IF NOT EXISTS public.hr_loan_installments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    loan_id uuid NOT NULL,
    installment_no integer NOT NULL,
    due_period_id uuid,
    amount numeric(18,2) NOT NULL,
    recovered_amount numeric(18,2) NOT NULL DEFAULT 0,
    payroll_line_id uuid,
    recovered_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_loan_installments_amount_check CHECK (amount > 0 AND recovered_amount >= 0),
    CONSTRAINT hr_loan_installments_unique UNIQUE (loan_id, installment_no),
    CONSTRAINT hr_loan_installments_loan_fkey
      FOREIGN KEY (loan_id) REFERENCES public.hr_loans(id) ON DELETE CASCADE,
    CONSTRAINT hr_loan_installments_period_fkey
      FOREIGN KEY (due_period_id) REFERENCES public.hr_payroll_periods(id) ON DELETE SET NULL,
    CONSTRAINT hr_loan_installments_line_fkey
      FOREIGN KEY (payroll_line_id) REFERENCES public.hr_payroll_lines(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_loan_installments_loan_idx
  ON public.hr_loan_installments (loan_id, installment_no);
CREATE INDEX IF NOT EXISTS hr_loan_installments_open_idx
  ON public.hr_loan_installments (loan_id)
  WHERE recovered_at IS NULL;

-- ── 3) دفعات الرواتب (P-02) ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_payroll_payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_number text UNIQUE,
    run_id uuid NOT NULL,
    employee_id uuid,
    amount numeric(18,2) NOT NULL,
    payment_method text NOT NULL DEFAULT 'cash',
    payment_date date NOT NULL DEFAULT CURRENT_DATE,
    cashbox_id uuid,
    bank_account_id uuid,
    payment_method_id text,
    reference text,
    journal_entry_id uuid,
    status public.hr_payment_status NOT NULL DEFAULT 'POSTED',
    idempotency_key text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_payroll_payments_amount_check CHECK (amount > 0),
    CONSTRAINT hr_payroll_payments_run_fkey
      FOREIGN KEY (run_id) REFERENCES public.hr_payroll_runs(id) ON DELETE RESTRICT,
    CONSTRAINT hr_payroll_payments_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_payments_cashbox_fkey
      FOREIGN KEY (cashbox_id) REFERENCES public.cashboxes(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_payments_bank_fkey
      FOREIGN KEY (bank_account_id) REFERENCES public.company_bank_accounts(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_payments_entry_fkey
      FOREIGN KEY (journal_entry_id) REFERENCES public.journal_entries(id) ON DELETE SET NULL,
    CONSTRAINT hr_payroll_payments_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_payroll_payments_run_idx
  ON public.hr_payroll_payments (run_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_payroll_payments_employee_idx
  ON public.hr_payroll_payments (employee_id);

-- منع الدفع المزدوج لنفس الحزمة عند إعادة المحاولة (idempotency).
CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_payments_idempotency_unique
  ON public.hr_payroll_payments (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- ── 4) إنهاء الخدمة ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_terminations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    termination_number text UNIQUE,
    employee_id uuid NOT NULL,
    termination_type public.hr_termination_type NOT NULL,
    last_working_day date NOT NULL,
    notice_days integer NOT NULL DEFAULT 0,
    reason text,
    -- مكوّنات التسوية النهائية (لقطة)
    unpaid_salary numeric(18,2) NOT NULL DEFAULT 0,
    leave_encashment numeric(18,2) NOT NULL DEFAULT 0,
    eos_benefit numeric(18,2) NOT NULL DEFAULT 0,
    loan_settlement numeric(18,2) NOT NULL DEFAULT 0,
    other_amount numeric(18,2) NOT NULL DEFAULT 0,
    total_settlement numeric(18,2) NOT NULL DEFAULT 0,
    final_run_id uuid,
    settlement_entry_id uuid,
    status public.hr_termination_status NOT NULL DEFAULT 'DRAFT',
    approved_by uuid,
    approved_at timestamp with time zone,
    settled_at timestamp with time zone,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_terminations_amounts_check CHECK (
      unpaid_salary >= 0 AND leave_encashment >= 0 AND eos_benefit >= 0
      AND loan_settlement >= 0 AND other_amount >= 0
    ),
    CONSTRAINT hr_terminations_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE RESTRICT,
    CONSTRAINT hr_terminations_run_fkey
      FOREIGN KEY (final_run_id) REFERENCES public.hr_payroll_runs(id) ON DELETE SET NULL,
    CONSTRAINT hr_terminations_entry_fkey
      FOREIGN KEY (settlement_entry_id) REFERENCES public.journal_entries(id) ON DELETE SET NULL,
    CONSTRAINT hr_terminations_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL,
    CONSTRAINT hr_terminations_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_terminations_employee_idx
  ON public.hr_terminations (employee_id, status);
CREATE INDEX IF NOT EXISTS hr_terminations_status_idx
  ON public.hr_terminations (status, created_at DESC);

-- إنهاء نشط واحد لكل موظف (غير ملغى).
CREATE UNIQUE INDEX IF NOT EXISTS hr_terminations_employee_active_unique
  ON public.hr_terminations (employee_id)
  WHERE status <> 'CANCELLED';

-- ── 5) أنواع المستندات ومستندات الموظفين ───────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_document_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name_ar text NOT NULL,
    name_en text,
    requires_expiry boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    sort_order integer NOT NULL DEFAULT 100,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_document_types_name_not_blank CHECK (btrim(name_ar) <> '')
);

CREATE TABLE IF NOT EXISTS public.hr_employee_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    document_type_id uuid NOT NULL,
    document_number text,
    issued_date date,
    expiry_date date,
    file_path text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_employee_documents_dates_check
      CHECK (expiry_date IS NULL OR issued_date IS NULL OR expiry_date >= issued_date),
    CONSTRAINT hr_employee_documents_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_employee_documents_type_fkey
      FOREIGN KEY (document_type_id) REFERENCES public.hr_document_types(id) ON DELETE RESTRICT,
    CONSTRAINT hr_employee_documents_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_employee_documents_employee_idx
  ON public.hr_employee_documents (employee_id);
CREATE INDEX IF NOT EXISTS hr_employee_documents_expiry_idx
  ON public.hr_employee_documents (expiry_date)
  WHERE expiry_date IS NOT NULL;

-- ── 6) عهد الأصول ──────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.hr_employee_assets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL,
    fixed_asset_id uuid,
    asset_name text NOT NULL,
    asset_code text,
    assigned_date date NOT NULL DEFAULT CURRENT_DATE,
    returned_date date,
    status public.hr_asset_status NOT NULL DEFAULT 'ASSIGNED',
    value numeric(18,2),
    notes text,
    created_by uuid,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_employee_assets_name_not_blank CHECK (btrim(asset_name) <> ''),
    CONSTRAINT hr_employee_assets_value_check CHECK (value IS NULL OR value >= 0),
    CONSTRAINT hr_employee_assets_employee_fkey
      FOREIGN KEY (employee_id) REFERENCES public.hr_employees(id) ON DELETE CASCADE,
    CONSTRAINT hr_employee_assets_fixed_fkey
      FOREIGN KEY (fixed_asset_id) REFERENCES public.fixed_assets(id) ON DELETE SET NULL,
    CONSTRAINT hr_employee_assets_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS hr_employee_assets_employee_idx
  ON public.hr_employee_assets (employee_id, status);
CREATE INDEX IF NOT EXISTS hr_employee_assets_assigned_idx
  ON public.hr_employee_assets (status)
  WHERE status = 'ASSIGNED';

-- ── 7) Row Level Security ──────────────────────────────────────────────────

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'hr_loans', 'hr_loan_installments', 'hr_payroll_payments',
    'hr_terminations', 'hr_document_types', 'hr_employee_documents',
    'hr_employee_assets'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_read', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_staff(auth.uid()))',
      t || '_read', t
    );
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_manage', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.has_role(auth.uid(), ''owner''::public.app_role) OR public.has_role(auth.uid(), ''accountant''::public.app_role)) WITH CHECK (public.has_role(auth.uid(), ''owner''::public.app_role) OR public.has_role(auth.uid(), ''accountant''::public.app_role))',
      t || '_manage', t
    );
  END LOOP;
END $$;

-- ── 8) بذور أنواع المستندات ────────────────────────────────────────────────

INSERT INTO public.hr_document_types (code, name_ar, name_en, requires_expiry, sort_order)
VALUES
  ('NATIONAL_ID', 'بطاقة الهوية',      'National ID',       true,  10),
  ('PASSPORT',    'جواز السفر',        'Passport',          true,  20),
  ('CONTRACT',    'عقد العمل',          'Employment contract', false, 30),
  ('CERTIFICATE', 'شهادة علمية',        'Certificate',       false, 40),
  ('MEDICAL',     'تقرير طبي',          'Medical report',    true,  50),
  ('OTHER',       'أخرى',               'Other',             false, 90)
ON CONFLICT (code) DO NOTHING;

COMMIT;
