# تشغيل عامل النسخ الاحتياطي الخادمي

## الحالة والحدود

عامل `backup-worker` عملية مستقلة عن واجهة الويب وAPI، ويعمل فقط عند تفعيل Compose profile باسم `backup`. ينشئ PostgreSQL custom dump كاملًا لقاعدة واحدة، ويجمع ملفات Storage عبر Storage API، ثم يضمها في حزمة AES-256-GCM. النسخة لا تشمل ملفات `.env` ولا كلمات مرور أدوار PostgreSQL؛ ملف `globals.sql` يحتوي تعريفات الأدوار دون كلمات المرور، لذا تُدار الأسرار وتهيئة الأدوار من إعدادات النشر.

يُنسخ محتوى جميع buckets عبر Storage API باستثناء أجسام ملفات bucket النسخ `tenant-backups` لتجنب إدراج النسخ السابقة داخل النسخة الجديدة. قد تبقى سجلات metadata لهذه الأجسام في dump قاعدة البيانات؛ على إجراء الاستعادة اللاحق مصالحة سجلات هذا bucket قبل إعادة إتاحة Storage. وبما أن النسخ يتم عبر Storage API، فهو يتعامل مع file backend أو S3/MinIO دون قراءة volume الداخلي مباشرة. في الوجهة `storage` تُحفظ الحزمة داخل bucket النسخ؛ أما `filesystem` فتكتب الحزمة في المسار المضبوط على المضيف؛ و`both` يتطلب نجاح الوجهتين والتحقق منهما.

**هذا عامل جديد غير مُشغّل على أي بيئة بعد.** مجدول المتصفح والتصدير القديم معطلان في الواجهة. لا تعتبر النظام محميًا بنسخ تلقائي حتى تجهز الأسرار، وتطبق ترحيل إغلاق RPC القديم، وتشغّل العامل وتتحقق من استعادة تجريبية.

## الإعداد

أضف المتغيرات التالية إلى `deploy/.env.local-production` محليًا، ولا تضع قيم الأسرار في Git:

```dotenv
BACKUP_DATABASE_URL=
BACKUP_ENCRYPTION_KEY_BASE64=<base64-of-32-random-bytes>
BACKUP_HOST_PATH=./backups
BACKUP_DESTINATION=both
BACKUP_STORAGE_BUCKET=tenant-backups
BACKUP_STORAGE_PREFIX=system/
BACKUP_FREQUENCY=daily
BACKUP_EXECUTION_TIME=00:00
BACKUP_TIMEZONE=Asia/Aden
BACKUP_WEEKLY_DAY=0
BACKUP_RETENTION_COUNT=all
```

إذا تُرك `BACKUP_DATABASE_URL` فارغًا يستخدم العامل `SERVER_DATABASE_URL`. إعداد التطبيق والباك اند وعامل النسخ محفوظ في `deploy/.env.local-production`.

ولّد مفتاحًا مستقلًا واحفظ نسخة منه في مدير أسرار خارج الجهاز الذي يستضيف النسخ؛ فقدان المفتاح يمنع فك الحزم:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes)
```

`BACKUP_DATABASE_URL` يجب أن يصل إلى قاعدة البيانات مباشرة (لا عبر متصفح أو PostgREST)، وبصلاحيات كافية لتصدير كل المخططات والبيانات وRLS والـlarge objects وتعريفات الأدوار. استخدم حسابًا إداريًا مخصصًا محميًا لهذا العامل فقط، واختبر `pg_dump` و`pg_dumpall --globals-only --no-role-passwords` به قبل التشغيل؛ لا تستخدم اتصال تطبيق محدودًا إذا تعذر عليه قراءة كل الكائنات. لا تحفظ كلمات مرور الأدوار في الأرشيف. يُخزن المفتاح والاتصال في ملف البيئة الخاص غير المتعقب، ولا ينسخ العامل ملفات البيئة إلى الأرشيف.

إذا كان مضيف Docker Linux، اضبط ملكية `BACKUP_HOST_PATH` لتسمح لمستخدم الحاوية `node` (UID 1000) بالكتابة. لا تستخدم مسارًا داخل مجلد Git للنسخ التشغيلي.

## التشغيل والتحقق

بعد تجهيز الأسرار وتطبيق migrations على البيئة المقصودة:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup up -d --build backup-worker
```

افحص الحالة والسجل:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup ps backup-worker

