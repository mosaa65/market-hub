-- ============================================================================
-- 20261223000002_hr_payroll_accounts_backfill.sql
-- H5: Backfill HR payroll accounts (1232, 2222..2227, 2229, 4912, 5241) and
--     hr_ledger_account_mappings for databases where HR migrations ran before
--     chart-of-accounts parent codes were seeded.
-- ============================================================================

SET search_path TO 'public';

BEGIN;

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

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '1232', 'سلف وقروض الموظفين', 'ASSET', p.id, true, true, true,
       'ما يسترده الموظف مستقبلاً من سلف وقروض. يُطابَق لكل موظف عبر الطرف.'
FROM public.accounts p
WHERE p.code = '1200'
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '5241', 'مكافأة نهاية الخدمة', 'EXPENSE', p.id, true, true, false,
       'مصروف مخصص أو تسوية مكافأة نهاية الخدمة.'
FROM public.accounts p
WHERE p.code = '5200'
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '4912', 'إيرادات جزاءات وخصومات', 'REVENUE', p.id, false, true, false,
       'الجزاءات التأديبية إن اعتمدت المنشأة سياسة اعتبارها إيراداً.'
FROM public.accounts p
WHERE p.code = '4900'
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.hr_ledger_account_mappings') IS NOT NULL THEN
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
      ('EOS_EXPENSE',                   '5241'),
      ('FINES_INCOME',                  '4912')
    ) AS v(role, code)
    JOIN public.accounts a
      ON a.code = v.code AND a.is_active AND a.is_postable
    ON CONFLICT (role) DO NOTHING;
  END IF;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
