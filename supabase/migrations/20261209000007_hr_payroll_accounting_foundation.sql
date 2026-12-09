-- ============================================================================
-- 20261209000007_hr_payroll_accounting_foundation.sql
-- نطاق: HR — المرحلة 6أ: حسابات الرواتب + بُعد مركز التكلفة + جدول الربط
-- ============================================================================
-- المخطط فقط (ADR-002/008). لا منطق ترحيل هنا — الترحيل في الباك إند.
--
-- مبادئ ملزمة:
--   * لا يُعاد تسمية أي كود قائم ولا يُغيَّر نوعه ولا يُعاد ربطه.
--     الإدراجات الجديدة فقط، وربط parent_id بالبحث عن الكود (نمط
--     03_chart_of_accounts.sql المتسامح ON CONFLICT).
--   * الأكواد أدناه **عقود** يستهلكها محرك الرواتب — لا تُغيَّر بعد الترحيل.
--   * journal_lines.cost_center_id قابل للـ NULL: كل الصفوف القائمة والمسارات
--     القائمة تتجاهله، فلا يتغير سلوك أي وحدة أخرى.
-- ============================================================================

BEGIN;

-- ── 1) مجلد الخصوم المستحقة: حسابات الرواتب ────────────────────────────────
-- الأب 2200 «الالتزامات المستحقة والقروض قصيرة الأجل» موجود في البذور.

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT v.code, v.name_ar, 'LIABILITY', p.id, true, true, false, v.notes
FROM (VALUES
  ('2222', 'رواتب مستحقة الدفع',            'صافي أجر الموظفين المستحق بعد الاستقطاعات. الطرف = الموظف.'),
  ('2223', 'تأمينات اجتماعية — حصة الموظف', 'الجزء المستقطع من أجر الموظف لصالح التأمينات، التزام حتى السداد.'),
  ('2224', 'تأمينات اجتماعية — حصة المنشأة', 'مساهمة المنشأة في التأمينات، التزام حتى السداد.'),
  ('2225', 'ضريبة كسب/دخل مستحقة',          'ضريبة الدخل المستقطعة من الأجر، التزام حتى السداد.'),
  ('2226', 'خصومات مستحقة لجهات أخرى',      'أوامر محكمة، رسوم نقابة، أقساط تأمين، وغيرها.'),
  ('2227', 'مخصص مكافأة نهاية الخدمة',      'مخصص شهري اختياري لمكافأة نهاية الخدمة.'),
  ('2229', 'مستحقات نهاية الخدمة',          'المبلغ المستحق للموظف عند إنهاء الخدمة قبل السداد.')
) AS v(code, name_ar, notes)
JOIN public.accounts p ON p.code = '2200'
ON CONFLICT (code) DO NOTHING;

-- ── 2) أصل مدين: سلف وقروض الموظفين ────────────────────────────────────────
-- 1132 صراحةً لسلف الموردين — لا يُعاد استخدامه.

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '1232', 'سلف وقروض الموظفين', 'ASSET', p.id, true, true, true,
       'ما يسترده الموظف مستقبلاً من سلف وقروض. يُطابَق لكل موظف عبر الطرف.'
FROM public.accounts p
WHERE p.code = '1200'
ON CONFLICT (code) DO NOTHING;

-- ── 3) مصروف مكافأة نهاية الخدمة ───────────────────────────────────────────

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '5241', 'مكافأة نهاية الخدمة', 'EXPENSE', p.id, true, true, false,
       'مصروف مخصص أو تسوية مكافأة نهاية الخدمة.'
FROM public.accounts p
WHERE p.code = '5200'
ON CONFLICT (code) DO NOTHING;

-- ── 4) إيراد الجزاءات (اختياري، خلف مفتاح إعدادات) ─────────────────────────

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '4912', 'إيرادات جزاءات وخصومات', 'REVENUE', p.id, false, true, false,
       'الجزاءات التأديبية إن اعتمدت المنشأة سياسة اعتبارها إيراداً.'
