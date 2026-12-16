نعم، الترتيب هو: **حسم ملفات الترحيل → نسخة احتياطية → معاينة الترحيلات وتطبيقها → حفظ التغييرات في commit نظيف → بناء الحزمة وتصديرها**.

لكن لا تنفّذ أمر البناء والتشغيل الذي أرسلته بالوسم النهائي قبل التصدير: سكربت التصدير يبني الصور الثلاث بنفسه، ويرفض الوسم إذا كانت صوره موجودة مسبقًا. لذلك قد ينتهي الأمر بفشل التصدير إذا بنيت الصور أولًا بالوسم نفسه. [تفاصيل التصدير في الدليل](</C:/Users/mousa/Desktop/project/market-hup/docs/deployment/database-and-docker-commands.md:292>) و[فحوص سكربت التصدير](</C:/Users/mousa/Desktop/project/market-hup/scripts/export-customer-release.ps1:92>).

## 1. احسم اختلاف أسماء الترحيلات أولًا

حالة Git الحالية تُظهر أن ترحيلين حُذفا وأُضيفا بالاسمين التاليين، ومحتوى كل ملف جديد مطابق للقديم:

- `20261219000004` نُقل إلى `20261221000002`
- `20261221000001` نُقل إلى `20261221000003`

رقم الترحيل جزء من سجل قاعدة البيانات. **إذا طُبّق أحد الرقمين القديمين على قاعدة دائمة، فلا تغيّر اسمه ولا تعِد تطبيق محتواه تحت رقم جديد.** كذلك الملفات الجديدة مؤرخة 21 ديسمبر، بينما تاريخ اليوم 16 ديسمبر؛ تحقّق أن هذا مقصود قبل تطبيقها.

إذا كانت قاعدة Supabase المحلية تعمل، افحص سجلها بهذا الأمر للقراءة فقط:

```powershell
$stackArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)

docker compose @stackArgs exec -T db psql -U postgres -d postgres -c "SELECT version, name FROM supabase_migrations.schema_migrations WHERE version IN ('20261219000004','20261221000001','20261221000002','20261221000003') ORDER BY version;"
```

إذا ظهر رقم قديم أو جديد، **توقف ولا تطبق الترحيلات**؛ طابق السجل مع أي قاعدة عميل أو حزمة سابقة وصلتها هذه الملفات. إذا كان الترحيل القديم قد طُبّق، أعد الاحتفاظ باسمه القديم في سجل المشروع؛ وبما أن المحتوى مطابق، لا تنشئ نسخة ثانية منه تحت رقم جديد. قواعد الترحيلات الأمامية موضحة في [قواعد الترحيلات](</C:/Users/mousa/Desktop/project/market-hup/supabase/MIGRATIONS_RULES.md>).

## 2. خذ نسخة احتياطية ثم عاين الترحيلات

بعد حسم الأسماء والتأكد من الترحيلات المتوقعة، خذ نسخة من قاعدة التطوير المحلية:

```powershell
npm run db:backup
```

احتفظ بالنسخة في مكان آمن خارج مجلد الحزمة. بعدها عاين ما سيُطبق:

```powershell
.\scripts\push-local-admin-migrations.ps1 -DryRun
```

تأكد أن القائمة تخص ترحيلاتك المتوقعة فقط. إذا ظهرت إصدارات غير معروفة أو توقف السكربت بسبب سجل قديم، **لا تتجاوز الخطأ ولا تطبق شيئًا**. إذا كانت المعاينة سليمة، طبّقها:

```powershell
.\scripts\push-local-admin-migrations.ps1
```

اكتب `yes` بعد مراجعة القائمة. هذا السكربت يتحقق من أن الهدف قاعدة Docker المحلية على `127.0.0.1:5433`؛ تفاصيله في [مرجع الأوامر](</C:/Users/mousa/Desktop/project/market-hup/docs/deployment/database-and-docker-commands.md:166>).

## 3. احفظ نسخة المصدر التي ستُبنى منها الحزمة

راجع التغييرات واحفظ الترحيلات والتوثيق المعتمدة في commit. فحصي الأخير أظهر أن شجرة العمل ليست نظيفة بسبب ملفات الترحيل المذكورة. سكربت التصدير يرفض العمل مع تغييرات غير محفوظة، لذلك تأكد أن:

```powershell
git status --short
```

