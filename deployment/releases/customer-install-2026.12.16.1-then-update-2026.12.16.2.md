# تثبيت جديد من `2026.12.16.1` ثم التحديث إلى `2026.12.16.2`

> هذا دليل تاريخي للحزمتين المحذوفتين `2026.12.16.1` و`2026.12.16.2`. للإصدار الجديد استخدم حزمة تثبيت واحدة بتاريخ `2026.12.19.1` ودليل [تثبيت العميل الحالي](../windows-customer-installation.md). لا تتبع خطوات إنشاء حساب المالك الواردة أدناه في التثبيت الجديد؛ مدير المنصة ينشئ المالك من داخل التطبيق.

هذا الدليل لجهاز عميل جديد لا يحتوي تثبيت Vortex سابقًا. الترتيب الصحيح هو تثبيت الحزمة الكاملة `2026.12.16.1` أولًا، ثم تحديث التطبيق إلى `2026.12.16.2`.

## ماذا تحتوي كل حزمة؟

| الحزمة | الصور | الترحيلات | الاستخدام |
| --- | --- | ---: | --- |
| `2026.12.16.1` | 3 صور Vortex و11 صورة Supabase | 98 | تثبيت التطبيق ومكدس Supabase محليًا لأول مرة |
| `2026.12.16.2` | 3 صور Vortex فقط | 100 | تحديث التطبيق وترحيل قاعدة العميل التي أنشأها التثبيت الأول |

صور Supabase في `.1` هي صور تشغيل PostgreSQL وخدمات Supabase؛ **الحزمة لا تحتوي بيانات قاعدة جاهزة أو بيانات عميل**. ينشئ المثبّت قاعدة فارغة على جهاز العميل، ثم يطبق ترحيلات المخطط وبذور النظام، ومنها `06_platform_admins.sql`. تبقى قاعدة العميل وملفات Storage على القرص في:

```text
C:\ProgramData\VortexERP\data\supabase-postgres
C:\ProgramData\VortexERP\data\supabase-storage
```

حزمة `.2` لا تستبدل صور Supabase ولا تعيد إنشاء قاعدة العميل. إنها تحمل صور التطبيق والترحيلين الجديدين فقط.

قارنت ملفات الترحيل بين الحزمتين بالاسم وبصمة SHA-256: ملفات `.1` الـ98 كلها موجودة بالمحتوى نفسه في `.2`، ولا توجد ترحيلات محذوفة أو معاد تسميتها أو معدّلة. الإضافتان فقط هما `20261223000001` و`20261223000002`.

## 1. حدّد مجلد الفلاشة وافحص بيانات الإصدار

على هذا الجهاز حرف الفلاشة هو `D:`. إذا ظهر بحرف مختلف على جهاز العميل، غيّر قيمة `$usbRoot` فقط.

```powershell
$usbRoot = 'D:\VortexERP-Releases'
$firstPackage = Join-Path $usbRoot '2026.12.16.1'
$updatePackage = Join-Path $usbRoot '2026.12.16.2'

$first = Get-Content -Raw -LiteralPath (Join-Path $firstPackage 'release.json') | ConvertFrom-Json
$update = Get-Content -Raw -LiteralPath (Join-Path $updatePackage 'release.json') | ConvertFrom-Json

$first | Select-Object release_tag, contains_supabase_images, supabase_template_included, deno_cache_included, database_data_included, images
$update | Select-Object release_tag, contains_supabase_images, supabase_template_included, database_data_included, migration_files, images

if ($first.release_tag -ne '2026.12.16.1' -or
    $first.contains_supabase_images -ne $true -or
    $first.supabase_template_included -ne $true -or
    $first.deno_cache_included -ne $true -or
    @($first.images).Count -ne 14) { throw 'الحزمة .1 ليست حزمة التثبيت الكاملة المتوقعة.' }

if ($update.release_tag -ne '2026.12.16.2' -or
    $update.contains_supabase_images -ne $false -or
    @($update.images).Count -ne 3) { throw 'الحزمة .2 ليست حزمة تحديث التطبيق المتوقعة.' }

$removedMigrations = @($first.migration_files | Where-Object { $update.migration_files -notcontains $_ })
$addedMigrations = @($update.migration_files | Where-Object { $first.migration_files -notcontains $_ })
$expectedAdded = @(
  '20261223000001_financial_integrity_rls_and_ledger_guards.sql',
  '20261223000002_hr_payroll_accounts_backfill.sql'
)
if ($removedMigrations.Count -ne 0 -or
    (Compare-Object -ReferenceObject $expectedAdded -DifferenceObject $addedMigrations).Count -ne 0) {
  throw 'قائمة الترحيلات تختلف عن المتوقع؛ أوقف التثبيت والتحديث.'
}
```

