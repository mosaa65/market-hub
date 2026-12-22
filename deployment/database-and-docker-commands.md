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

### ج. إعادة تطبيق بذور النظام ومدراء المنصة

`-ApplySystemSeeds` يطبق المراجع الأساسية فقط ولا يشمل `06_platform_admins.sql`؛ حسابات المنصة تُزرع منفصلة لأنها تنشئ مستخدمي Auth وتصدر كلمات مرور. على Docker المحلي، استخدم مشغّل التثبيت الذاتي مع مسار ملف اعتماد خارج المستودع:

```powershell
$credentialDirectory = Join-Path $env:USERPROFILE 'MarketHubCredentials'
New-Item -ItemType Directory -Force -Path $credentialDirectory | Out-Null
$credentialFile = Join-Path $credentialDirectory 'platform-admins-local.txt'

.\scripts\db\apply-customer-system-seeds.ps1 `
  -IncludePlatformAdmins `
  -PlatformAdminCredentialsPath $credentialFile
```

اكتب `APPLY VORTEX CUSTOMER SYSTEM SEEDS` وحدها عند طلب التأكيد. يتحقق المشغّل من اكتمال migrations ومن أن الهدف Docker المحلي، ثم يعيد مراجع النظام ويزرع حسابات المنصة الأربع بكلمات مرور عشوائية جديدة ويحفظها في الملف المحدد مع تقييد صلاحياته. تشغيله مجددًا يغيّر كلمات مرور الحسابات؛ احتفظ بالملف بسرية ولا تضعه في المستودع أو ترسله عبر المحادثات. لا يمنح هؤلاء المستخدمين دور `owner` في `user_roles` ولا يمسح بيانات قاعدة البيانات.

### د. التحقق من سجل الترحيلات

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml `
  exec -T db psql -U supabase_admin -d postgres -c `
  "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;"
