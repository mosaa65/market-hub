# أرشيف: ترحيلات تنظيف سطح RPC القديمة

هذه الملفات **لا تُطبَّق على أي قاعدة** وهي محفوظة للمرجع التاريخي فقط.

| الملف | ما كان يفعل | لماذا أُرشف |
|---|---|---|
| `0181_drop_dead_functions.sql` | `DROP FUNCTION` بالاسم لـ 26 دالة ميتة | الحذف انتقل إلى تعريفات `002..013` من الأصل |
| `019_drop_moved_functions.sql` | إسقاط 3 دوال منقولة | نفس السبب |
| `020_drop_inventory_functions.sql` | إسقاط 9 دوال مخزون | نفس السبب |
| `021_drop_sales_functions.sql` | إسقاط `create_sale` وما معها | نفس السبب |
| `022_drop_treasury_functions.sql` | إسقاط دوال التحصيل والدفع للمورد | نفس السبب |
| `023_drop_purchasing_functions.sql` | إسقاط `create_purchase` وما معها | نفس السبب |
| `024_accounting_core_moved.sql` | إعلاني (لا أسقاط) | لا فائدة منه |
| `025_expense_core_moved.sql` | إعلاني | لا فائدة منه |
| `026_drop_expense_lifecycle.sql` | إسقاط 10 دوال مصاريف | انتقل للحذف من التعريف الأصلي |
| `027_drop_production_functions.sql` | إسقاط 11 دالة إنتاج | نفس السبب |
| `028_drop_reports_and_backup.sql` | إسقاط دوال التقارير والنسخ | نفس السبب |
| `029`, `030`, `031` | إعادة بناء `rpc_allowlist()` وتقليمها عدة مرات | استُبدلت بملف واحد `017_backend_rpc_surface.sql` |
| `032_close_public_rpc_surface.sql` | سحب كل السطح + حذف دوال | **كان خطأً**: شرط `pg_depend` مقلوب الاتجاه، وحذف دوالاً يستدعيها الباك اند |
| `033_grant_backend_helper_functions.sql` | استرجاع منح | استدراك على `032` |
| `034_restore_item_stock_effect.sql` | إعادة تعريف دالة أسقطها `032` | استدراك |
| `035_restore_backend_helpers.sql` | إعادة تعريف 20+ دالة أسقطها `032` | استدراك |
| `036_revoke_anon_on_restored_helpers.sql` | سحب من `anon` بعد الاسترجاع | استدراك |

## البديل النشط

`../../migrations/017_backend_rpc_surface.sql`: ملف واحد، لا `DROP` بالاسم، يتحقق من
كل اسم قبل منحه، ويرفض الترحيل إن وُجد اسم غير معرّف.

## هل أعيد هذه الملفات لحالة قائمة؟

لا. أي قاعدة قائمة فيها هذه الإصدارات مسجلة تحتاج خطة انتقال ومطابقة مستقلة،
وليس إعادة تطبيق Archival. التفاصيل في
`../../../docs/decisions/DECISIONS-LOG.md` (2026-11-09).
