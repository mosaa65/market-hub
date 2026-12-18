-- كشف الموردين: منح القراءة للمستخدمين المسجّلين على دفتر الموردين وسندات الصرف.
--
-- المشكلة:
--   `customer_ledger` و`customer_payments` ممنوحان SELECT لدور `authenticated`
--   منذ مخطط التأسيس (004)، بينما `supplier_ledger` و`supplier_payments` لم
--   يُمنحا إلا لـ `service_role`. سياسة RLS للقراءة موجودة
--   (`supplier_ledger_read_finance`) لكنها لا تكفي بدون منح الجدول، فيفشل طلب
--   شاشة «كشف حساب الموردين» بـ `permission denied for table supplier_ledger`
--   ولا يُجلب أي شيء.
--
-- الحل:
--   منح SELECT فقط (قراءة) لدور `authenticated`. سياسات RLS تبقى هي الحَكَم
--   (`can_read_finance`)، والكتابة تبقى حصرًا عبر دوال الخادم.

GRANT SELECT ON TABLE public.supplier_ledger TO authenticated;
GRANT SELECT ON TABLE public.supplier_payments TO authenticated;