```

إذا فشل ترحيل بعد أن بدأ، لا تشغّل `reset` ولا تعاود التطبيق عشوائيًا. احتفظ برسالة الخطأ وافحص سجل الترحيلات وحالة المخطط قبل أي محاولة أخرى. للبذور الإضافية استخدم فقط `npm run db:selfhosted:seed:additions:local` عندما تنطبق شروط وفحوص ذلك السكربت؛ فهو ليس بديلًا عن ترحيلات المخطط.

## 7. تحقق وتحديث Docker المحلي دون إنشاء حزمة

### أ. تحقق من المصدر فقط

هذه الأوامر لا تبدأ Docker ولا تغير قاعدة البيانات أو الصور:

    node scripts/checks/check-migrations-order.mjs
    npm run lint
    npm run build
    npm run backend:build

نجاحها يثبت أن المصدر اجتاز هذه الفحوصات فقط؛ لا يثبت أن صورة Docker أو قاعدة محلية قد تحدّثت.

### ب. تحديث بيئة التطوير المحلية كاملة

على جهاز تطوير متصل بـGit، استخدم المسار الموحد:

    npm run update:customer:local

يتطلب هذا الأمر شجرة Git نظيفة وفرعًا يتصل بـupstream. يجلب fast-forward، ويبني صور Vortex، ويعاين الترحيلات، وينشئ نسخة قاعدة وStorage قبل تطبيق الترحيلات المراجعة، ثم يشغّل التطبيق وينتظر الصحة. صور Supabase لا تتغير. لا تشغّله مع تعديلات محلية غير محفوظة.

### ج. بناء وتشغيل الصور يدويًا على جهازك

استخدم هذا فقط عندما تريد بناء المصدر الحالي محليًا ولا تريد تصدير حزمة. لا يطبق هذا التسلسل ترحيلات قاعدة البيانات. راجع قيمة `VORTEX_RELEASE` قبل التشغيل لأن Compose يستخدمها لوسم الصور؛ إذا كانت قديمة فستُبنى الصور بالوسم القديم. المسار الأسهل للتحديث المحلي الكامل هو `npm run update:customer:local`.

    $composeArgs = @(
      '--project-name', 'vortex-erp',
      '--env-file', 'deploy/.env.local-production',
      '-f', 'deploy/compose.production.yaml',
      '-f', 'deploy/compose.local-production.override.yaml'
    )

    docker compose @composeArgs build --pull=false app backend
    docker compose @composeArgs --profile backup build --pull=false backup-worker

    docker compose @composeArgs up -d --no-deps --pull never --wait app backend
    docker compose @composeArgs --profile backup up -d --no-deps --pull never --wait backup-worker

إذا أضيفت ترحيلات، خذ نسخة احتياطية، ثم عاينها وطبقها حسب القسم 6 قبل تشغيل إصدار التطبيق الذي يعتمد عليها. الخيار --pull=false يمنع طلب تحديث صور الأساس من Docker Hub، لكنه لا يمنع تنزيل حزمة npm عند فقدان طبقة الكاش أو تغير ملفات القفل. لا يستخدم هذا المسار صور Supabase ولا يصدر TAR.

في هذا المسار اليدوي يأخذ Compose وسم الصور من `VORTEX_RELEASE` في `deploy/.env.local-production`. أما تحديث التطوير `npm run update:customer:local` فينشئ وسمًا محليًا من commit Git ويحدّث هذا المتغير بعد نجاح التشغيل. لتصدير إصدار عميل، لا تعدّل هذا المتغير يدويًا: استخدم `-ReleaseTag` في أمر التصدير؛ يضبط المصدّر الوسم مؤقتًا ويعيده بعد البناء. سكربت تحديث العميل يكتب الوسم الجديد في ملفه الخاص بعد نجاح التحديث.

صورة `vortex-erp-backup-worker` موجودة في كل حزمة تطبيق. على جهاز العميل لا يبدأ العامل في التثبيت الجديد تلقائيًا لأنه ضمن Compose profile اسمه `backup`. أثناء تحديث عميل قائم، يحدّث السكربت العامل فقط إذا كان يعمل قبل التحديث؛ لا يفعّله من تلقاء نفسه.

## 8. إصدار حزمة عميل وتثبيتها أو تحديثها

هناك نوعان من الحزم. استخدم الحزمة الكاملة عند تثبيت Supabase لأول مرة؛ استخدم حزمة التطبيق عند إصدار كود أو ترحيلات جديدة للعملاء الحاليين.

يتطلب مُصدّر الإصدارات شجرة Git نظيفة؛ راجع التغييرات، احفظها في commit، ثم
صدّر. لا تتجاوز هذا الفحص ولا تصدّر مصدرًا غير مثبت في Git.

| المطلوب | المسار | يبني صور التطبيق | يطبق ترحيلات | ينشئ حزمة نقل |
|---|---|---:|---:|---:|
| فحص المصدر فقط | القسم 7 أ | لا | لا | لا |
| تحديث جهاز التطوير الحالي | `npm run update:customer:local` | نعم | نعم، بعد معاينة ونسخة احتياطية | لا |
| بناء وتشغيل صور التطبيق محليًا | القسم 7 ج | نعم | لا | لا |
| تجهيز تحديث لجهاز عميل موجود | القسم 8 أ | نعم | داخل جهاز العميل بعد المعاينة | نعم، صور Vortex فقط |
| تثبيت غير متصل على جهاز جديد | القسم 8 ب | نعم | أثناء التثبيت | نعم، ويشمل Supabase |

### أ. تحديث التطبيق والترحيلات فقط

اختر وسمًا جديدًا لكل محتوى جديد. المثال التالي ينشئ حزمة تحديث من صور التطبيق الثلاث والترحيلات وبذور النظام، دون إعادة تصدير صور Supabase:

    $releaseTag = '2026.12.21.1'
    .\scripts\release\export-customer-release.ps1 -ReleaseTag $releaseTag -OutputDirectory 'D:\VortexERP-Releases'

على جهاز العميل القائم، عاين الترحيلات أولًا:

    .\deploy\update-customer-images.ps1 -ReleaseTag $releaseTag -InstallDirectory 'C:\ProgramData\VortexERP'

بعد مراجعة SQL والنسخة الاحتياطية التي ينشئها السكربت، أعده مع -ApplyMigrations فقط إذا ظهرت ترحيلات معلقة:

    $releaseTag = '2026.12.21.1'
    .\deploy\update-customer-images.ps1 -ReleaseTag $releaseTag -InstallDirectory 'C:\ProgramData\VortexERP' -ApplyMigrations

إذا لم توجد ترحيلات، شغّل الأمر الأول فقط. لا يحتاج جهاز العميل إلى Git أو Node.js أو npm أو اتصال إنترنت؛ السكربت يحمّل TAR ويطبق الترحيلات المحلية المرفقة. لا تغيّر `VORTEX_RELEASE` يدويًا على جهاز العميل؛ يأخذ السكربت الوسم من الحزمة ويحدّث ملف البيئة بعد نجاح التشغيل.

### ب. حزمة تثبيت كاملة على جهاز جديد

استخدم هذا الخيار فقط عندما يحتاج الجهاز صور Supabase المثبتة وقالب الإعداد وكاش Deno أيضًا:

    $releaseTag = '2026.12.21.2'
    .\scripts\release\export-customer-release.ps1 -ReleaseTag $releaseTag -OutputDirectory 'D:\VortexERP-Releases' -IncludeSupabaseImages

شغّل `install.bat` من مجلد الحزمة، أو نفّذ يدويًا:

    .\deploy\install-new-customer.ps1 -ReleaseTag $releaseTag

التثبيت ينشئ بيانات جديدة على القرص، ويطبق الترحيلات وبذور النظام وحسابات مدراء المنصة. لا يحتوي على قاعدة مطور أو بيانات Storage قائمة. لا تستخدمه فوق تثبيت سابق؛ للتحديث استخدم update-customer-images.ps1.

افتراضات التثبيت الجديد:

- ملفات التطبيق والسكربتات تحت `%ProgramData%\VortexERP`.
- بيانات PostgreSQL وSupabase Storage والنسخ تحت `%ProgramData%\VortexERP\data\supabase-postgres` و`supabase-storage` و`backups`. هذه البيانات على المضيف وليست ضمن أرشيف الصور.
- المنافذ الافتراضية: التطبيق `3000`، وSupabase API `8000`، وPostgreSQL `5433`، وكلها على `localhost` فقط. يمكن تغييرها بوسائط المثبّت؛ عند تغييرها يجب تمرير قيم جديدة صريحة.
- لا يحتاج جهاز العميل إلى Git أو Node.js أو npm. يحتاج Docker Desktop بحاويات Linux وDocker Compose 2.24.4 أو أحدث.
- ملف `data/platform-admin-credentials.txt` يحوي بيانات الدخول الأولية التي يولدها المثبّت لكل تثبيت. رغم وجود قيمة احتياطية داخل SQL seed، يشغّل المثبّت seed بكلمات عشوائية خاصة بالعميل؛ لا تعدّل SQL إلى كلمة مرور مشتركة بين العملاء. غيّر كلمة المرور بعد أول دخول.
- ينشأ حساب مدير المنصة فقط؛ لا ينشأ مالك متجر ولا شركة أو بيانات تجريبية. ينشئ مدير المنصة حساب المالك من داخل التطبيق.

بعد التثبيت، احتفظ بملف بيانات المدير بسرية، افتح `http://localhost:3000`، غيّر كلمة المرور، ثم أنشئ المالك من شاشة إدارة المستخدمين. يعرض المثبّت مراحل العمل ونسبة تقريبية، ويسجل التفاصيل تحت `%ProgramData%\VortexERP\logs`.

