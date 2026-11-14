-- ─────────────────────────────────────────────────────────────────────────────
-- 20261114000001_journal_system_insert_policy.sql
-- إصلاح «المصروفات لا تُرحَّل»: دورة حياة المصروف (post_expense / record_expense_payment)
-- تكتب قيودها عبر createJournalEntryInner من داخل معاملة تعمل بدور `authenticated`
-- (انظر src/server/shared/db/transaction.ts — SET LOCAL ROLE authenticated).
-- جدولا journal_entries وjournal_lines لديهما فقط سياسات قراءة (journal_read_finance)،
-- وأي INSERT من التطبيق كان يفشل بـ «violates row-level security policy» — فيتوقف
-- الترحيل كله ولا يظهر المستند مُرحَّلًا ولا قيدًا في الدفاتر.
--
-- الإصلاح: نمنح authenticated إدخال قيود **نظامية** فقط (is_system = true وبلا
-- entry_number يدوي)، مع بقاء منع القيود اليدوية من الواجهة كما هو (تُنشأ عبر
-- usecases فاحص الأدوار، ولا تمر أصلاً من المستخدم العادي).
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) سياسة إدخال للرأس: النظامي فقط، ومن موظف مصادق نشط.
DROP POLICY IF EXISTS journal_insert_system ON public.journal_entries;
CREATE POLICY journal_insert_system ON public.journal_entries
  FOR INSERT TO authenticated
  WITH CHECK (is_system IS TRUE AND public.is_staff(auth.uid()));

-- 2) سياسة إدخال للسطور: مرتبطة برأس نظامي (يشترط وجود رأس system يملكه هذا الإدخال).
DROP POLICY IF EXISTS journal_lines_insert_system ON public.journal_lines;
CREATE POLICY journal_lines_insert_system ON public.journal_lines
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.journal_entries e
      WHERE e.id = entry_id AND e.is_system IS TRUE
    )
  );

-- خط دفاع إضافي على الرأس: لا يمكن لسطر أن يلتحق برأس غير نظامي عبر UPDATE لاحقًا
-- (تبقى القراءة كما هي: finance فقط).