تأكد أن القيم تطابق المتوقع: `.1` فيها صور Supabase والقالب وكاش Deno، و`.2` فيها ثلاث صور Vortex فقط. في الحزمتين يجب أن تكون `database_data_included` بقيمة `false`.

تطلب أداة التثبيت وجود كاش Deno في `deploy\supabase-stack-template\deno-cache`. في النسخة الموجودة على الفلاشة كان الكاش داخل `volumes\functions\deno-cache` فقط؛ أُضيفت نسخة مطابقة إلى المسار الذي يتوقعه المثبّت. استخدم مجلد `.1` الموجود على الفلاشة بعد هذا التصحيح، أو تحقق من وجود المجلد المطلوب قبل النقل:

```powershell
Test-Path (Join-Path $firstPackage 'deploy/supabase-stack-template/deno-cache')
```

يجب أن تكون النتيجة `True` وأن يظهر عدد ملفات أكبر من صفر. نفّذ الفحص:

```powershell
$denoCachePath = Join-Path $firstPackage 'deploy/supabase-stack-template/deno-cache'
Test-Path -LiteralPath $denoCachePath
(Get-ChildItem -LiteralPath $denoCachePath -Force -Recurse -File | Measure-Object).Count
```

في نسخة `.1` الموجودة حاليًا على الفلاشة أُضيفت نسخة من الكاش إلى المسار الذي يتوقعه المثبّت، دون إعادة بناء الصور أو تنزيلها. انقل هذه النسخة كاملة إذا نسخت الحزمة إلى قرص آخر. سكربت التثبيت سيتحقق تلقائيًا من أرشيفات الصور وملفات الترحيل والبذور قبل استخدامها.

## 2. جهّز Docker على جهاز العميل

1. ثبّت Docker Desktop وشغّله في وضع Linux containers.
2. تأكد أن Docker Compose إصدار `2.24.4` أو أحدث وأن محرك Docker يعمل:

   ```powershell
   docker info
   docker compose version
   ```

3. يجب أن يكون الجهاز تثبيتًا جديدًا. إذا كان هذا المسار موجودًا وفيه ملفات، لا تحذفها ولا تعاود التثبيت فوقها:

   ```powershell
   Get-ChildItem "$env:ProgramData\VortexERP\data" -Force -ErrorAction SilentlyContinue
   ```

## 3. ثبّت الحزمة الكاملة `.1`

شغّل المثبّت من PowerShell بصلاحية تسمح له بإنشاء بيانات تحت `C:\ProgramData`:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File (Join-Path $firstPackage 'deploy/install-new-customer.ps1') `
  -ReleaseTag '2026.12.16.1'
```

أثناء التثبيت:

1. راجع مطالبة تهيئة قاعدة العميل الجديدة واكتب `yes` بعد التأكد.
2. راجع مطالبة بذور النظام ومسؤولي المنصة. عند الموافقة، اكتب العبارة التي يعرضها السكربت حرفيًا: `APPLY VORTEX CUSTOMER SYSTEM SEEDS AND PLATFORM ADMINS`.
3. أدخل بريد المالك واسمه وكلمة مرور من 16 حرفًا على الأقل.
4. احتفظ بملف بيانات دخول مسؤولي المنصة الموجود في `%ProgramData%\VortexERP\data\platform-admin-credentials.txt` بطريقة آمنة، وغيّر كلمات المرور بعد أول دخول.

