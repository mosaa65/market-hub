-- ============================================================================
--  20270101000007_cashier_variance_accounts.sql
--  M7 (إصلاح C-1): حسابات عجز وفائض الصندوق المستقلة + ربط قيد جلسة الكاشير
-- ----------------------------------------------------------------------------
--  • 5712: عجز الصندوق (EXPENSE تحت 5900) — بدل 1212 غير الموجود في الدليل.
--  • 4914: فائض الصندوق (REVENUE تحت 4900) — بدل 4912 (إيرادات جزاءات وخصومات).
--  • إضافة journal_entry_id على cashier_sessions للتدقيق ومنع التكرار.
-- ============================================================================

BEGIN;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '5712', 'عجز الصندوق', 'EXPENSE', p.id, true, true, false,
       'عجز نقدي عند إغلاق واعتماد جلسات الكاشير (يُقاس بالعملة الأساسية بسعر الصرف الفعّال).'
FROM public.accounts p
WHERE p.code = '5900'
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.accounts
  (code, name_ar, account_type, parent_id, is_system, is_postable, requires_reconciliation, notes)
SELECT '4914', 'فائض الصندوق', 'REVENUE', p.id, true, true, false,
       'فائض نقدي عند إغلاق واعتماد جلسات الكاشير (بدل 4912 المخصص للجزاءات والخصومات).'
FROM public.accounts p
WHERE p.code = '4900'
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.cashier_sessions
  ADD COLUMN IF NOT EXISTS journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT;

COMMENT ON COLUMN public.cashier_sessions.journal_entry_id IS
  'قيد تسوية العجز/الفائض المحاسبي الناتج عن اعتماد جلسة الكاشير (NULL إن لم يوجد فرق).';

NOTIFY pgrst, 'reload schema';
COMMIT;
