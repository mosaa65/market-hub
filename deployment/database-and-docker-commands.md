# دليل تشغيل Vortex ERP: Docker وقاعدة البيانات والنشر

هذا هو المرجع التشغيلي الوحيد. شغّل الأوامر من جذر المستودع في PowerShell، واتبع القسم المطابق للهدف. ملفات التشغيل والبيانات المحلية لا تُنقل إلى عميل آخر؛ حزمة الإصدار تحمل الصور والترحيلات والبذور المطلوبة.

## خريطة سريعة

| الهدف | الإجراء |
|---|---|
| تطوير التطبيق من المصدر | القسم 1 |
| بناء وتشغيل تطبيق Docker المحلي | القسم 2 |
| تأسيس Supabase المحلي على جهاز التطوير | القسم 3 |
| ترحيل قاعدة Docker المحلية القائمة | القسم 4 |
| ترحيل Supabase Cloud | القسم 5 |
| النسخ الاحتياطي والاستعادة | القسم 6 |
| إنشاء حزمة عميل أو تحديثها | القسم 7 |
| تثبيت عميل جديد أو تحديث عميل قائم | القسم 8 |
| كاش Docker والنسخ الاحتياطي الدوري | القسم 9 |

## 1. تطوير التطبيق من المصدر

```powershell
npm ci
npm run dev
```

تشغيل الباكند أثناء التطوير:

```powershell
npm run backend:dev
```

فحص المصدر وبناء الواجهة محليًا:

```powershell
npm run lint
npm run build
npm run backend:build
```

هذه الأوامر لا تبني صور Docker ولا تطبق ترحيلات قاعدة البيانات. أوامر `npm run` تستدعي الأوامر المحددة في `package.json`؛ فشلها يعني أن نراجع السكربت والهدف الذي اتصل به، لا أن نبدّلها عشوائيًا بين npm وPowerShell.

ملفات البيئة منفصلة حسب الهدف:

- `.env` لتطوير الواجهة واتصال المشروع السحابي.
- `backend/.env` لإعداد الباكند أثناء التطوير.
- `deploy/.env.local-production` لتطبيق الإنتاج المحلي داخل Docker.
- `deploy/supabase-stack/.env` لمكدس Supabase المحلي.

لا تنسخ ملفات الأسرار بين الأجهزة أو الأهداف. قيم `VITE_*` تصل إلى المتصفح ولا تضع فيها أسرار الخادم.

## 2. بناء وتشغيل تطبيق Docker المحلي

هذه الخطوات تبني صور الواجهة والباكند وعامل النسخ الاحتياطي من المصدر. لا تبني صور Supabase ولا تطبق ترحيلات SQL.

```powershell
$ErrorActionPreference = 'Stop'
$appComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

docker compose @appComposeArgs --profile backup build --pull=false app backend backup-worker
if ($LASTEXITCODE -ne 0) { throw 'فشل بناء صور التطبيق؛ لم يتم تشغيل الصور الجديدة.' }

docker compose @appComposeArgs --profile backup up -d --no-build --pull never --wait app backend backup-worker
if ($LASTEXITCODE -ne 0) { throw 'فشل تشغيل خدمات التطبيق أو انتظار صحتها.' }

docker compose @appComposeArgs --profile backup ps
```

`--pull=false` يمنع سحب صور الأساس. ينجح البناء دون إنترنت إذا كانت صور الأساس وطبقات البناء والحزم المطلوبة موجودة محليًا. إذا فشل البناء بسبب مكوّن مفقود، لا تستخدم `--no-cache` ولا تمسح الكاش؛ وفّر المكوّن المطلوب ثم أعد البناء.

لبناء صور التطبيق مع منع استخدام الإنترنت فعليًا، افصل الاتصال قبل الأمر. بناء الصور محليًا لا يضمن أن كل اعتماديات البناء موجودة في الكاش.

## 3. تأسيس Supabase المحلي على جهاز التطوير

استخدم هذا التسلسل مرة واحدة على جهاز تطوير جديد. لا تنفذ bootstrap فوق إعداد قائم أو قاعدة فيها بيانات.

### تهيئة البيئة والتحقق من Compose