### تجربة الحزمة معزولة على جهاز التطوير

استخدم مجلد بيانات ومنافذ ومشروعي Compose منفصلة عن إنتاجك المحلي. تحقق أولًا أن المنافذ غير مشغولة، ثم شغّل الأمر من جذر مجلد الحزمة:

```powershell
$releaseTag = (Get-Content -LiteralPath '.\release.json' -Raw | ConvertFrom-Json).release_tag
$testSuffix = 'qa-' + (Get-Date -Format 'yyyyMMddHHmm')
$testInstall = Join-Path $env:LOCALAPPDATA "VortexERP-Test-$releaseTag"
$testData = Join-Path $env:LOCALAPPDATA "VortexERP-TestData-$releaseTag"

.\deploy\install-new-customer.ps1 `
  -ReleaseTag $releaseTag `
  -InstallDirectory $testInstall `
  -DataDirectory $testData `
  -DockerProjectSuffix $testSuffix `
  -AppPort 13102 `
  -ApiPort 18102 `
  -DatabasePort 15436
```

إذا تعارض منفذ، اختر منفذًا آخر واحتفظ به في التحقق. لا توجه هذا الاختبار إلى `%ProgramData%\VortexERP` أو بيانات الإنتاج. لا تستخدم `down -v`.

### ج. قواعد الوسم والاستئناف

- كل تعديل في التطبيق أو ترحيلات قاعدة البيانات يحتاج إصدارًا جديدًا ووسمًا جديدًا بصيغة YYYY.MM.DD.N؛ لا تعِد استخدام 2026.12.20.3 لمحتوى مختلف.
- مجلد إصدار موجود أو وسم صورة موجود يرفضه المصدر؛ لا يستبدل TAR أو صور الإصدار المكتمل. ResumePartial مخصص لحزمة توقفت قبل كتابة release.json، ويعيد استخدام صورة Docker وأرشيف جزئي متطابقين فقط. لا يستخدم لتحديث محتوى مكتمل أو لتجاوز اختلاف معرّف الصورة.
- تصدير التحديث العادي يبني ويصدر صور Vortex الثلاث فقط. لا يحتاج إلى صور Supabase ولا يبنيها. الحزمة الكاملة مع IncludeSupabaseImages أبطأ وأكبر لأنها تحتوي 14 صورة في الإصدار الحالي.
- عند استخدام `-IncludeSupabaseImages`، يعيد المصدّر استخدام صور Supabase المحلية المطابقة لـ`linux/amd64`. إذا كانت صورة مثبتة مفقودة أو بمعمارية مختلفة، يحاول جلب الصورة المثبتة من السجل؛ لذلك تحقّق من الصور مسبقًا ولا تفترض أن كل تصدير كامل يعمل دون إنترنت.
- الوسم يحدده وسيط `-ReleaseTag` في أمر التصدير، وليس قيمة `VORTEX_RELEASE` المحفوظة في `.env.local-production`. المصدّر يضبط `VORTEX_RELEASE` مؤقتًا أثناء بناء الصور ثم يعيد قيمة العملية السابقة؛ لذلك لا تغيّر ملف البيئة لإنشاء حزمة.
- إذا تغير كود Supabase أو نسخته، خطط لترقية مكدس Supabase كعمل مستقل؛ إضافة صور Supabase إلى حزمة تحديث Vortex لا تقوم وحدها بترقية مكدس العميل.
- إذا كان الإصدار المكتمل يحتاج إصلاحًا، اترك مجلده ووسومه كما هي وأنشئ إصدارًا جديدًا. لأجهزة العملاء الموجودة صدّر تحديث التطبيق فقط. ولجهاز جديد يجب أن يبدأ من حزمة كاملة تحتوي صور Supabase، ثم يمكن تطبيق تحديث التطبيق الأحدث إذا لم تكن تلك الحزمة الكاملة نفسها قد احتوته.
- لا يوجد تحديث موثوق لمحتوى إصدار مكتمل على الوسم نفسه. `ResumePartial` يستكمل تصديرًا مقطوعًا لم يصل إلى `release.json`؛ لا يعيد بناء إصدار ناجح ولا يبدل SQL أو صورة داخله.

### د. تحقق من الحزمة قبل نقلها

تحقق من الأرشيفات وملفات SQL مقابل SHA-256 وrelease.json:

    $releaseDirectory = 'D:\VortexERP-Releases\2026.12.20.3'
    $manifest = Get-Content -LiteralPath (Join-Path $releaseDirectory 'release.json') -Raw | ConvertFrom-Json
    . (Join-Path $releaseDirectory 'scripts/verify-release-images.ps1')
    $archives = @(Get-VerifiedReleaseImageArchives -ReleaseDirectory $releaseDirectory -Manifest $manifest)
    Assert-ReleaseDatabasePayload -ReleaseDirectory $releaseDirectory -Manifest $manifest
    "Verified $($archives.Count) image archives, $(@($manifest.migration_files).Count) migrations, and $(@($manifest.customer_system_seed_files).Count) system seeds."

لا تنقل الحزمة قبل نجاح التحقق. لا تضع ملفات البيئة الخاصة أو نسخة قاعدة البيانات أو Storage في مجلد الإصدار.
## 9. تغييرات Supabase Cloud

`npm run db:cloud:push` هو المساعد المخصص للسحابة. يحتاج `SUPABASE_MIGRATION_DB_URL` في `.env` إلى رابط PostgreSQL المباشر للمشروع المرتبط. اترك `SUPABASE_DB_URL` لاتصال التطبيق عبر Pooler؛ لا يمرر هذا الرابط إلى أداة الترحيل. يتحقق المساعد من المضيف وسجل الترحيلات قبل أن يطلب تأكيدًا يدويًا، ويرفض التاريخ غير المطابق لبادئة ملفات `supabase/migrations/` النشطة. هذا المسار منفصل عن Docker المحلي. `npm run db:backup` لا ينسخ السحابة؛ وفّر لها نسخة مناسبة من Supabase قبل أي تغيير. لا تستخدم `supabase db reset --linked` على قاعدة قائمة أو إنتاجية.

## 10. الكاش والبناء دون إنترنت

- تستخدم صور التطبيق `npm ci` مع ملفات القفل وBuildKit npm cache؛ ما دام ملف القفل وأمر تثبيت الاعتماديات لم يتغيرا، يمكن إعادة استخدام طبقات الاعتماديات.
- ابْنِ بالصور والكاش المتاح محليًا، ولا تستخدم --no-cache أو docker builder prune أو docker system prune أو docker volume prune في التحديث المعتاد.
- --pull=false يمنع تحديث صور الأساس تلقائيًا؛ إذا غابت صورة أساس أو فاتت طبقة اعتماديات npm، قد يحتاج البناء إلى الإنترنت.
- صور الحزمة التي نُقلت إلى العميل تُحمّل من TAR دون npm أو Git. قاعدة PostgreSQL وStorage ليست داخل TAR وتبقيان في مساري بيانات المضيف.
- تفاصيل الكاش والصيانة موجودة في docker-cache-policy.md. لا تحذف أي صورة أو حاوية أو Volume قبل التحقق من ارتباطها بخدمة وبيانات قائمة.

للتثبيت الأول، احزم صور Supabase المثبتة مرة واحدة داخل الحزمة الكاملة. تحديثات Vortex العادية لا تحتاج إلى هذه الصور: التصدير دون `-IncludeSupabaseImages` يحمل صور التطبيق الثلاث والترحيلات وبذور النظام فقط، ويطبق جهاز العميل الترحيلات بعد المعاينة والنسخة الاحتياطية. حزم الصور لا تحتوي مجلد قاعدة البيانات أو Storage.
## 11. عامل النسخ الاحتياطي الاختياري

صورة `backup-worker` تُبنى وتُضمّن في حزم التطبيق، لكن الخدمة خلف Compose profile اسمه `backup`. التثبيت الجديد لا يبدأها تلقائيًا. يولّد المثبّت ملف البيئة الخاص بالعميل ويضبط مفتاح تشفير مستقلًا ومسار النسخ `%ProgramData%\VortexERP\data\backups` والوجهة `filesystem` والجدولة اليومية الساعة `00:00` بتوقيت `Asia/Aden`. تبقى قيمة `BACKUP_DATABASE_URL` فارغة افتراضيًا ليستخدم العامل اتصال قاعدة الخادم `SERVER_DATABASE_URL`.

بعد التأكد من إعداد اتصال قاعدة البيانات والصلاحيات المناسبة، ابدأ العامل للعميل:

```powershell
$installDirectory = Join-Path $env:ProgramData 'VortexERP'
$customerComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', (Join-Path $installDirectory 'deploy/.env.local-production'),
  '-f', (Join-Path $installDirectory 'deploy/compose.customer.yaml')
)

