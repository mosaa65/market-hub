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

هذا التسلسل يجهّز مكدس Supabase المحلي على جهاز التطوير، ويحتاج أدوات التطوير المذكورة أدناه. **ليس تثبيت العميل دون إنترنت**؛ التثبيت الجديد على جهاز العميل يستخدم حزمة الإصدار في القسم 7 مكرر، ولا يحتاج Git أو Node.js أو npm.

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

5. **قاعدة جديدة فارغة فقط:** `npm run db:selfhosted:push:local` يفحص أن قاعدة Docker لا تحتوي مخطط تطبيق أو سجل ترحيلات سابقًا. إذا كان مجلد الترحيلات يحتوي الترحيلات الـ17 القديمة فقط، يستخدم مسار خط الأساس المحروس. أما في النسخة الحالية، التي تحتوي ترحيلات أمامية إضافية، فيحوّل إلى مشغّل الترحيلات التزايدي بحساب `supabase_admin`، ويعرض المعاينة ويطلب تأكيدًا قبل التطبيق. لا تستخدم مسار التأسيس على قاعدة عميل قائمة؛ استخدم مشغّل الترحيلات في القسم 6.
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
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup-local-production.ps1 `
  -DestinationRoot "E:\MarketHubBackups"
```

هذا الأمر ينسخ قاعدة Docker المحلية فقط، وليس Supabase Cloud. لا تستخدم `scripts/docker-db-snapshot.ps1` أو `backup.bat` بدلًا منهما؛ هما مساران قديمان بإعدادات حاويات افتراضية.

## 6. ترحيل أمامي على قاعدة Docker قائمة

لا تستخدم `db:selfhosted:bootstrap:local` أو `db:selfhosted:push:local` على قاعدة فيها بيانات. أنشئ ملف migration أماميًا معتمدًا وراجع SQL، ثم نفّذ الخطوات التالية. الرابط مقيد صراحةً بقاعدة Docker المحلية؛ لا تضف `--linked`.

### أ. معاينة الترحيلات دون تطبيق

حمّل كلمة المرور من ملف Docker المحلي إلى متغير مؤقت، من دون طباعتها أو تضمينها في الرابط:

```powershell
$entry = Get-Content deploy/supabase-stack/.env |
  Where-Object { $_.StartsWith('POSTGRES_PASSWORD=') } |
  Select-Object -First 1
if (-not $entry) { throw 'POSTGRES_PASSWORD غير موجود' }
$env:PGPASSWORD = $entry.Substring('POSTGRES_PASSWORD='.Length).Trim()
try {
  npx supabase db push --dry-run `
    --db-url 'postgresql://postgres@127.0.0.1:5433/postgres?sslmode=disable'
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
```

راجع أسماء الترحيلات التي يعرضها CLI. إذا ظهر إصدار غير متوقع، أو غاب الترحيل المطلوب، توقف ولا تطبق.

### ب. تطبيق الترحيلات بعد مراجعة المعاينة

```powershell
$entry = Get-Content deploy/supabase-stack/.env |
  Where-Object { $_.StartsWith('POSTGRES_PASSWORD=') } |
  Select-Object -First 1
