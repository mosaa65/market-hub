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
| `016_expense_private_attachments.sql` | حاوية مرفقات المصاريف الخاصة |
| `017_backend_rpc_surface.sql` | سطح RPC النهائي (allowlist فارغة + منح مغلقة) |
| `018_realtime_business_publication.sql` | نشر جداول الأعمال المحمية اللازمة لمزامنة الواجهات |
| `019_milling_custody_opening_balances.sql` | أرصدة افتتاحية تشغيلية لأمانات عملاء المطحنة |

`001..016` تقبل إعادة الاستخدام فوق بقايا `reset` سابق (sequences idempotent)،
و `017` هو الضبط الوحيد للسطح — لا `DROP FUNCTION` بالاسم فيه.

- أوامر الترحيل على الإنتاج المحلي (Docker): [`../../docs/deployment/database-and-docker-commands.md`](../../docs/deployment/database-and-docker-commands.md)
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

**آخر rebuild ناجح: 2026-11-09.** بعد إصلاح عطل `42P07` (`CREATE SEQUENCE
IF NOT EXISTS`) تشغّلت المجموعة كاملة `001..017` وتحققت بـ
`scripts/audit-baseline-idempotency.sql`:

| الفحص | النتيجة |
|---|---|
| سجل الترحيلات | `001..017` بلا فجوة |
| `anon` على دوال `public` | صفر |
| دوال بلا `service_role` | صفر |
| sequences عالقة | صفر |
| مشغّلات بدوال مفقودة | صفر |

## `017_backend_rpc_surface.sql` — ماذا يفعل

هو الترحيل **الوحيد** الذي يضبط صلاحيات التنفيذ، وقد دمج واستبدل `0181`
و`019..036`. لا يحذف أي دالة:

1. `rpc_allowlist()` تعود فارغة — سطح PostgREST مغلق بالتصميم.
2. `ALTER DEFAULT PRIVILEGES … REVOKE EXECUTE … FROM PUBLIC`.
3. سحب `EXECUTE` من `PUBLIC` و`anon` على كل دوال `public` عبر `pg_proc`.
4. **فحص إلزامي** أن كل اسم في قائمة المنح معرّف فعلا، ثم `GRANT`
   لـ `authenticated` و`service_role` على تلك الأسماء فقط.
5. `service_role` على كل دوال `public` + تحقق ختامي.

### لماذا `rpc_allowlist()` فارغة بينما بعض الدوال ممنوحة لـ `authenticated`؟

`rpc_allowlist()` **ليست بوابة تنفيذ**. في PostgreSQL، النداء عبر PostgREST يمر
أو يفشل بحسب `GRANT EXECUTE` على الدالة، لا بحسب أي مصفوفة نصية. القائمة كانت
أداة توثيق تُقرأ يدوياً. لذلك:

- **العقد الحقيقي** هو قائمة `v_*_fns` في `017` (منحة مغلقة ومعلنة).
- `rpc_allowlist()` تُبقي **فارغة** لتوضيح أن الواجهة لا تنادي أي RPC مباشرة
  بعد نقل المراحل 1..13 إلى الباك اند تحقق الصفر عبر ملفات `src/`.
- الاستثناءان السابقان في شاشة المنتجات (`save_product_uom_settings`،
  `approve_item_policy_change`) نُقلتا إلى الباك اند في 2026-11-09 وراجع
  DECISIONS-LOG؛ لم يعذا في `v_item_fns`. القراءات الباقية (`item_effective_policy`
  وما شابه) ممنوحة لـ `authenticated` وتعمل.
- الاختبار الحيّ `phase13c-equivalence.test.ts:327` يتحقق من الأمرين معاً:
  القائمة فارغة، و`anon` بلا تنفيذ على أي دالة.

## قواعد الثبات (قابلية إعادة التطبيق)

`supabase db reset --linked` على مشروع مستضاف يمسح الجداول والأنواع والدوال فقط؛
لا يمسح كل شيء. لذا كل عنصر يُنشأ في خط الأساس يجب أن يقبل إعادة الإنشاء على بقايا
جلسة سابقة:

- `CREATE SEQUENCE IF NOT EXISTS` — إجباري. الفشل الذي رآه المستخدم
  (`42P07 relation "customer_payment_seq" already exists`) سببه أن الـ sequence
  بقيت من محاولة `reset` سابقة. جعلها idempotent يحل المشكلة نهائياً.
- `DROP POLICY IF EXISTS` ثم `CREATE POLICY` في `stg`/`storage`.
- `CREATE TABLE` لا يمكن حمايته بـ `IF NOT EXISTS` دون إخفاء أخطاء حقيقية؛ أنشئ
  الجدول في ملف واحد فقط (التحقق: لا يوجد `CREATE TABLE` لجدول واحد في ملفين).
- لا `ALTER TABLE … ADD COLUMN` داخل خط الأساس؛ العمود يُكتب في `CREATE TABLE`.
- `NOTIFY pgrst, 'reload schema'` في نهاية أي ملف يغيّر الدوال أو المنح.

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