docker compose @customerComposeArgs --profile backup up -d --no-build --pull never --wait backup-worker
docker compose @customerComposeArgs --profile backup ps backup-worker
docker logs --tail 100 vortex-erp-backup-worker
```

تحقق من نسخة فعلية ومن إمكانية استعادتها إلى قاعدة staging قبل الاعتماد على النسخ المجدول. لا تفقد `BACKUP_ENCRYPTION_KEY_BASE64`؛ لا يمكن فك الأرشيفات المشفرة بدونه. إعداد العامل في جهاز التطوير محفوظ في `deploy/.env.local-production`، والاختبار البرمجي من الجذر هو `npm --prefix backend run test:backup-worker`.

## أوامر قديمة أو خطرة

- `npm run db:local:start/status/migrate/rebuild` غير معرفة في `package.json`.
- `scripts/apply-local-migrations.ps1` قديم ولا يستخدم على قاعدة الإنتاج الحالية.
- `backup.bat` و`scripts/docker-db-snapshot.ps1` قديمان؛ استخدم `npm run db:backup`.
- `docker compose down -v`، حذف `deploy/supabase-stack/volumes/db/data`، و`supabase db reset` قد تحذف بيانات. لا تستخدمها لصيانة أو تحديث عادي.
- `docker builder prune -a`، `docker system prune -a`، أو البناء بـ `--no-cache` محظورة لأنها تمسح كاش الحزم وتستنزف باقة الإنترنت.
- حذف فاليومات `nexora_*` ممنوع نهائياً.

## مراجع متخصصة

- [سياق بنية الإنتاج المحلي](./local-production-docker-runbook.md).
- [قواعد كاش Docker والبناء بدون إنترنت](./docker-cache-policy.md).
- [تجهيز جهاز عميل جديد](windows-customer-installation.md).
- [ملفات Compose المحلية](../../deploy/README.md).
- [قائمة أوامر npm](../../package.json).
