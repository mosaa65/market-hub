# ترحيل قواعد البيانات

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## ترحيل قاعدة Docker المحلية القائمة

اتبع الترتيب التالي على قاعدة محلية قائمة: **نسخة احتياطية ← معاينة ← تأكيد وتطبيق ← فحص سجل الترحيل**.

### 1. نسخة احتياطية

خذ نسخة من قاعدة البيانات وStorage قبل أي تطبيق حسب [دليل النسخ الاحتياطي والاستعادة](backup-and-restore.md):

```powershell
npm run db:backup
```

### 2. فحص ترتيب الترحيلات

```powershell
Get-ChildItem supabase/migrations -Filter '*.sql' -File |
  Sort-Object Name |
  Select-Object -Last 10 -ExpandProperty Name

node scripts/checks/check-migrations-order.mjs
```

الترحيل المطبق لا يُعدّل لاحقًا. أي إصلاح لقاعدة موجودة يكون بملف ترحيل جديد يأتي بعد آخر إصدار نشط. لا تضف ترحيلًا أقدم من إصدار سبق تطبيقه في أي هدف.

### 3. معاينة محلية دون تنفيذ SQL

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/db/push-local-admin-migrations.ps1 -DryRun
```

راجع كل إصدار معلّق. توقف إذا ظهر إصدار غير متوقع، أو إذا كان سجل القاعدة يحتوي إصدارًا لا يوجد ملفه في المصدر. إذا كان السجل فارغًا والمخطط يحتوي كائنات تطبيق، لا تتجاوز حاجز المشغّل ولا تطبق كامل التاريخ فوقه.

### 4. تطبيق محلي بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر أسماء الترحيلات المعلقة ثم يطلب اختيار Yes أو No بالأسهم وEnter. بعد التأكيد يطبق الملفات المعلقة فقط. تُضاف بذور النظام عند تأسيس القاعدة الفارغة لأول مرة، ولا يعيد التحديث تشغيلها. السكربت المباشر لنفس العملية:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/db/push-local-production-migrations.ps1
```

لا تنفذ `supabase db reset` أو `docker compose down -v` على قاعدة فيها بيانات مطلوبة.

### إعادة تهيئة قاعدة Docker من الصفر

`npm run db:rebuild` ليس تحديثًا عاديًا ولا إعادة تشغيل للحاويات؛ إنه يمسح بيانات قاعدة Docker المحلية ويعيد إنشاءها من البداية، ثم يطبق تاريخ الترحيلات والبذور الكاملة. ينشئ نسخة احتياطية تلقائيًا ما لم تطلب تخطيها صراحة، ويتطلب عبارة التأكيد التالية:

```powershell
$env:CONFIRM_REBUILD = 'REBUILD DATABASE'
npm run db:rebuild
Remove-Item Env:CONFIRM_REBUILD
```

استخدمه فقط إذا كان المطلوب تصفير قاعدة التطوير المحلية بالكامل. لا تستخدمه لقاعدة عميل أو قاعدة Cloud.

### بيانات مدراء المنصة والبذور

يضيف التثبيت الأول للبذور الأساسية مرة واحدة، كما يعيد `supabase db reset` بذور النظام وفق `supabase/config.toml`. لا يعيد تحديث migrations تشغيلها على قاعدة قائمة. استعادة حسابات مدراء المنصة يدويًا إجراء مستقل، ويغيّر بيانات الحسابات؛ لا تشغّله كتحديث عام:

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

بذور عينات التطوير وبيانات الإنتاج المحلي ليست بذور تثبيت العميل. لا تضف بذور العينات إلى حزمة العميل.

### فحص سجل قاعدة Docker

```powershell
$supabaseComposeArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)

docker compose @supabaseComposeArgs exec -T db psql -U supabase_admin -d postgres `
  -P pager=off -c 'SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 12;'
```

قارن النتيجة بين كل هدف؛ لا يكفي أن تكون ملفات الترحيل متطابقة إذا كانت سجلات التطبيق مختلفة.

## ترحيل Supabase Cloud

مسار السحابة منفصل عن Docker المحلي. يتطلب ربط المستودع بمشروع السحابة الصحيح وإعداد رابط ترحيل مباشر داخل البيئة المحلية. لا تستخدم عنوان قاعدة محلية أو رابط pooler لهذا الأمر.

```powershell
npm run db:cloud:push
```

راجع معرّف المشروع وقائمة الترحيلات قبل التأكيد. اختر Yes أو No بالأسهم ثم Enter؛ لا يلزم كتابة عبارة تأكيد. يطبق الأمر الترحيلات المعلقة فقط، ولا يشغل بذور التثبيت على مشروع قائم. أضف البذور الأساسية مرة واحدة خلال التهيئة الأولى لمشروع جديد فارغ. لا تستخدم `db reset --linked` على قاعدة حية.

بعد التطبيق، قارن إصدار آخر migration في السحابة مع المحلي. لا تعدّل ملفًا سبق تطبيقه لتصحيح قيمة عربية؛ أنشئ ترحيلًا أماميًا قابلًا للمراجعة.