```powershell
npm run db:selfhosted:bootstrap:local
npm run db:selfhosted:protect:local

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml config --quiet

docker compose --project-name vortex-erp --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml config --quiet
```

إذا قال bootstrap إن ملفًا موجودًا، توقف ولا تحذفه. الإعدادات الخاصة بالجهاز لا تُستبدل بقيم من جهاز آخر.

### تنزيل صور Supabase وتشغيلها أول مرة

هذا الجزء يحتاج اتصال إنترنت لتنزيل الصور غير الموجودة محليًا. لا تعِد `pull` عندما تكون الصور المطلوبة موجودة وتريد العمل دون إنترنت.

```powershell
$supabaseComposeArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)

docker compose @supabaseComposeArgs pull
if ($LASTEXITCODE -ne 0) { throw 'فشل تنزيل صورة أو أكثر من صور Supabase.' }

docker compose @supabaseComposeArgs up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'لم تصل كل خدمات Supabase إلى الحالة السليمة.' }

docker compose @supabaseComposeArgs ps
```

### ترحيل قاعدة جديدة فارغة

```powershell
npm run db:selfhosted:push:local
```

يعرض المشغّل المعاينة ويتحقق من أن الهدف هو PostgreSQL المحلي على `127.0.0.1:5433`. وافق فقط إذا كان سجل القاعدة فارغًا أو بادئة سليمة من الترحيلات المتاحة. يطبق الترحيلات والبذور الأساسية. لا يستخدم هذا الأمر لمسح قاعدة قائمة.

إنشاء مالك النظام الأول إجراء مستقل:

```powershell
npm run db:selfhosted:owner:local
```

لا يعيد هذا الأمر بناء الصور أو تغيير سجل الترحيلات.

## 4. ترحيل قاعدة Docker المحلية القائمة

### قبل التطبيق

خذ نسخة احتياطية أولًا بالقسم 6. افحص أحدث إصدار وترتيب ملفات الترحيل:

```powershell
Get-ChildItem supabase/migrations -Filter '*.sql' -File |
  Sort-Object Name |
  Select-Object -Last 10 -ExpandProperty Name

node scripts/checks/check-migrations-order.mjs
```

الترحيل المطبق لا يُعدّل لاحقًا. أي إصلاح لقاعدة موجودة يكون بملف ترحيل جديد يأتي بعد آخر إصدار نشط. لا تضف ترحيلًا أقدم من إصدار سبق تطبيقه في أي هدف.

### معاينة محلية دون تنفيذ SQL

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/db/push-local-admin-migrations.ps1 -DryRun
```

راجع كل إصدار معلّق. توقف إذا ظهر إصدار غير متوقع، أو إذا كان سجل القاعدة يحتوي إصدارًا لا يوجد ملفه في المصدر. إذا كان السجل فارغًا والمخطط يحتوي كائنات تطبيق، لا تتجاوز حاجز المشغّل ولا تطبق كامل التاريخ فوقه.

### تطبيق محلي بعد مراجعة المعاينة

```powershell
npm run db:selfhosted:push:local
```

هذا الأمر يستدعي مشغّل PowerShell نفسه، ويطلب التأكيد، ثم يطبق الترحيلات المعلقة والبذور الأساسية. يمكنك استدعاء السكربت مباشرة إذا أردت رؤية مرحلته بوضوح:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/db/push-local-production-migrations.ps1
```

لا تنفذ `supabase db reset` أو `docker compose down -v` على قاعدة فيها بيانات مطلوبة.

### بيانات مدراء المنصة والبذور

إعادة تطبيق البذور الأساسية تتم ضمن مسار الترحيل المحلي. استعادة حسابات مدراء المنصة يدويًا إجراء مستقل، ويغيّر بيانات الحسابات؛ لا تشغّله كتحديث عام:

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

## 5. ترحيل Supabase Cloud

مسار السحابة منفصل عن Docker المحلي. يتطلب ربط المستودع بمشروع السحابة الصحيح وإعداد رابط ترحيل مباشر داخل البيئة المحلية. لا تستخدم عنوان قاعدة محلية أو رابط pooler لهذا الأمر.

```powershell
npm run db:cloud:push
```

