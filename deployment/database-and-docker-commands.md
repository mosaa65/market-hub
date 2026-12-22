# مرجع أوامر قواعد البيانات وDocker

هذا هو **المصدر الوحيد للأوامر التشغيلية** الخاصة بالتطوير وSupabase وDocker والنسخ والترحيلات. الأمثلة مخصصة لـPowerShell من جذر المشروع. مرجع أوامر npm هو `package.json`؛ لا تعتمد أوامر من تقارير مؤرخة أو ملفات قديمة.

## 1. اختر البيئة

| الاستخدام | ملف الإعداد | العناوين | نطاق البيانات |
|---|---|---|---|
| تطوير التطبيق | `.env` في جذر المشروع، الهدف `cloud` | التطبيق `localhost:3000` | مشروع Supabase السحابي المحدد في `.env` |
| إنتاج التطبيق المحلي | `deploy/.env.local-production`، الهدف `docker` | الواجهة `localhost:3000`؛ الباكند `localhost:3001` | قاعدة Docker المحلية |
| خدمات Supabase المحلية | `deploy/supabase-stack/.env` وCompose الخاص بها | API `localhost:8000`، PostgreSQL `127.0.0.1:5433` | قاعدة الإنتاج المحلية على هذا الجهاز |
| Supabase Cloud | إعداد المشروع في `.env` ولوحة Supabase | عنوان `*.supabase.co` | قاعدة السحابة، مستقلة عن Docker المحلي |

لا تخلط ملفات البيئة أو أسرارها بين البيئات. `VITE_*` يصل إلى المتصفح، لذلك لا تضع فيه كلمة مرور قاعدة البيانات أو المفتاح السري.

## 2. التطوير والبناء المحلي

ثبّت الاعتماديات وشغّل التطوير:

```powershell
npm ci
npm run dev
```

تحقق من الكود والبناء دون تحديث Docker:

```powershell
npm run lint
npm run build
```

`npm run build` وحده لا يحدّث صورة أو حاوية الإنتاج.

## 3. تجهيز Supabase المحلي على جهاز التطوير لأول مرة

هذا التسلسل يجهّز مكدس Supabase المحلي على جهاز التطوير، ويحتاج أدوات التطوير المذكورة أدناه. **ليس تثبيت العميل دون إنترنت**؛ التثبيت الجديد على جهاز العميل يستخدم حزمة الإصدار في القسم 8 ب، ولا يحتاج Git أو Node.js أو npm.

هذا التسلسل لجهاز تطوير جديد فقط. لا تعِد bootstrap فوق إعداد أو بيانات موجودة.

1. جهّز Docker Desktop وGit for Windows وNode.js 22، ثم نفّذ `npm ci` كما في القسم السابق.
2. أنشئ ملفات البيئة ومفاتيح هذا التثبيت، ثم احمِها على Windows:

```powershell
npm run db:selfhosted:bootstrap:local
npm run db:selfhosted:protect:local
```

`bootstrap` يجهز الإعداد فقط؛ لا يبدأ الحاويات ولا يطبق SQL. إذا رفض الكتابة فوق ملفات موجودة، توقف ولا تحذفها.

3. افحص Compose دون طباعة الأسرار:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml config --quiet

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml config --quiet
```

### بريد محلي لاختبار رسائل Auth

Mailpit يلتقط رسائل Auth في صندوق محلي على `http://127.0.0.1:8025` ولا يرسلها إلى صناديق العملاء. حمّل صورته مرة واحدة، ثم شغّل الملف التعريفي وأعد تشغيل Auth فقط لتطبيق إعداد SMTP. لا يعاد بناء صور Supabase ولا تُمس قاعدة البيانات:

```powershell
$appComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)
docker compose @appComposeArgs --profile mailpit pull mailpit
docker compose @appComposeArgs --profile mailpit up -d --no-deps --pull never mailpit

$supabaseComposeArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)
docker compose @supabaseComposeArgs up -d --no-deps --pull never --wait auth
```

إنشاء مستخدمي Vortex من شاشة الصلاحيات يتم عبر Auth Admin، ولا يتطلب فتح التسجيل العام. رسائل التأكيد والاستعادة التي يرسلها Supabase تظهر في Mailpit محليًا. لتسليم فعلي للعملاء، استخدم بيانات مزود SMTP حقيقيًا بدل Mailpit.

4. عند توفر الإنترنت، نزّل صور Supabase مرة واحدة ثم شغّل الخدمات وانتظر صحتها:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml pull

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml up -d --wait
```

تحقق من الخدمات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps
```