docker logs --tail 100 vortex-erp-backup-worker
```

ملفات المضيف الافتراضية تحت `deploy/backups`، إلا إذا ضُبط `BACKUP_HOST_PATH`. تحتوي على `.vortexbak` مشفر، sidecar JSON، وسجل `backup-worker.jsonl`. سجل حالة worker وheartbeat محفوظان هناك أيضًا. سجل `public.backup_logs` يسجل بداية/نجاح/فشل التشغيل عندما تتوفر قاعدة البيانات؛ سجل JSONL يبقى بديلًا عند انقطاعها.

العامل يختبر `pg_dump --version` (يتطلب PostgreSQL 17)، ويفحص الأرشيف عبر `pg_restore --list` و`tar -tzf`، ويحسب SHA-256. بعد الرفع يعيد قراءة كل object من Storage ويتحقق من حجمه وSHA-256 قبل إعلان النجاح. يستخدم advisory lock في PostgreSQL لمنع تشغيل عاملين بالتوازي. الجدولة تستخدم `BACKUP_TIMEZONE` والوقت المحدد؛ `twice_daily` يعني الوقت المحدد ثم بعد 12 ساعة، و`weekly` يستخدم `BACKUP_WEEKLY_DAY` حيث الأحد 0 والسبت 6.

## الاستعادة

لا تستعد فوق قاعدة إنتاج مباشرة. الحزمة مشفرة، وبناء العامل الحالي لا يتضمن واجهة فك/استعادة؛ لذلك يلزم أولًا فك الحزمة بمفتاحها، والتحقق من `package_sha256`، واستخراج `database.dump` و`globals.sql` و`storage.tar.gz`، ثم تجربة `pg_restore` على قاعدة staging مطابقة لإصدار PostgreSQL وتهيئة أدوارها. استعادة PostgreSQL لا تنفذ migrations الخاصة بالتطبيق؛ يجب تطبيق migrations المناسبة كخطوة نشر منفصلة والتحقق من الإصدار قبل التحويل.

دعم `BACKUP_RETENTION_COUNT` يحذف الأقدم من ملفات الحزم في وجهة الملفات وbucket النسخ. قيمة `all` لا تحذف نسخًا. لا تُحذف يدويًا بيانات Supabase أو volume قاعدة البيانات كجزء من اختبار النسخ.

## حالة التحقق الفعلية

في بيئة Docker المحلية نفذت نسختان فعليتان بحجمين 314658 و314867 بايت. تطابق SHA-256 في manifest مع أحدث ملف فعليًا، وسجلت قاعدة البيانات سجلين بحالة `success` للمصدر `backup-worker`.

استُعيدت الحزمة إلى قاعدة staging باسم `vortex_restore_staging_20261211`؛ احتوت قاعدة staging على 143 جدولًا ضمن مخطط `public`. هذه المرحلة تستبعد schemas منصة Supabase والـglobals ولا تدعي أنها استعادة كاملة لكل البنية التحتية.

## مركز النسخ في الإعدادات (طبقة التحكم)

بعد تطبيق `supabase/migrations/20261215000001_backup_control_plane.sql` تتحكم صفحة **الإعدادات ← النسخ الاحتياطي** (`/settings?section=backup`) بالعامل دون إعادة تشغيل الحاوية:

- `backup_settings` (صف واحد): الجدولة والتكرار والوقت والمنطقة الزمنية ويوم الأسبوع والاحتفاظ (1–365 أو الكل) والوجهة والتنبيهات. يكتبها المالك فقط، ويقرؤها المالك والمدير. يقرأ العامل هذا الصف كل 10 ثوانٍ ويطبقه على متغيرات البيئة؛ إذا لم يوجد الجدول يعمل بالمتغيرات كما كان.
- `backup_jobs`: طابور طلبات `backup` و`verify` و`delete` عبر `request_backup_job` و`cancel_backup_job` فقط (لا إدراج مباشر). النسخ والفحص للمالك والمدير، والحذف للمالك فقط، ولا يمكن حذف أحدث نسخة ناجحة ولا طلب نسخة محذوفة أو غير مسجلة. يُسمح بطلب نشط واحد لكل نوع/ملف، والطلب العالق عند توقف العامل يُعلَّم فاشلًا عند تشغيله التالي.
- `backup_worker_status`: نبضة العامل كل 10 ثوانٍ مع المرحلة الحالية والإعداد الفعّال والموعد القادم والمساحة الحرة وإصدار `pg_dump`. تعتبر الواجهة العامل متوقفًا بعد 90 ثانية بلا نبضة.

الفحص (`verify`) يقرأ النسخة من الجهاز والسحابة، ويطابق SHA-256، ويفك التشفير، ويفحص `pg_restore --list`، ويسجل النتيجة في metadata السجل. التنزيل يمر عبر API، الذي يقرأ الملف من المجلد المركّب للقراءة فقط ثم من Storage إن لم يجده.

الاستعادة من المتصفح غير موجودة عمدًا. الواجهة تعرض أمر الاستعادة إلى staging فقط:

```bash
docker compose -f deploy/compose.production.yaml --profile backup run --rm backup-worker \
  node dist/backup-worker/restore.js --file "/backups/<file>.vortexbak" --staging-db vortex_restore_staging
```

### تحقق طبقة التحكم (11 ديسمبر 2026)

على PostgreSQL 17.12 محلي مع stubs لـ`auth` وStorage API محاكى:
- طُبق الترحيل مرتين بلا أخطاء.
- صلاحيات RLS وRPC: الكاشير لا يرى شيئًا ولا يطلب؛ المدير ينسخ ويفحص ولا يحذف ولا يكتب الإعدادات؛ المالك يحذف ويحفظ؛ رُفض حذف أحدث نسخة وتكرار الطلب وإلغاء طلب قيد التنفيذ.
- العامل الفعلي: نسخة كاملة إلى الجهاز والسحابة، فحص سلامة ناجح، حذف من الوجهتين، احتفاظ بنسخة واحدة على الوجهتين مع وسم السجلات، واستعادة الحزمة إلى staging.
- لم يُختبر بعد على Supabase الحقيقي.

## اختبارات المطور

من جذر المستودع:

```powershell
npm --prefix backend run test:backup-worker
```

هذه الاختبارات تغطي parsing للإعدادات، وفواصل الجدولة/timezone، واسم الملف. لا تغطي اتصال Postgres/Storage أو استعادة archive؛ تلك تحتاج بيئة staging وأسرارًا محلية.
