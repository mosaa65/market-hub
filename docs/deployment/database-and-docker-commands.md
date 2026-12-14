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

## 3. تثبيت Supabase المحلي لأول مرة

هذا التسلسل لجهاز جديد فقط. لا تعِد bootstrap فوق إعداد أو بيانات موجودة.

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

5. **قاعدة جديدة فارغة فقط:** `npm run db:selfhosted:push:local` مصمم لتأسيس خط أساس محدد، ويتوقف إذا وجد بيانات أو كائنات عامة. لا تستخدمه لتحديث قاعدة موجودة. هذا الغلاف مربوط بإصدارات خط أساس محددة؛ إذا تغيّر محتوى `supabase/migrations/` عن الإصدارات التي يتحقق منها السكربت، أوقف التنفيذ حتى يُحدّث الغلاف ويُختبر، ولا تتجاوز فحوصه ولا تطبق SQL يدويًا.
6. بعد اكتمال الترحيلات والبذور، أنشئ المالك الأول صراحة:

```powershell
npm run db:selfhosted:owner:local
```

**توافق الإصدار الحالي:** غلاف `db:selfhosted:push:local` يتحقق حرفيًا من خط الأساس `001..017`. يحتوي مجلد الترحيلات النشط في هذا المستودع على ترحيلات أمامية بعد `017`؛ لذلك قد يرفض الغلاف إنشاء قاعدة جديدة بهذا الإصدار. لا تحذف ملفات ولا تتجاوز الفحص؛ استخدم ترحيلاً/إصدار تأسيس معتمدًا بعد مواءمة الغلاف مع قائمة الترحيلات الحالية. هذا لا يمنع ترحيل قاعدة قائمة بالطريقة الآمنة في القسم 6.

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

ابنِ حزمة تحديث على جهاز التطوير بعد اعتماد إصدار التطبيق والترحيلات:

```powershell
.\scripts\export-customer-release.ps1 -ReleaseTag 2026.12.14.1
```

يستخدم البناء `npm ci` من ملفات القفل داخل طبقة البناء، ثم يحفظ صور `vortex-erp-frontend` و`vortex-erp-backend` و`vortex-erp-backup-worker` في أرشيف واحد. لا يحمل الأرشيف ملفات البيئة الخاصة أو بيانات قاعدة البيانات أو Storage. للتثبيت الجديد، أضف `-IncludeSupabaseImages`؛ يضم الأرشيف حينها صور Supabase المثبتة وقالب تهيئة نظيفًا.

يحتوي `release.json` على commit المصدر وحالة ملفات العمل وقت البناء، وملف `SHA256.txt` للتحقق من أرشيف الصور بعد النقل.

على جهاز العميل القائم، انقل مجلد الإصدار وشغّل:

```powershell
.\deploy\update-customer-images.ps1 `
  -ReleaseTag 2026.12.14.1 `
  -InstallDirectory 'C:\ProgramData\VortexERP'
```

حدد `InstallDirectory` إلى جذر التثبيت الذي يحتوي `deploy/.env.local-production` و`deploy/supabase-stack/.env`. إذا وجدت ترحيلات جديدة، يتوقف السكربت دون تشغيل الإصدار الجديد. بعد مراجعة الملفات المرفقة، أعد الأمر مع `-ApplyMigrations` ليأخذ نسخة احتياطية، يعرض الترحيلات، ويطلب تأكيدك قبل تطبيقها. صور الإصدار السابق تبقى في Docker لتسهيل الرجوع بتغيير `VORTEX_RELEASE`.

تأسيس عميل جديد من الحزمة الكاملة:

```powershell
.\deploy\install-new-customer.ps1 `
  -ReleaseTag 2026.12.14.1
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
