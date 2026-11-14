-- ─────────────────────────────────────────────────────────────────────────────
-- 20261114000003_expense_action_policies.sql
-- دوال دورة حياة المصروف (SECURITY DEFINER: expense_log_action و
-- expense_write_supplier_ledger) تكتب داخل معاملة تعمل بدور authenticated،
-- والجداول المستهدفة (expense_approvals و supplier_ledger) لها سياسة SELECT فقط،
-- فيفشل الـ INSERT من داخل الدالة DEFINER أيضاً (DEFINER ينتقل للمالك لكن
-- سياسة الـ INSERT غير موجودة أصلاً لأي دور) — لا تعتمد المصروفات ولا تُرحَّل.
-- الإصلاح: سياسة INSERT للموظف المصادق على جدولي السجل.
-- ─────────────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS expense_approvals_insert ON public.expense_approvals;
CREATE POLICY expense_approvals_insert ON public.expense_approvals
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS supplier_ledger_insert ON public.supplier_ledger;
CREATE POLICY supplier_ledger_insert ON public.supplier_ledger
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));
