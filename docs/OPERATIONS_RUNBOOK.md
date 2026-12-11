# دليل التشغيل الموحد الشامل (Master Operations Runbook)
## Market Hub / Vortex ERP — التطوير، النشر، قواعد البيانات، وDocker

> **هذا الملف هو المصدر المعتمد والوحيد لكل الأوامر التشغيلية في المشروع.**
> تم توحيد كافة الأوامر من الملفات المفرقة والقديمة وتنظيف البيئة لضمان عدم حدوث أي تشتت أو تعارض.

---

## فهرس المحتويات
1. [نظرة عامة على البيئات والمنافذ](#1-نظرة-عامة-على-البيئات-والمنافذ)
2. [التطوير المحلي السريع (Development)](#2-التطوير-المحلي-السريع-development)
3. [بيئة الإنتاج المحلية الكاملة على Docker (Local Production)](#3-بيئة-الإنتاج-المحلية-الكاملة-على-docker-local-production)
4. [إدارة وتحديث بناء الصور (Docker Build)](#4-إدارة-وتحديث-بناء-الصور-docker-build)
5. [الترحيلات وقواعد البيانات (Migrations)](#5-الترحيلات-وقواعد-البيانات-migrations)
6. [النسخ الاحتياطي والتشغيل الآلي](#6-النسخ-الاحتياطي-والتشغيل-الآلي)
7. [إعادة بناء قاعدة البيانات نظيفة من الصفر (Clean Rebuild)](#7-إعادة-بناء-قاعدة-البيانات-نظيفة-من-الصفر-clean-rebuild)
8. [الربط مع سحابة Supabase Cloud](#8-الربط-مع-سحابة-supabase-cloud)
9. [حل المشاكل الشائعة (Troubleshooting)](#9-حل-المشاكل-الشائعة-troubleshooting)
10. [قرار إزالة Offline ERP والإبقاء على PWA](#10-قرار-إزالة-offline-erp-والإبقاء-على-pwa)
11. [إعادة تصميم التحديث اللحظي والRealtime الموحد](#11-إعادة-تصميم-التحديث-اللحظي-والrealtime-الموحد)

---

## 1. نظرة عامة على البيئات والمنافذ

| الخدمة | البيئة | العنوان / المنفذ | ملف الإعداد (`.env`) | الوصف |
| :--- | :--- | :--- | :--- | :--- |
| **الفرونت إند (تطوير)** | Local Vite | `http://localhost:3000` | `.env` (جذر المشروع) | خادم التطوير مع Live Reload |
| **الفرونت إند (إنتاج)** | Docker Container | `http://localhost:3000` | `deploy/.env.local-production` | حاوية `vortex-erp-premium-app` بنسخة الإنتاج |
| **الباكند (NestJS API)** | Docker Container | `http://localhost:3001` | `deploy/.env.local-production` | خادم NestJS المستقل، منفذ المضيف 3001 والداخلي 3001 |
| **بوابة Supabase Kong** | Docker Container | `http://localhost:8000` | `deploy/supabase-stack/.env` | بوابة API للوصول لـ Auth/REST/Storage محلياً |
| **قاعدة بيانات Postgres** | Docker Container | `127.0.0.1:5433` | `deploy/supabase-stack/.env` | حاوية `vortex-erp-premium-db` (منفذ 5433 منعاً للتعارض مع 5432) |
| **Supabase Studio** | Docker Container | `http://localhost:54323` | `deploy/supabase-stack/.env` | لوحة تحكم قواعد البيانات المرئية (اختياري) |

---

## 2. التطوير المحلي السريع (Development)

تُستخدم هذه الطريقة عند كتابة الأكواد وتعديل الواجهات دون الحاجة لإعادة بناء صور Docker كل مرة.

```powershell
# 1. تثبيت الحزم
npm install

# 2. تشغيل الفرونت إند في وضع التطوير
npm run dev
# التطبيق يعمل على: http://localhost:3000

# 3. تشغيل الباكند في وضع التطوير (في نافذة طرفية مستقلة)
npm run backend:dev
# الباكند يعمل على: http://localhost:3001
```

---

## 3. بيئة الإنتاج المحلية الكاملة على Docker (Local Production)

تشغيل كامل النظام بحاوياته المستقلة (قاعدة البيانات + خدمات Supabase الـ 11 + الباكند + الفرونت إند).

### أ. فحص جاهزية Docker
```powershell
docker info
```

### ب. تشغيل مكدس Supabase المحلي (قاعدة البيانات والخدمات)
```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml up -d
```

### ج. التحقق من حالة خدمات Supabase
```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps
```

### د. إيقاف خدمات Supabase مؤقتاً (مع الحفاظ على البيانات)
```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

---

## 4. إدارة وتحديث بناء الصور (Docker Build) وقواعد الكاش (Offline Policy)

> ⚠️ **تنبيه صارم للحفاظ على الإنترنت والسرعة:**
> - **ممنوع نهائياً** تمرير علم `--no-cache` لأي أمر بناء.
> - **ممنوع نهائياً** تشغيل `docker builder prune -a` أو `docker system prune -a`؛ ذلك يمسح أرشيف npm بالكامل ويجبر Docker على سحب مئات الميجابايت من الإنترنت.
> - **ممنوع نهائياً** حذف فاليومات `nexora_*` أو فاليومات قاعدة بيانات Supabase.
> - استخدم `--pull=false` لتفادي سحب صورة Node الأساسية؛ هذا الخيار لا يمنع `npm ci` من استخدام الإنترنت إذا لم تكن الحزم المطلوبة متوفرة في كاش npm.
> - عند بقاء `package.json` و`package-lock.json` دون تغيير، يعيد Docker استخدام طبقة تثبيت الحزم المخزنة متى كانت موجودة. لا تحذف كاش البناء أو كاش npm.

عند تعديل أي كود في الفرونت إند أو الباكند وتريد تطبيقه على بيئة الإنتاج في Docker:

### أ. بناء صورة الباكند (Backend):
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build --pull=false backend
```

### ب. بناء صورة الفرونت إند (Frontend / App):
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build --pull=false app
```

### ج. بناء الصورتين معاً دفعة واحدة:
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build --pull=false app backend
```

### د. تشغيل التطبيق والباكند بعد البناء فوراً (بدون لمس Supabase):
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml up -d --no-deps app backend
```

---

## 5. الترحيلات وقواعد البيانات (Migrations)

تاريخ المخطط بالكامل موجود في `supabase/migrations/` بالترتيب التسلسلي الزمني.

في قاعدة Docker المحلية، استخدم مشغّل المشروع لتطبيق الترحيلات مباشرةً بحساب قاعدة البيانات الرسمي `supabase_admin`. لا تستخدم `supabase db push --db-url` لهذا المسار: نسخة CLI المستخدمة قد تحوّل الجلسة إلى `postgres` حتى لو كُتب `supabase_admin` في الرابط. المشغّل أدناه يتصل داخل حاوية قاعدة البيانات بـ`psql -U supabase_admin`، ويطبق كل ملف ويسجل إصداره في معاملة واحدة؛ لا يمنح صلاحيات إلى `postgres` ولا يتصل بالسحابة.

### أ. معاينة الترحيلات الجديدة قبل تطبيقها (Dry-Run):

```powershell
npm run db:selfhosted:migrate:admin:local -- -DryRun
```

### ب. تطبيق الترحيلات الجديدة على قاعدة Docker المحلية:

إذا أظهرت المعاينة الملفات المطلوبة، شغّل:

```powershell
npm run db:selfhosted:migrate:admin:local
```

وللتطبيق غير التفاعلي (سكربتات/CI) مع تمرير كل الفحوص الأمنية نفسها:

```powershell
npm run db:selfhosted:migrate:admin:local -- -Yes
```

يتحقق المشغّل من أن الجلسة الفعلية هي `supabase_admin`، ويرفض أرقام الإصدارات المكررة أو سجلًا غير متوافق قبل أي تعديل. لا يحتاج إلى تغيير عضوية الأدوار.

> **ملاحظة توافق Windows PowerShell 5.1:** المشغّل يلتقط `stderr` من `psql` كنصّ عادي (لا كخطأ). سطور `NOTICE` (مثل `schema "supabase_migrations" already exists, skipping`) طبيعية ولا تعني فشلاً، ولا توقف التطبيق. أصلح هذا في `scripts/push-local-admin-migrations.ps1` بعد أن كان `2>&1` مع `$ErrorActionPreference='Stop'` يرمي `NativeCommandError` بعد نجاح الترحيل فعلياً.

### ج. استعراض سجل الترحيلات المطبقة:
```powershell
docker exec vortex-erp-premium-db psql -U postgres -d postgres -c `
  "SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;"
```

---

## 6. النسخ الاحتياطي والتشغيل الآلي

### 6.1 مصطلحات النسخ المتاحة

يوجد مساران منفصلان ولا يجوز خلطهما:

1. **عامل النسخ الخادمي `backup-worker`** — النسخة المعتمدة للنظام، تعمل حاوية مستقلة وتأخذ dump كامل لـPostgreSQL 17 ولقطة Supabase Storage وتكتب حزمًا مشفرة وmanifest وملفات سجل.
2. **أداة تشغيل يدوي `npm run db:backup`** — أداة لبيئة Docker المحلية أو مشغل المشروع، لا تعتبر جدولة المستخدم ولا تستبدل عامل النسخ الخادمي.

### 6.2 إعدادات عامل النسخ

انسخ إعدادات المثال وغيّر القيم في ملف البيئة الخاص غير المتعقب:

```powershell
Copy-Item deploy/app.local-production.env.example deploy/.env.local-production
Copy-Item deploy/.env.backup.example deploy/.env.backup.local
```

لا تنقل ملفات البيئة إلى Git. أدخل القيم الفعلية في `deploy/.env.local-production` أو دمج إعداد backup فيه، ولا تضف أسرارًا في ملفات المثال.

الإعدادات الأساسية:

```dotenv
BACKUP_DATABASE_URL=postgresql://backup_user:password@supabase-db:5432/postgres
BACKUP_ENCRYPTION_KEY_BASE64=32-byte-base64-key
BACKUP_HOST_PATH=./backups
BACKUP_DESTINATION=filesystem
BACKUP_FREQUENCY=daily
BACKUP_EXECUTION_TIME=00:00
BACKUP_TIMEZONE=Asia/Aden
BACKUP_WEEKLY_DAY=0
BACKUP_RETENTION_COUNT=all
BACKUP_RUN_ONCE=false
```

معاني الوجهات:

- `filesystem`: يكتب العامل الحزم في مجلد المضيف المرتبط بـ `/var/lib/vortex-backups`.
- `storage`: يرفع العامل الحزمة إلى bucket `tenant-backups` في Supabase Storage.
- `both`: يتطلب نجاح المجلد وStorage معًا قبل تسجيل النسخة كنَجاح.

المجلد الافتراضي المحلي هو `deploy/backups`. الحاوية تنشئ التسلسل والـheartbeat والسجل والنسخ داخل هذا المسار. لا تحذف مجلدات البيانات أو volumes أو الحزم يدويًا أثناء تشغيل العامل.

### 6.3 بناء الصور المعتمدة

اتبع سياسة الكاش ولا تستخدم `--no-cache` ولا تشغّل `docker system prune` أو `docker builder prune -a`.

بناء صورة العامل فقط:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  build --pull=false backup-worker
```

بناء صورة الباكند التي تعرض حالة النسخ وتنزيل الحزم:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  build --pull=false backend
```

بناء صورة الواجهة نفسها:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  build --pull=false app
```

بناء كل الصور اللازمة للنسخة المحلية:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  build --pull=false app backend backup-worker
```

إذا كان فقط العميل يريد تشغيل المشروع دون إعادة التطوير، استخدم الصور المبنية ثم ابدأ الخدمات بدون `build`:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup up -d
```

### 6.4 تشغيل العامل وإعادة تشغيله والتحقق منه

تشغيل العامل أول مرة أو بعد تحديث الصورة:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup up -d --force-recreate backup-worker
```

إعادة تشغيل العامل دون حذف الحزم:

```powershell
docker restart vortex-erp-backup-worker
```

حالة الحاوية:

```powershell
docker ps -a --filter name=vortex-erp-backup-worker
docker inspect vortex-erp-backup-worker --format '{{.State.Status}}|restart={{.RestartCount}}|exit={{.State.ExitCode}}'
```

نتيجة سليمة: الحالة `running`، عدد restart صفرًا بعد الإصلاح، وexit code صفر.

سجل العامل:

```powershell
docker logs --tail 100 vortex-erp-backup-worker
```

فحص heartbeat داخليًا:

```powershell
docker exec vortex-erp-backup-worker sh -lc 'cat /var/lib/vortex-backups/.backup-worker-health.json'
```

فحص الحزم على المضيف:

```powershell
Get-ChildItem deploy/backups -Filter 'VortexERP - Backup - *.vortexbak' |
  Sort-Object LastWriteTime -Descending |
  Select-Object Name,Length,LastWriteTime
```

لا تعد الحاوية عاملة لأن اسمها موجود فقط؛ العامل سليم فقط إذا كان healthcheck/heartbeat يتجدّد بانتظام ولا يظهر في السجل خطأ config أو bind mount.

### 6.5 تشغيل نسخة واحدة واختبارها

نسخة واحدة إلى `filesystem` للاختبار:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup run --rm `
  -e BACKUP_DESTINATION=filesystem `
  -e BACKUP_RUN_ONCE=true `
  backup-worker
```

بعد نجاحه، تحقق من:

- ظهور حزمة بصيغة `VortexERP - Backup - YYYY-MM-DD - HH-MM-SS-AM-or-PM-UTC - 000000.vortexbak`.
- ظهور ملف `*.manifest.json` بجانب الحزمة.
- تطابق SHA-256 بين manifest والحزمة على المضيف.
- وجود سجل `success` في جدول `public.backup_logs` للمصدر `backup-worker`.

لا تشغّل النسخة الواحدة دوريًا؛ هي اختبار تشغيل فقط. الجدولة الفعلية تدار داخل العامل.

### 6.6 تنزيل نسخة من المتصفح

واجهة الإعدادات تعرض سجلات النسخ الناجحة وزر تنزيل لكل حزمة. التنزيل يمر عبر الباكند عبر endpoint محمي ويعود الملف من مجلد حاوية العامل للمتصفح.

الشروط:

- المستخدم `owner` أو `manager` أو `platform_admin`.
- backend محدث ويقرأ `/var/lib/vortex-backups` بوضع read-only.
- الحزمة موجودة في مجلد المضيف.

حتى لا تتمكن واجهة المتصفح من قراءة مسارات جهاز أو حاوية خادم مباشرة، لا يستخدم التنزيل رابطًا مفتوحًا إلى Docker؛ الباكند يقرأ ويصدر الملف بعد المصادقة.

### 6.7 استعادة staging فقط

الاستعادة الحية لا تُنفّذ من واجهة التطبيق حاليًا، ولا يُسمح لها بمسح إنتاج الافتراض الافتراضي.

اختبار حزمة staging:

```powershell
npm --prefix backend run test:backup-worker
```

ثم استخدم أداة الاستعادة staging داخل عامل النسخ بعد تجهيز اسم قاعدة staging واتصال حساب الأدمن المنفصل. استبعاد schemas Supabase النظامية والـglobals هو اختبار مخطط/بيانات التطبيق فقط؛ الاستعادة الكاملة للبنية التحتية تحتاج مراجعة صلاحيات `supabase_admin` مستقلة ولا تُنفذ بمفتاح المستخدم العادي.

### 6.8 النسخ اليدوي القديم

```powershell
npm run db:backup
```

هذا يبقى أداة تشغيليّة للـlocal Docker ونسخ Dump/Storage/بيئة المضيف. لا يمثل النسخ التلقائي داخل العامل ولا يستخدم اسم النسخة الجديد أو واجهة التنزيل.

---

## 7. إعادة بناء قاعدة البيانات نظيفة من الصفر (Clean Rebuild)

> ⚠️ **تحذير:** هذا الإجراء جذري يحذف جميع العمليات والفواتير والحركات، ويعيد بناء قاعدة نظيفة تماماً من الصفر مع تطبيق كافة الترحيلات (46) وكل بذور النظام (15) ومسؤولي المنصة وكتالوج المنتجات بدون أي فواتير وهمية.

### تشغيل إعادة البناء الجذرية:
```powershell
$env:CONFIRM_REBUILD = "REBUILD DATABASE"
npm run db:rebuild
```

*(إذا أردت تخطي أخذ نسخة احتياطية سريعة قبل المسح، أضف `$env:SKIP_BACKUP="1"` قبل الأمر).*

### إنشاء حساب المالك الأول (Store Owner):
بعد اكتمال بناء القاعدة النظيفة، أنشئ حسابك الرئيسي:
```powershell
npm run db:selfhosted:owner:local
```
*(أدخل بريدك، اسمك، وكلمة مرور قوية لا تقل عن 16 خانة).*

---

## 8. الربط مع سحابة Supabase Cloud

إذا كنت تريد دفع الترحيلات إلى مشروع Supabase السحابي الخارجي:

```powershell
# دفع الترحيلات المعتمدة للمشروع السحابي المرتبط في .env
npm run db:cloud:push
```

---

## 9. حل المشاكل الشائعة (Troubleshooting)

### مشكلة "تعذر الاتصال بالخادم" في نقطة البيع أو شاشات النظام:
1. تأكد من أن حاوية الباكند تعمل ومنشورة على المنفذ 3001:
   ```powershell
   docker ps --filter name=vortex-erp-backend
   ```
2. تحقق من فحص الصحة للباكند:
   ```powershell
   Invoke-WebRequest http://localhost:3001/api/health
   # النتيجة السليمة: status: ok, database: connected
   ```
3. إذا كانت الحاوية متوقفة، أعد تشغيلها:
   ```powershell
   docker compose --env-file deploy/.env.local-production `
     -f deploy/compose.production.yaml `
     -f deploy/compose.local-production.override.yaml up -d backend
   ```

### مشكلة توقف Docker Desktop فجأة:
```powershell
Start-Service com.docker.service
Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe"
```

---

## 10. قرار إزالة Offline ERP والإبقاء على PWA

تم اعتماد قرار توثيقي منفصل لحذف ميزة Offline ERP وعدم الخلط بينها وبين PWA والتثبيت أو كاش Docker.

- الخطة المعتمدة والتفصيلية: [خطة حذف Offline وإبقاء PWA](plans/OFFLINE_PWA_REMOVAL_PLAN.md)
- النظام يعمل داخليًا على Docker وSupabase وNestJS عند توفر الشبكة المحلية، ولا يعتمد على نت خارجي لتشغيل الخوادم المحلية.
- لا تبدأ عملية حذف Offline دون نسخ احتياطي ومراجعة استعمالات `sync_apply_operation` وحقول الطابور.
- لا تمسح PWA أو manifest أو Docker cache policy في مرحلة حذف Offline؛ هذه آليات منفصلة.
- عند انقطاع الشبكة المحلية، يعرض النظام خطأ اتصال ويمنع الحفظ؛ لا يُستخدم localStorage كطابور أعمال أو كبديل قاعدة البيانات.

هذه الخطة توثيق فقط في الوقت الحالي؛ لا تنفذها إلا بأمر تنفيذ مستقل وموافقة دقيقة لكل مرحلة.

---

## 11. إعادة تصميم التحديث اللحظي والRealtime الموحد

تم توثيق الخطة المعمارية الكاملة للتحديث اللحظي في:

- [خطة إعادة تصميم Realtime والكاش الموحد](plans/UNIFIED_REALTIME_REDESIGN_PLAN.md)

النطاق المعتمد: مدير اشتراكات مركزي، typed query keys، RLS وpublication audit، reconciliation عند reconnect، فصل PWA وOffline ERP، واختبارات live وe2e وperformance.

لا يبدأ التنفيذ قبل موافقة منفصلة لكل مرحلة. لا تعتبر أي migration قديمة مرجعًا للتعديل؛ تُستخدم migrations جديدة فقط مع backup وdry-run واختبار Docker ثم السحابة.

---
*آخر تحديث: نوفمبر 2026 — الدليل الشامل المعتمد لمشروع Market Hub*

#### تحذير مشكلة تكرار تشغيل وإطفاء العامل

إذا ظهر السجل التالي:

```text
EPERM: operation not permitted, chmod '/var/lib/vortex-backups'
```

فالسبب هو صورة قديمة أو نسق تشغيل قديم يحاول تغيير صلاحيات bind mount في Docker Desktop على Windows. لا تحذف الحزم ولا تمسح volumes. راجع المصدر أولًا؛ في الإصدار الصحيح العامل ينشئ المجلد ولا ينفذ `chmod` على mount نفسه.

الإصلاح المعتمد:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  build --pull=false backup-worker

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml `
  --profile backup up -d --force-recreate backup-worker
```

يجب أن يكون mount العامل قابلًا للكتابة، وmount الباكند للقراءة فقط:

```yaml
# backup-worker
- ${BACKUP_HOST_PATH:-./backups}:/var/lib/vortex-backups

# backend
- ${BACKUP_HOST_PATH:-./backups}:/var/lib/vortex-backups:ro
```

نتيجة الإصلاح: حالة الحاوية `running`، restart count لا يتكرر، وheartbeat يتجدّد داخل `/var/lib/vortex-backups`.

---

## ملاحظات حول أذونات حالة النسخ الاحتياطي

تعتمد واجهة حالة النسخ والتنزيل على `public.has_role(user_id, owner/manager)` من قاعدة البيانات، مع السماح بـ`is_platform_superadmin`. لا تعتمد على وجود role claim في JWT وحده؛ أدوار المتجر مخزنة في `public.user_roles`.