لا يعرض تغييرات قبل التصدير. راجع الملفات وحدها عند تجهيز commit؛ لا تستخدم `git add .` إذا كانت هناك أعمال أخرى في المشروع.

## 4. إذا أردت بناء الصور وتشغيلها محليًا قبل التصدير

استخدم وسمًا مؤقتًا حتى لا تحجز وسم الإصدار النهائي. ملف `deploy/.env.local-production` ما زال يحمل `2026.12.15.4`؛ متغير الجلسة أدناه يتغلب عليه لأوامر Compose فقط:

```powershell
$env:VORTEX_RELEASE = '2026.12.16.1-verify'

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

Remove-Item Env:VORTEX_RELEASE -ErrorAction SilentlyContinue
```

هذا يبني ويشغّل الصور بوسم `-verify` للاستخدام المحلي. لا تستخدم الوسم النهائي هنا. البناء يستفيد من الكاش، لكن قد يحتاج إنترنت إذا غابت طبقة أو حزمة؛ لا تستخدم `--no-cache` ولا تمسح كاش Docker. وإذا لا تحتاج تشغيلًا محليًا قبل التصدير، تجاوز هذه الخطوة: سكربت التصدير سيبني الصور النهائية بنفسه.

## 5. صدّر الحزمة الكاملة

استخدم وسمًا جديدًا. `2026.12.16.1` مناسب إذا لم تستخدمه من قبل؛ إذا كان مستخدمًا فاختر رقمًا آخر غير موجود. لا تحتاج إلى تعديل `deploy/.env.local-production` للتصدير، لأن السكربت يضبط `VORTEX_RELEASE` للوسم الذي تمرره له.

تأكد أيضًا من توفر مساحة كافية على D، وأن مجلد الإصدار بهذا الوسم غير موجود:

```powershell
Get-PSDrive D
Test-Path 'D:\VortexERP-Releases\2026.12.16.1'
```

ثم صدّر صور التطبيق وSupabase المثبتة للحزمة الكاملة:

```powershell
$releaseTag = '2026.12.16.1'

.\scripts/release/export-customer-release.ps1 `
  -ReleaseTag $releaseTag `
  -OutputDirectory 'D:\VortexERP-Releases' `
  -IncludeSupabaseImages
```

الخيار `-IncludeSupabaseImages` يضيف صور Supabase المثبتة، وقالب إعداد نظيفًا، وكاش Deno اللازم للتثبيت الأول. يلزم أن يكون كاش Deno المحلي موجودًا ومجهزًا؛ إذا كان مفقودًا أو فارغًا فسيتوقف السكربت. وقد يحتاج تنزيل صورة Supabase إذا كانت غير موجودة محليًا أو ليست بمنصة `linux/amd64`.

**الحزمة لا تحتوي بيانات قاعدة بياناتك الحالية ولا بيانات Storage.** هي تحتوي صور الخدمات وملفات الترحيل وبذور النظام؛ وسيُنشأ للعميل تخزين قاعدة بيانات جديد في مساره المخصص عند التثبيت. كذلك يحتوي بيان الإصدار على `database_data_included: false`؛ هذا مقصود حتى لا تنتقل بيانات جهازك إلى العميل. [حقول بيان الحزمة](</C:/Users/mousa/Desktop/project/market-hup/scripts/export-customer-release.ps1:388>).

بعد نجاح الأمر، افحص الملخص:

```powershell
$releasePath = Join-Path 'D:\VortexERP-Releases' $releaseTag
$manifest = Get-Content (Join-Path $releasePath 'release.json') -Raw | ConvertFrom-Json

$manifest | Select-Object release_tag, contains_supabase_images, deno_cache_included, database_data_included, images
Get-ChildItem (Join-Path $releasePath 'images') -Filter '*.tar' |
  Select-Object Name, @{Name='SizeGB'; Expression={[math]::Round($_.Length / 1GB, 2)}}
```

توقع أن تكون `contains_supabase_images` و`deno_cache_included` بقيمة `true`، وأن تكون `database_data_included` بقيمة `false`. ينشئ السكربت ملفات TAR منفصلة مع SHA-256، ويفحص حد الحجم الملائم لـFAT32. إذا اكتمل التصدير، أرسل لي ناتج هذا الملخص وأي رسالة خطأ ظهرت؛ بعدها ننتقل للخطوة التالية.