5. **قاعدة جديدة فارغة فقط:** `npm run db:selfhosted:push:local` يفحص أن قاعدة Docker لا تحتوي مخطط تطبيق أو سجل ترحيلات سابقًا. إذا كان مجلد الترحيلات يحتوي الترحيلات الـ17 القديمة فقط، يستخدم مسار خط الأساس المحروس. أما في النسخة الحالية، التي تحتوي ترحيلات أمامية إضافية، فيحوّل إلى مشغّل الترحيلات التزايدي بحساب `supabase_admin`، ويعرض المعاينة ويطلب تأكيدًا قبل التطبيق. بعد نجاح الترحيلات يطبق بذور `01_system` الأساسية فقط بصورة قابلة للتكرار؛ لا يعيد حسابات المنصة أو بيانات `05_local_production`. لقاعدة قائمة استخدم إجراء القسم 6.
6. بعد اكتمال الترحيلات والبذور، أنشئ المالك الأول صراحة:

```powershell
npm run db:selfhosted:owner:local
```

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`. تحتوي الحزمة `database.dump` وملفات Supabase Storage وملفي البيئة و`manifest.json`. ملفات البيئة أسرار؛ احتفظ بمجلد النسخة كاملًا في مكان آمن، وانسخ نسخة مشفرة إلى وسيط خارج الجهاز. لتحديد قرص آخر:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا وراجع SQL، ثم استخدم مسار الدفع المحلي الذي يتحقق من هوية Docker وسجل الترحيلات وصلاحيات الدوال بعد التطبيق. أمر `db:selfhosted:push:local` لا يمسح البيانات؛ يطبق الترحيلات المعلقة ثم يعيد بذور `01_system` الأساسية فقط. لا توجّه هذه الخطوات إلى Supabase Cloud.

### أ. معاينة الترحيلات دون تطبيق

اعرض الترحيلات التي ستُطبّق على قاعدة Docker المحلية دون تشغيل SQL:

```powershell
.\scripts\db\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن الهدف `127.0.0.1:5433` وأن الإصدارات المعلّقة هي المتوقعة. إذا ظهر إصدار غير متوقع، أو إصدار مسجل لا يوجد ملفه، توقف ولا تطبق.
إذا كان سجل الترحيلات مفقودًا أو فارغًا لكن مخطط `public` يحتوي كائنات، يرفض المشغّل تطبيق السلسلة كاملة؛ لا تتجاوز هذا الحاجز، وافحص سجل القاعدة ومخططها قبل أي إصلاح.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

يعرض الأمر المعاينة ويطلب التأكيد قبل التطبيق، ثم يتحقق من عدم وجود دوال `public` قابلة للتنفيذ من `anon`، أو منح افتراضية لـ`anon` و`PUBLIC`، أو وصول مجهول إلى جداول/تسلسلات `public`، ومن وجود RLS على جداول التطبيق واكتمال صلاحيات `service_role`. بعد نجاح migrations يعيد بذور النظام الأساسية فقط، ولا ينشئ حسابات منصة أو بيانات عميل/مطحنة.

### ج. استعادة مدراء المنصة المحلية

`06_platform_admins.sql` بذرة أساسية إلزامية ويُطبق في `reset` و`push` وDocker والسحابة والحزم، بنفس الحسابات الأربع وكلمة `Super#2004`. لا توجد كلمات عشوائية في مسارات الإنتاج أو الحزم.

```powershell
npm run db:selfhosted:restore-platform-admins:local
```

اكتب `RESTORE LOCAL PLATFORM ADMINS` عند التأكيد. السكربت يعيد الحسابات والهويات ويثبت كلمة مرور bcrypt نفسها.

## 4. تشغيل وإدارة Supabase المحلية يوميًا

تأكد من الإعداد بـ`config --quiet` في القسم السابق عند الشك. لعرض الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف مؤقت مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

لإعادتها استخدم `up -d --wait` في القسم 3. بيانات PostgreSQL محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف أو تنقل مجلدات `volumes` أثناء التشغيل.

### وصول اختياري من الهاتف على Wi-Fi نفسه

يتطلب هذا الوضع نشر واجهة API والتطبيق على عنوان الشبكة المحلية. لا ينشر PostgreSQL، لكنه يوسّع الوصول إلى الجهاز؛ استخدمه فقط على شبكة موثوقة، وأوقفه بعد الانتهاء:

```powershell
npm run mobile:local
npm run mobile:local:off
```

يعرض الأمر الأول رابط الهاتف المكتشف. أعد تشغيله عند الانتقال إلى شبكة Wi-Fi أخرى.

## 5. النسخ الاحتياطي قبل تغيير قاعدة موجودة

قبل ترحيل مخطط أو تغيير إنتاجي، أنشئ نسخة كاملة:

```powershell
npm run db:backup
```

المسار الافتراضي `%USERPROFILE%\MarketHubBackups\<timestamp>\`.