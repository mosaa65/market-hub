-- تفتح قائمة الحسابات لكل الموظفين في دفتر الأستاذ العام (قراءة فقط).
-- سبب المشكلة: السياسة الوحيدة كانت accounts_read_finance التي تتطلب
-- صلاحيات مالية عالية (rank >= 30) فتظهر القائمة فارغة للكاشير والموظفين العاديين.

DROP POLICY IF EXISTS "accounts_read_finance" ON public.accounts;

CREATE POLICY "accounts_staff_read"
  ON public.accounts FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

-- وإصلاح معلومات الجدول
COMMENT ON POLICY "accounts_staff_read" ON public.accounts IS
  'قائمة دليل الحسابات متاحة للقراءة لكل موظفي الطاقم النشطين (مطلوبة لاختيار الحساب في دفتر الأستاذ).';