if (-not $entry) { throw 'POSTGRES_PASSWORD غير موجود' }
$env:PGPASSWORD = $entry.Substring('POSTGRES_PASSWORD='.Length).Trim()
try {
  npx supabase db push `
    --db-url 'postgresql://postgres@127.0.0.1:5433/postgres?sslmode=disable'
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
```

### ج. التحقق من سجل الترحيلات

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml `
  exec -T db psql -U postgres -d postgres -c `
  "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;"
```

إذا فشل ترحيل بعد أن بدأ، لا تشغّل `reset` ولا تعاود التطبيق عشوائيًا. احتفظ برسالة الخطأ وافحص سجل الترحيلات وحالة المخطط قبل أي محاولة أخرى. للبذور الإضافية استخدم فقط `npm run db:selfhosted:seed:additions:local` عندما تنطبق شروط وفحوص ذلك السكربت؛ فهو ليس بديلًا عن ترحيلات المخطط.

## 7. تحديث تطبيق Docker فقط

هذا المسار لا يغير قاعدة البيانات ولا يوقف خدمات Supabase:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml config --quiet

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build app

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml up -d --no-deps --wait app
```

تحقق من الحاوية والرابط:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml ps

Invoke-WebRequest http://localhost:3000
```

## 7.1 تحديث جهاز عميل تطوير متصل بـGit

هذا المسار مخصص لجهاز Windows لديه Git وDocker Desktop، ومستودع المشروع مضبوط على الفرع البعيد المعتمد، وقاعدة Supabase المحلية تعمل عبر Compose. لا يحتاج مسار PowerShell المباشر إلى Node أو npm؛ بناء الصور يستخدم ملفات القفل داخل Docker. من جذر المستودع شغّل أمرًا واحدًا:

```powershell
npm run update:customer:local
```

أو مباشرة دون npm:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/update-development-customer.ps1
```

استخدم صيغة `npm run` فقط على جهاز عليه Node.js وnpm.

يسحب السكربت تحديثًا سريعًا فقط من upstream للفرع الحالي، ويرفض البدء إذا كان في الشجرة أي تعديل محلي أو ملف غير متتبع. بعد السحب يتحقق من إعداد البيئة وCompose، ويبني backend ثم frontend بوسم commit، ويعيد بناء عامل النسخ إذا كان يعمل. يعاين الترحيلات قبل لمس قاعدة البيانات؛ عند وجود ترحيلات يطلب تأكيدًا، وينشئ نسخة قاعدة وStorage كاملة، ثم يطبقها عبر المشغّل المحلي المحروس. أخيرًا يشغّل backend والواجهة وينتظر فحوصات الصحة. صور Supabase نفسها لا تتحدث بهذا الأمر.

يمكن تحديد مكان النسخة الاحتياطية:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/update-development-customer.ps1 `
  -BackupRoot 'E:\MarketHubBackups'
```

لا تشغّل الأمر مع تغييرات محلية غير محفوظة؛ راجعها ثم التزم بها أو انقلها إلى stash بنفسك. إذا فشل تشغيل الصور قبل تطبيق ترحيل، يحاول السكربت تشغيل الصور ذات الوسم السابق. بعد تطبيق ترحيل أمامي لا ينفذ رجوعًا تلقائيًا للصور، لأن توافق الصورة القديمة مع المخطط الجديد غير مضمون؛ النسخة الاحتياطية تبقى نقطة الاستعادة. يجب أن تكون الترحيلات متوافقة مع الإصدار السابق أثناء النشر، وأي فشل بعد الترحيل يتطلب مراجعة السجلات قبل قرار الاستعادة.

## 7 مكرر. حزمة صور للعميل دون مصدر المشروع

لإعادة بناء وتشغيل صور بيئة المطور المحلية فقط، استخدم الأوامر التالية. تقرأ وسم الإصدار من `deploy/.env.local-production`؛ هذه الخطوة لا تصدّر حزمة للعميل:

```powershell
$composeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

docker compose @composeArgs build app backend
docker compose @composeArgs --profile backup build backup-worker

docker compose @composeArgs up -d --no-deps --pull never --wait app backend
docker compose @composeArgs --profile backup up -d --no-deps --pull never --wait backup-worker
```

لتصدير حزمة إصدار للعميل إلى قرص USB، استخدم سكربت الإصدار التالي. هو يبني الصور الثلاث بنفس الوسم ثم يحفظها في ملفات TAR منفصلة مع ملفات التحديث والترحيلات وملف تحقق SHA-256:

```powershell
.\scripts\export-customer-release.ps1 `
  -ReleaseTag 2026.12.15.3 `
  -OutputDirectory 'D:\VortexERP-Releases'
```

لإنشاء حزمة كاملة للتثبيت دون اتصال، أضف `-IncludeSupabaseImages`:

```powershell
.\scripts\export-customer-release.ps1 `
  -ReleaseTag 2026.12.15.3 `
  -OutputDirectory 'D:\VortexERP-Releases' `
  -IncludeSupabaseImages
```

هذا الخيار يضم صور Supabase المثبتة وقالب المكدس؛ من دونه تصدر صور التطبيق الثلاث فقط، وهو المسار المناسب لتحديث عميل لديه Supabase تعمل عنده. عند وجود صور Supabase محليًا بمعمارية `linux/amd64` يستخدمها السكربت من الكاش؛ يسحب فقط الصورة الناقصة أو المخزنة بمعمارية مختلفة. بناء Vortex لا يفرض `--pull` أو `--no-cache`. لتعطيل الشبكة تمامًا أثناء البناء، افصل الإنترنت قبل التشغيل؛ إذا احتاجت طبقة بناء غير موجودة في الكاش فسيفشل البناء بدل تنزيلها.

Mailpit غير مدرجة في حزمة العميل؛ هي صندوق محلي لالتقاط الرسائل وفحصها ولا ترسل بريدًا إلى العملاء. إرسال البريد الفعلي يحتاج مزود SMTP حقيقيًا. صورة Mailpit موجودة كخدمة اختبار اختيارية في بيئة المطور.

ينشئ السكربت مجلد الإصدار `D:\VortexERP-Releases\2026.12.15.3`. قيمة `-ReleaseTag` هي التي تحدد وسم صور الحزمة ولا تعدّل `deploy/.env.local-production`. لتشغيل الصور الجديدة محليًا عبر Compose، حدّث `VORTEX_RELEASE` في ذلك الملف إلى الوسم نفسه. اختر وسمًا جديدًا غير موجود في صور Docker أو مجلدات الحزم؛ لا يعيد السكربت استخدام وسم صورة موجود. كما يشترط أن تكون شجرة Git نظيفة، لذا راجع التعديلات واحفظ التغييرات المعتمدة في commit قبل تشغيله. يجب أن يكون القرص موصولًا وأن تتوفر فيه مساحة تكفي الحزمة.

استخدم وسمًا بصيغة `YYYY.MM.DD.N`؛ يبدأ التسلسل من `1` لكل تاريخ ويزداد للإصدارات الإضافية في اليوم نفسه. يرفض السكربت التاريخ غير الصحيح، أو شجرة Git المعدلة، أو وسم صورة موجودًا مسبقًا. يجب وضع ناتج الإصدار خارج مجلد المستودع.

تُبنى صور الواجهة والباكند وعامل النسخ بوسم موحد على `linux/amd64`، وتستخدم ملفات القفل `npm ci` وصورة Node المثبتة بـdigest. يسجل manifest commit المصدر ومعرّف كل صورة. يصدر كل TAR مستقلًا مع SHA-256، ويُسجل أيضًا SHA-256 لكل ملف migration وبذرة عميل. يتحقق التثبيت والتحديث من الأرشيفات ومعرّفات الصور وملفات SQL قبل نسخها أو تطبيقها. لا تضم الحزمة ملفات البيئة الخاصة أو بيانات قاعدة البيانات أو Storage. للتثبيت الجديد، أضف `-IncludeSupabaseImages`؛ يضم حينها صور Supabase المثبتة وقالب تهيئة نظيفًا. تضمين صور Supabase لا يحدّث مكدسًا قائمًا عبر سكربت تحديث Vortex؛ تحديث المكدس له إجراء منفصل.

يحتوي `release.json` على commit وفرع المصدر وحالة نظافة شجرة العمل والمنصة ومعرّفات الصور، وملف `SHA256.txt` للتحقق من أرشيفات الصور بعد النقل. لا يُعاد استخدام وسم إصدار لإنتاج صور مختلفة.

على جهاز العميل القائم، انقل مجلد الإصدار وشغّل:

```powershell
.\deploy\update-customer-images.ps1 `
  -ReleaseTag 2026.12.15.3 `
  -InstallDirectory 'C:\ProgramData\VortexERP'
```

حدد `InstallDirectory` إلى جذر التثبيت الذي يحتوي `deploy/.env.local-production` و`deploy/supabase-stack/.env`. إذا وجدت ترحيلات جديدة، يتوقف السكربت دون تشغيل الإصدار الجديد. بعد مراجعة الملفات المرفقة، أعد الأمر مع `-ApplyMigrations` ليأخذ نسخة احتياطية، يعرض الترحيلات، ويطلب تأكيدك قبل تطبيقها. صور الإصدار السابق تبقى في Docker لتسهيل الرجوع بتغيير `VORTEX_RELEASE`.

تأسيس عميل جديد من الحزمة الكاملة:

```powershell
.\deploy\install-new-customer.ps1 `
  -ReleaseTag 2026.12.15.3
```

مرّر `-InstallDirectory` أو `-DataDirectory` عند الحاجة إلى مسارات مختلفة. التثبيت الأول يرفض استخدام مجلد بيانات غير فارغ، ويطبق المراجع العامة فقط؛ لا ينشئ حسابات platform-admin للمطور ولا بيانات Inama Soft التجريبية. مستخدم العميل وبيانات الشركة تُنشأ بعد التثبيت. بيانات قاعدة PostgreSQL وStorage تبقى في `%ProgramData%\VortexERP\data` ولا تُضم إلى الصور.

## 8. تغييرات Supabase Cloud

`npm run db:cloud:push` هو المساعد المخصص للسحابة. يتحقق من المشروع والرابط وسجل الترحيلات؛ لا تخلطه مع أوامر Docker المحلية. `npm run db:backup` لا ينسخ السحابة؛ وفّر لها نسخة مناسبة من Supabase قبل أي تغيير. لا تستخدم `supabase db reset --linked` على قاعدة قائمة أو إنتاجية.

## 9. سياسة كاش Docker والبناء بدون استهلاك إنترنت (Offline Build Policy)

للحفاظ على باقة الإنترنت ومنع إعادة تنزيل حزم npm أو طبقات النظام مع كل عملية بناء وتطوير:

1. **الاعتماد على الكاش المحلي (Strict Cache Retention):**
   - **ممنوع قطعيًا** استخدام الراية `--no-cache` في أوامر `docker build` أو `docker compose build`.
   - **ممنوع نهائياً** تشغيل أوامر تنظيف الكاش العامة مثل: `docker builder prune -a` أو `docker system prune -a`. كاش BuildKit يحتوي على أرشيف npm وحزم Node.js، ومسحه يجبر Docker على إعادة تحميل مئات الميجابايت من الإنترنت.
2. **الحفاظ على الفاليومز وعدم حذف فاليومات nexora:**
   - فاليومات `nexora_meili-data`، `nexora_postgres-data`، `nexora_redis-data` محمية وممنوع حذفها مطلقاً.
   - فاليومات `supabase_db-config` و `supabase_deno-cache` ومجلدات `volumes/db/data` تحتوي على بيانات النظام ولا يجوز المساس بها.
3. **أوامر البناء والتحديث المعتمدة محلياً:**
   - **تحديث وبناء الواجهة (Frontend):**
     ```powershell
     docker compose --env-file deploy/.env.local-production -f deploy/compose.production.yaml -f deploy/compose.local-production.override.yaml build app
     ```
   - **تحديث وبناء الباكند (Backend):**
     ```powershell
     docker compose --env-file deploy/.env.local-production -f deploy/compose.production.yaml -f deploy/compose.local-production.override.yaml build backend
     ```
   - **تطبيق التحديث وإعادة تشغيل الخدمتين بسرعة وبدون لمس قاعدة البيانات:**
     ```powershell
     docker compose --env-file deploy/.env.local-production -f deploy/compose.production.yaml -f deploy/compose.local-production.override.yaml up -d --no-deps app backend
     ```
4. **التنظيف الآمن عند الحاجة للمساحة:**
   - لا تحذف الكاش، بل احذف الحاويات المتوقفة غير المسماة بالمعرّف المباشر فقط: `docker rm <CONTAINER_ID>`.
   - احذف الصور المهملة بالاسم والتاج صراحة: `docker rmi <IMAGE_NAME>:<TAG>`.

## أوامر قديمة أو خطرة

- `npm run db:local:start/status/migrate/rebuild` غير معرفة في `package.json`.
- `scripts/apply-local-migrations.ps1` قديم ولا يستخدم على قاعدة الإنتاج الحالية.
- `backup.bat` و`scripts/docker-db-snapshot.ps1` قديمان؛ استخدم `npm run db:backup`.
- `docker compose down -v`، حذف `deploy/supabase-stack/volumes/db/data`، و`supabase db reset` قد تحذف بيانات. لا تستخدمها لصيانة أو تحديث عادي.
- `docker builder prune -a`، `docker system prune -a`، أو البناء بـ `--no-cache` محظورة لأنها تمسح كاش الحزم وتستنزف باقة الإنترنت.
- حذف فاليومات `nexora_*` ممنوع نهائياً.

## مراجع متخصصة

- [سياق بنية الإنتاج المحلي](2026-11-04-local-production-docker-runbook.md).
- [قواعد كاش Docker والبناء بدون إنترنت](DOCKER_CACHE_POLICY.md).
- [تجهيز جهاز عميل جديد](windows-customer-installation.md).
- [ملفات Compose المحلية](../../deploy/README.md).
- [قائمة أوامر npm](../../package.json).