راجع معرّف المشروع الذي يعرضه السكربت قبل التأكيد. السكربت يتحقق من سجل الترحيلات والمخطط، ثم يطلب تأكيدًا يضم معرّف المشروع؛ لا تستخدم `db reset --linked` على قاعدة حية.

بعد التطبيق، قارن إصدار آخر migration في السحابة مع المحلي. لا تعدّل ملفًا سبق تطبيقه لتصحيح قيمة عربية؛ أنشئ ترحيلًا أماميًا قابلًا للمراجعة.

## 6. النسخ الاحتياطي والاستعادة

### نسخة قاعدة Docker المحلية وStorage

```powershell
npm run db:backup
```

المجلد الافتراضي تحت `%USERPROFILE%\MarketHubBackups`. يحتوي قاعدة البيانات وملفات Storage وملفات إعداد حساسة؛ خزّنه في موقع آمن ومشفّر. لتحديد موقع آخر:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot 'D:\VortexERP-Backups'
```

هذا النسخ الاحتياطي محلي فقط ولا ينسخ Supabase Cloud. تحقق من وجود ملفات الحزمة وmanifest قبل أي تغيير في قاعدة البيانات.

لا تستعد نسخة فوق الإنتاج مباشرة. جرّب استعادتها إلى قاعدة staging متوافقة، ثم افحص عدد السجلات والمخطط قبل اعتماد خطة الاستعادة.

### عامل النسخ الاحتياطي داخل Docker

الخدمة اختيارية وتعمل عبر Compose profile اسمه `backup`. صورة العامل ضمن صور التطبيق المصدرة. في البيئة المحلية:

```powershell
docker compose @appComposeArgs --profile backup up -d --no-deps --pull never --wait backup-worker
docker compose @appComposeArgs --profile backup ps backup-worker
```

إعدادات الجدولة والوجهة داخل التطبيق. لا تبدأ العامل في جهاز العميل قبل إعداد الوجهة والأسرار المطلوبة. تحديث العميل يحدّث العامل إذا كان يعمل مسبقًا.

## 7. إنشاء حزمة إصدار للعميل

يجب أن يكون التغيير مدموجًا في الفرع المقصود ومثبتًا في commit، وأن يكون مجلد المصدر نظيفًا؛ سكربت التصدير يرفض التصدير من شجرة غير نظيفة. اختر وسمًا جديدًا بصيغة `YYYY.MM.DD.N` لكل محتوى صور جديد؛ لا تعِد استخدام وسم موجود.

### حزمة تحديث للتطبيق والترحيلات

```powershell
$releaseTag = '2026.12.24.1'
.\scripts\release\export-customer-release.ps1 `
  -ReleaseTag $releaseTag `
  -OutputDirectory 'D:\VortexERP-Releases'
```

هذه الحزمة تشمل صور التطبيق والباكند وعامل النسخ الاحتياطي، ملفات الترحيل، والبذور الأساسية. لا تشمل صور Supabase ولا بيانات PostgreSQL أو Storage. `--pull=false` مستخدم في بناء التطبيق، لكن التصدير لا يعيد استخدام وسم موجود.

### حزمة تثبيت أول مرة

```powershell
$releaseTag = '2026.12.24.2'
.\scripts\release\export-customer-release.ps1 `
  -ReleaseTag $releaseTag `
  -OutputDirectory 'D:\VortexERP-Releases' `
  -IncludeSupabaseImages
```

هذا الخيار يضم صور Supabase المعرّفة في Compose وقالب الإعداد وكاش Deno اللازم لتشغيل الوظائف دون إنترنت. إذا لم تكن الصور أو اعتماديات الوظائف موجودة محليًا، قد يحتاج التصدير إلى تنزيلها. هذه خطوة تثبيت كامل؛ تحديثات التطبيق العادية لا تحتاجها.

إذا توقف تصدير جزئيًا، استخدم `-ResumePartial` فقط للمجلد الجزئي الذي أنشأه السكربت نفسه. لا تحذف أو تستبدل ملفات الحزمة يدويًا قبل مراجعة manifest وSHA-256.

## 8. تثبيت عميل جديد وتحديث عميل قائم

### تثبيت جديد من الحزمة