FROM public.accounts p
WHERE p.code = '4900'
ON CONFLICT (code) DO NOTHING;

-- ── 5) بُعد مركز التكلفة والمشروع على سطور اليومية ────────────────────────
-- إضافة غير هدّامة: كل ما هو قائم يبقى NULL ويتجاهله مسارات الترحيل القائمة.

ALTER TABLE public.journal_lines
  ADD COLUMN IF NOT EXISTS cost_center_id uuid,
  ADD COLUMN IF NOT EXISTS project_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'journal_lines_cost_center_fkey'
  ) THEN
    ALTER TABLE public.journal_lines
      ADD CONSTRAINT journal_lines_cost_center_fkey
      FOREIGN KEY (cost_center_id) REFERENCES public.expense_cost_centers(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'journal_lines_project_fkey'
  ) THEN
    ALTER TABLE public.journal_lines
      ADD CONSTRAINT journal_lines_project_fkey
      FOREIGN KEY (project_id) REFERENCES public.expense_projects(id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS journal_lines_cost_center_idx
  ON public.journal_lines (cost_center_id, account_id);

-- ── 6) منع ترحيل مزدوج لنفس مستند HR ─────────────────────────────────────
-- يغطي استحقاق الرواتب P-01 وعكسه: قيد واحد لكل (source_type, source_id)
-- باستثناء قيد العكس الذي يحمل معرّفاً مختلفاً للمصدر.

CREATE UNIQUE INDEX IF NOT EXISTS journal_entries_hr_source_unique
  ON public.journal_entries (source_type, source_id)
  WHERE source_id IS NOT NULL AND source_type LIKE 'hr_%';

-- ── 7) جدول ربط حسابات الرواتب (بدل ترميزها في الكود) ─────────────────────

CREATE TABLE IF NOT EXISTS public.hr_ledger_account_mappings (
    role text PRIMARY KEY,
    account_code text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT hr_ledger_account_mappings_role_check CHECK (role IN (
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
      'FINES_INCOME'
    )),
    CONSTRAINT hr_ledger_account_mappings_updated_by_fkey
      FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL
);

ALTER TABLE public.hr_ledger_account_mappings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hr_ledger_mappings_read ON public.hr_ledger_account_mappings;
CREATE POLICY hr_ledger_mappings_read ON public.hr_ledger_account_mappings
  FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
DROP POLICY IF EXISTS hr_ledger_mappings_manage ON public.hr_ledger_account_mappings;
CREATE POLICY hr_ledger_mappings_manage ON public.hr_ledger_account_mappings
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

-- ── 8) البذور: الربط الافتراضي ────────────────────────────────────────────
-- كل صف يُدرج فقط إذا كان الحساب موجوداً وقابلاً للترحيل — فلا ينكسر النشر
-- على قاعدة قديمة لم تُشغّل الحسابات الجديدة.

INSERT INTO public.hr_ledger_account_mappings (role, account_code)
SELECT v.role, v.code
FROM (VALUES
  ('SALARY_EXPENSE',                '5221'),
  ('EMPLOYER_CONTRIBUTION_EXPENSE', '5231'),
  ('NET_PAY',                       '2222'),
  ('SI_EMPLOYEE',                   '2223'),
  ('SI_EMPLOYER',                   '2224'),
  ('INCOME_TAX',                    '2225'),
  ('OTHER_DEDUCTION',               '2226'),
  ('EMPLOYEE_LOAN',                 '1232'),
  ('EOS_PROVISION',                 '2227'),
  ('EOS_PAYABLE',                   '2229'),
  ('FINES_INCOME',                  '4912')
) AS v(role, code)
JOIN public.accounts a
  ON a.code = v.code AND a.is_active AND a.is_postable
ON CONFLICT (role) DO NOTHING;

COMMIT;
