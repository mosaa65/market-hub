# مجلد سوبابيز وقواعد البيانات (Supabase & Database)

هذا المجلد يحتوي على كافة تعريفات البنية التحتية، الترحيلات (Migrations)، البذور (Seeds)، ودوال الحافة (Edge Functions) لنظام **Market Hub**.

> 💡 **الدليل الكامل والمفصل متاح في:** [`docs/DATABASE_MASTER_GUIDE.md`](../docs/DATABASE_MASTER_GUIDE.md)  
> 🚀 **لوحة التحكم السريعة بالأوامر:** شغّل `db-control.bat` من المجلد الرئيسي.

---

## محتويات المجلد:

- **`migrations/`**: خط الأساس النشط `001..017` لبناء قاعدة جديدة. تاريخ الترحيلات القديم محفوظ في مجلدات الأرشيف ولا يُطبق تلقائيًا.
- **`seeds/`**: البيانات الأولية مقسمة إلى:
  - `01_system`: بيانات النظام الإلزامية لأي عميل (وحدات، حسابات، باقات).
  - `02_company`: هوية المنشأة لكل عميل.
  - `03_samples`: بيانات تجريبية (مطحنة) للمطورين فقط.
- **`functions/`**: دوال الحافة (Edge Functions) مثل `admin-create-user`.
- **`config.toml`**: إعدادات منافذ Supabase المحلي والخدمات (Auth, Storage, PostgREST).
- **`docs/archive/`**: أرشيف التقارير وفحوصات التدقيق السابقة.

---

## أوامر التشغيل الحالية

أوامر `db:local:start`, `db:local:status`, `db:local:migrate`, و`db:local:rebuild` التي ظهرت في نسخ أقدم من هذا الملف غير معرفة في `package.json` الحالي؛ لا تشغّلها.

للتطوير المرتبط بالسحابة، وإدارة Supabase الإنتاجي في Docker، والنسخ الاحتياطي والترحيلات، استخدم [دليل أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md). تشغيل مكدس Supabase المحلي يتم عبر Compose، أما `db:selfhosted:push:local` فهو لتأسيس قاعدة Docker فارغة وليس لترحيل قاعدة إنتاج قائمة.
