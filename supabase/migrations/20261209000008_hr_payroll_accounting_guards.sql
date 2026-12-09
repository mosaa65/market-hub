-- ============================================================================
-- 20261209000008_hr_payroll_accounting_guards.sql
-- نطاق: HR — المرحلة 6: ضوابط سلامة مكمّلة لـ 20261209000007_hr_payroll_accounting_foundation
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق ترحيل هنا — الترحيل في الباك إند
-- (backend/src/modules/hr/services/payroll-posting.service.ts).
--
-- ملاحظات:
--   * قيد الطرف على سطور اليومية: في مخطط المشروع `journal_lines` لا يملك
--     أي CHECK على partner_type (عمود نصي حر)؛ وبعض النشرات القديمة تحمل
--     قيداً ضيّقاً يمنع 'EMPLOYEE'. هذا الترحيل يضمن قبول EMPLOYEE مع
--     إبقاء الأنواع القائمة — فلا يفشل ترحيل الرواتب P-01 على أي نشر.
--   * قيد المصدر hr_payroll_run: قيد استحقاق واحد لكل تشغيلة مهما تكرّرت
--     المحاولة (idempotency على مستوى قاعدة البيانات). العكس يُنشأ عبر
--     AccountingService.reverseJournalEntryInner ويحمل source_type='journal_entry'
--     فلم يتعارض مع هذا الفهرس.
--   * إن لم يوجد أي CHECK على partner_type (وهو الحال في هذا المشروع) لا
--     نضيف واحداً — التطبيق يفرض القيم، والمخطط يبقى حراً.
--   * كل الصفوف القائمة تبقى كما هي؛ لا نُعاد كتابة أي بيانات.
-- ============================================================================

BEGIN;

-- ── 1) قيد طرف سطور اليومية ─────────────────────────────────────────────────
-- مخطط الأساس `journal_lines.partner_type` عمود نصي حر بلا CHECK، ووحدات
-- الخزينة والمبيعات تكتب "customer"/"supplier" بحروف صغيرة. لذلك:
--   * إن لم يوجد أي CHECK ⇒ لا نضيف واحداً (نُبقي الحرية كما هي، والتطبيق
--     هو من يفرض القيم — فلا نكسر أي نوع قائم أو مستقبلي).
--   * إن وُجد CHECK ضيّق يمنع EMPLOYEE ⇒ نستبدله بقيد شامل يقبل كل القيم
--     المستخدمة فعلياً في الكود (بحالتي الأحرف) مع EMPLOYEE.

DO $$
DECLARE
  v_has_partner_check boolean;
  v_has_employee boolean;
  v_constraint text;
BEGIN
  SELECT bool_or(pg_get_constraintdef(oid) ILIKE '%partner_type%')
    INTO v_has_partner_check
    FROM pg_constraint
   WHERE conrelid = 'public.journal_lines'::regclass
     AND contype = 'c';

  IF NOT COALESCE(v_has_partner_check, false) THEN
    RETURN; -- لا قيد أصلاً — لا نضيف واحداً.
  END IF;

  SELECT bool_or(pg_get_constraintdef(oid) ILIKE '%EMPLOYEE%')
    INTO v_has_employee
    FROM pg_constraint
   WHERE conrelid = 'public.journal_lines'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) ILIKE '%partner_type%';

  IF COALESCE(v_has_employee, false) THEN
    RETURN; -- 'EMPLOYEE' مقبول بالفعل.
  END IF;

  FOR v_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.journal_lines'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%partner_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.journal_lines DROP CONSTRAINT %I', v_constraint);
  END LOOP;

  ALTER TABLE public.journal_lines
    ADD CONSTRAINT journal_lines_partner_type_check
    CHECK (
      partner_type IS NULL
      OR partner_type IN (
        -- القيم التي يكتبها الكود فعلياً (حروف صغيرة) + قيم علوية
        'customer', 'supplier', 'cash_supplier', 'employee', 'other',
        'CUSTOMER', 'SUPPLIER', 'CASH_SUPPLIER', 'EMPLOYEE', 'OTHER'
      )
    );
END $$;

-- ── 2) فرادة استحقاق التشغيلة ───────────────────────────────────────────────
-- فهرس 6أ العام (source_type, source_id) يبقى كما هو ويغطي بقية مستندات HR.

CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_payroll_run_unique
  ON public.journal_entries (source_id)
  WHERE source_type = 'hr_payroll_run' AND source_id IS NOT NULL;

-- ── 3) دور مصروف مكافأة نهاية الخدمة ──────────────────────────────────
-- يسمح بفصل 5241 عن 5221 في ربط الحسابات، وبقية الأدوار تبقى كما هي.

DO $$
DECLARE
  v_constraint text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.hr_ledger_account_mappings'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%EOS_EXPENSE%'
  ) THEN
    RETURN;
  END IF;

  SELECT conname INTO v_constraint
    FROM pg_constraint
   WHERE conrelid = 'public.hr_ledger_account_mappings'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) ILIKE '%role%'
   LIMIT 1;

  IF v_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.hr_ledger_account_mappings DROP CONSTRAINT %I', v_constraint);
  END IF;

  ALTER TABLE public.hr_ledger_account_mappings
    ADD CONSTRAINT hr_ledger_account_mappings_role_check CHECK (role IN (
      'SALARY_EXPENSE',
      'EMPLOYER_CONTRIBUTION_EXPENSE',
      'NET_PAY',
      'SI_EMPLOYEE',
      'SI_EMPLOYER',
      'INCOME_TAX',
      'OTHER_DEDUCTION',
      'EMPLOYEE_LOAN',
      'EOS_PROVISION',
      'EOS_PAYABLE',
      'EOS_EXPENSE',
      'FINES_INCOME'
    ));
END $$;

INSERT INTO public.hr_ledger_account_mappings (role, account_code)
SELECT 'EOS_EXPENSE', '5241'
WHERE EXISTS (
  SELECT 1 FROM public.accounts WHERE code = '5241' AND is_active AND is_postable
)
ON CONFLICT (role) DO NOTHING;

COMMIT;