استخدم حزمة مصدّرة مع `-IncludeSupabaseImages`. على جهاز العميل، شغّل `install.bat` من جذر الحزمة. المثبّت ينشئ إعداد البيئة لهذا الجهاز، يحمّل الصور، ينشئ مسارات البيانات تحت `%ProgramData%\VortexERP\data` افتراضيًا، ثم يعاين الترحيلات ويطلب تأكيد تهيئة قاعدة العميل الجديدة. لا يحتاج جهاز العميل إلى Git أو Node.js أو npm.

لا تستخدمه فوق تثبيت قائم أو مجلد بيانات غير فارغ. في التثبيت الجديد فقط، ينشئ المثبّت مخطط التطبيق والبذور الأساسية وحسابات مدراء المنصة، ثم يشغّل الواجهة والباكند. ينشأ حساب مالك المنشأة بعد الدخول بواسطة مدير المنصة.

سجل التثبيت موجود تحت `%ProgramData%\VortexERP\logs`. عند التوقف، احتفظ بالسجل واقرأ آخر مرحلة وصلت إليها؛ لا تحذف `data` ولا تعاود التثبيت فوق مجلد غير فارغ.

### تحديث عميل قائم

`update.bat` يحمّل صور الحزمة ويعاين الترحيلات. إذا لا توجد ترحيلات معلقة، يحدّث بذور النظام الأساسية ويشغّل صور التطبيق. إذا كانت هناك ترحيلات، يتوقف قبل تغيير التطبيق ويطلب إعادة التشغيل مع `-ApplyMigrations`.

بعد مراجعة ملفات SQL داخل الحزمة، نفّذ من جذر الحزمة:

```powershell
.\deploy\update-customer-images.ps1 `
  -ReleaseTag '2026.12.24.1' `
  -ApplyMigrations
```

قبل تطبيق الترحيلات، ينشئ السكربت نسخة من قاعدة العميل وStorage، ثم يطلب تأكيدًا. بعد النجاح يشغّل الصور الجاهزة من الحزمة؛ لا يسحب صورًا ولا ينفذ `npm ci` ولا يبني المصدر على جهاز العميل. مسارات البيانات تبقى خارج صور Docker.

لا ترفق صور Supabase في حزمة التحديث العادية. أرفقها فقط ضمن تثبيت أول مرة أو ترقية منفصلة ومراجعة لمكدس Supabase.

## 9. كاش Docker والبيانات الدائمة

- تبقى صور Docker وكاش البناء منفصلة عن مجلد PostgreSQL وStorage. الصور لا تحتوي بيانات العميل.
- لا تستخدم `docker builder prune -a` أو `docker system prune -a` أو `--no-cache` في البناء المعتاد؛ هذه الأوامر تحذف كاشًا قد يتطلب تنزيله من جديد.
- لا تستخدم `docker volume prune` أو `docker compose down -v` لصيانة التطبيق.
- على جهاز التطوير تحفظ البيانات تحت `deploy/supabase-stack/volumes`. تثبيت العميل الجديد يستخدم `%ProgramData%\VortexERP\data`. لا تنقل هذه المسارات ضمن TAR الصور.
- صور Supabase مثبتة بإصداراتها في ملفات Compose. لا تحدّثها ضمن تحديث التطبيق؛ حدّثها بإجراء مستقل بعد مراجعة إصدارها وحاجتها.
- سجّل إصدار التطبيق من `release.json` والوسوم في Docker. وجود صورة محلية لا يثبت أنها قيد التشغيل؛ افحص `docker compose ps` ووسم الصورة للحاوية.

## أوامر التشخيص الأساسية

حالة Supabase:

```powershell
docker compose @supabaseComposeArgs ps
docker compose @supabaseComposeArgs logs --tail 100 db
```

حالة التطبيق:

```powershell
docker compose @appComposeArgs ps
docker compose @appComposeArgs logs --tail 100 app backend
```

إذا اختلفت بيئتان، اجمع لكل واحدة: وسم التطبيق الجاري، آخر migration في السجل، عدد migrations المسجلة، وصحة الخدمات. لا ترسل ملفات `.env` أو dump قاعدة البيانات إلى سجل دعم عام.