لا يحتاج هذا التثبيت إلى Git أو Node.js أو `npm` على جهاز العميل. تُحمّل الصور من ملفات الحزمة محليًا؛ لا تشغّل `docker pull` أو `docker compose build`.

بعد اكتمال التثبيت، افتح `http://localhost:3000` وسجّل الدخول بحساب المالك. لا تنتقل إلى الخطوة التالية إذا لم تصبح خدمات Supabase والتطبيق سليمة.

## 4. راجع ترحيلي `.2`

افتح هذين الملفين من الحزمة الثانية قبل تطبيق التحديث:

```text
supabase/migrations/20261223000001_financial_integrity_rls_and_ledger_guards.sql
supabase/migrations/20261223000002_hr_payroll_accounts_backfill.sql
```

تحتوي `.1` على 98 ترحيلًا، وتحتوي `.2` على 100. لذلك المتوقع بعد التثبيت الجديد أن يعرض التحديث هذين الترحيلين فقط كترحيلات معلقة. إذا ظهرت أسماء أخرى، أوقف التحديث وأرسل القائمة للمراجعة.

## 5. خذ النسخة الاحتياطية وطبّق تحديث `.2`

شغّل سكربت التحديث الموجود داخل الحزمة الثانية. يستخدم التثبيت الافتراضي نفسه ويأخذ نسخة احتياطية من قاعدة البيانات وStorage قبل تطبيق الترحيلات:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File (Join-Path $updatePackage 'deploy/update-customer-images.ps1') `
  -ReleaseTag '2026.12.16.2' `
  -InstallDirectory (Join-Path $env:ProgramData 'VortexERP') `
  -ApplyMigrations
```

تأكد من نجاح النسخة الاحتياطية ومن أن قائمة الترحيلات المعلقة تحتوي الاسمين المتوقعين فقط. اكتب `yes` عندما يطلب السكربت التأكيد. بعدها يطبق الترحيلات، يشغّل صور الواجهة والباكند الجديدة، ويحدّث عامل النسخ إذا كان يعمل في التثبيت.

إذا فشلت النسخة الاحتياطية، أو ظهرت ترحيلات غير متوقعة، أو لم تصبح الخدمات سليمة، أوقف التنفيذ واحتفظ بمجلد البيانات والنسخة الاحتياطية كما هي. لا تحذف volumes أو مجلد `C:\ProgramData\VortexERP\data` ولا تعاود التثبيت الأول.

## 6. تحقق من اكتمال التحديث

```powershell
$installRoot = Join-Path $env:ProgramData 'VortexERP'
$appEnv = Join-Path $installRoot 'deploy/.env.local-production'
$appCompose = Join-Path $installRoot 'deploy/compose.customer.yaml'

Select-String -LiteralPath $appEnv -Pattern '^VORTEX_RELEASE='
docker compose --project-name vortex-erp --env-file $appEnv -f $appCompose ps
```

تأكد أن `VORTEX_RELEASE=2026.12.16.2` وأن خدمات التطبيق سليمة، ثم افتح `http://localhost:3000` وتحقق من تسجيل الدخول والوظائف التي حدّثتها.

## تذكيرات مهمة

- لا تشغّل `install-new-customer.ps1` على قاعدة سبق تثبيتها؛ التثبيت الأول مخصص لمجلد بيانات فارغ.
- لا تشغّل `update.bat` لهذه الحزمة إذا كانت فيها ترحيلات معلقة؛ استخدم أمر PowerShell أعلاه مع `-ApplyMigrations` حتى ينفذ النسخ الاحتياطي ومراجعة الترحيلات.
- لا تحذف صور `.1` أو ملفاتها من الفلاشة قبل نجاح التثبيت والتحديث والتحقق.
- لا تستخدم `docker system prune` أو تحذف Docker volumes؛ الصور القديمة والبيانات والنسخ الاحتياطية مطلوبة للاسترداد.
- هذه الحزم لا تحمل قاعدة بيانات جاهزة؛ هي تنشئ قاعدة جديدة للعميل وتطبق عليها المخطط والبذور.
