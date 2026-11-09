# الترحيلات النشطة

المسار النشط لبناء **قاعدة جديدة** هو ملفات SQL هنا، وهي خط الأساس المختصر
المعاد بناؤه من الحالة النهائية للمخطط. كل جدول يُعرّف مرة واحدة في ملف مجاله؛
لا تُستخدم ترقيعات التاريخ القديم لبناء قاعدة جديدة.

## الترتيب

| الملف | المجال |
|---|---|
| `001_extensions_and_types.sql` | الامتدادات والأنواع |
| `002_identity_settings_platform_audit.sql` | الهوية والإعدادات والصلاحيات والتدقيق |
| `003_catalog_reference.sql` | الكتالوج المرجعي |
| `004_partners_and_ledgers.sql` | الشركاء ودفاترهم |
| `005_products_and_inventory.sql` | المنتجات والمخزون |
| `006_stock_movements_and_costing.sql` | حركات المخزون والتكلفة |
| `007_sales_and_collections.sql` | المبيعات والتحصيل |
| `008_purchasing_and_returns.sql` | المشتريات والمرتجعات |
| `009_accounting_ledger.sql` | المحاسبة والأستاذ |
| `010_expenses.sql` | المصروفات |
| `011_treasury_and_payment_methods.sql` | الخزينة وطرق الدفع |
| `012_milling_and_custody.sql` | الطحن والعهدة |
| `013_production.sql` | الإنتاج |
| `014_cross_domain_constraints.sql` | قيود المفاتيح العابرة للمجالات |
| `015_global_security.sql` | الأمان العام (security_invoker، سحب anon) |
| `016_post_sales_invoice_revenue_guard.sql` | إصلاح ترحيل فاتورة قيمتها صفر |
| `017_expense_private_attachments.sql` | حاوية مرفقات المصاريف الخاصة |
| `018_backend_rpc_surface.sql` | سطح RPC النهائي (allowlist فارغة + منح مغلقة) |

- تفاصيل الملفات وقرارات البناء: [`../migrations_baseline/README.md`](../migrations_baseline/README.md)
- بيانات النظام المنفصلة عن المخطط: [`../seeds/README.md`](../seeds/README.md)
- التاريخ السابق محفوظ كما هو في [`../migrations_legacy/`](../migrations_legacy/)

## تحذير للبيئات القائمة

هذه المجموعة تعيد تأسيس سجل الترحيلات. لا تطبقها على قاعدة قائمة أو سحابية، ولا
تستخدم `db reset` أو تحاول مزامنة سجلها تلقائيًا. أي نقل لبيئة قائمة يحتاج خطة
انتقال ومطابقة مستقلة. سكربت `npm run db:selfhosted:push:local` محصور بقاعدة
Docker المحلية على `127.0.0.1:5433` ويطلب تأكيدًا صريحًا.

## حالة إعادة بناء السحابة

في 2026-11-06 أُعيد بناء المشروع المرتبط `kwzqvgdyadylwnvjghqn` من هذه المجموعة
بعد طلب صريح بحذف بياناته. نجح سجل `001..015` وبذور النظام فقط؛ لا توجد حسابات
`auth.users` أو بيانات شركة/عرض. لم تُنشأ نسخة احتياطية بناءً على طلب المستخدم.
إعادة ضبط أي قاعدة قائمة لاحقًا تتطلب طلبًا صريحًا مستقلًا؛ التغييرات المستقبلية
تُضاف كترحيلات أمامية.

## `018_backend_rpc_surface.sql` — ماذا يفعل

هو الترحيل **الوحيد** الذي يضبط صلاحيات التنفيذ، وقد دمج واستبدل `0181`
و`019..036`. لا يحذف أي دالة:

1. `rpc_allowlist()` تعود فارغة — سطح PostgREST مغلق بالتصميم.
2. `ALTER DEFAULT PRIVILEGES … REVOKE EXECUTE … FROM PUBLIC`.
3. سحب `EXECUTE` من `PUBLIC` و`anon` على كل دوال `public` عبر `pg_proc`.
4. **فحص إلزامي** أن كل اسم في قائمة المنح معرّف فعلا، ثم `GRANT`
   لـ `authenticated` و`service_role` على تلك الأسماء فقط.
5. `service_role` على كل دوال `public` + تحقق ختامي.

## الترحيلات المؤرشفة

`../migrations_archived_rpc_cleanup/` يحوي `0181` و`019..036` كما كانت: سلسلة
`DROP FUNCTION` بالاسم بعد إعادة البناء، ثم استدراك أخطائها. لا تُطبق على أي
قاعدة. السبب في `docs/architecture/adr/DECISIONS-LOG.md` (2026-11-09).

## أين ذهبت التعديلات الأمامية المدمجة؟

- `018_allow_negative_sales_create_sale_guard` (حارس `create_sale`): حُذف مع
  إزالة `create_sale` من تعريفاتها؛ السياسة `allow_negative_sales` تبقى في
  `company_settings` ويطبقها محرك المخزون في الباك اند.
- `0191_negative_customer_custody_delivery`: العمود
  `company_settings.allow_negative_custody_delivery` صار داخل `CREATE TABLE` في
  `002`؛ الدالة `custody_delivery` منقولة إلى الباك اند.
