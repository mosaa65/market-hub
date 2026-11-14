-- ─────────────────────────────────────────────────────────────────────────────
-- 20261114000002_expense_payments_insert_policy.sql
-- الدفع الفعلي (record_expense_payment) يعمل بمعاملة authenticated ويكتب في
-- expense_payments — لم تكن هناك سياسة INSERT للدور authenticated، فيفشل الصرف
-- دائماً بـ «violates row-level security policy» رغم صحة الدور.
-- الإصلاح: السماح للموظف المصادق النشط بإدخال دفعة (قاعدة العمل للصلاحيات
-- expense.pay تُفحص في الكود عبر expenseAssertCapability).
-- ─────────────────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS expense_payments_insert ON public.expense_payments;
CREATE POLICY expense_payments_insert ON public.expense_payments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));
