> **مؤرشف — لا تنفذ أوامره.** المرجع الحالي الوحيد هو [دليل قواعد البيانات وDocker والنشر](../../../deployment/database-and-docker-commands.md).

# دليل التشغيل الموحد الشامل (Master Operations Runbook)
## Market Hub / Vortex ERP — التطوير، النشر، قواعد البيانات، وDocker

> هذا الدليل يجمع النظرة العامة وتشغيل عامل النسخ والمهام الخاصة. المرجع المعتمد لاختيار البيئة وتهيئة Supabase وترحيل قواعد البيانات وتحديث وتسليم صور التطبيق هو [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md). عند اختلاف هذه المسارات بين الدليلين، يُتبع المرجع المرتبط وتُصحح هذه النظرة العامة.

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
| **الفرونت إند (إنتاج)** | Docker Container | `http://localhost:3000` | `deploy/.env.local-production` | حاوية `vortex-erp-app` بنسخة الإنتاج |
| **الباكند (NestJS API)** | Docker Container | `http://localhost:3001` | `deploy/.env.local-production` | خادم NestJS المستقل، منفذ المضيف 3001 والداخلي 3001 |
| **بوابة Supabase Kong** | Docker Container | `http://localhost:8000` | `deploy/supabase-stack/.env` | بوابة API للوصول لـ Auth/REST/Storage محلياً |
| **قاعدة بيانات Postgres** | Docker Container | `127.0.0.1:5433` | `deploy/supabase-stack/.env` | حاوية `vortex-erp-premium-db` (منفذ 5433 منعاً للتعارض مع 5432) |
| **Supabase Studio** | Docker Container | `http://localhost:54323` | `deploy/supabase-stack/.env` | لوحة تحكم قواعد البيانات المرئية (اختياري) |

---

## 2. التطوير المحلي السريع (Development)

تُستخدم هذه الطريقة عند كتابة الأكواد وتعديل الواجهات دون الحاجة لإعادة بناء صور Docker كل مرة.

```powershell
# 1. تثبيت الحزم المطابقة لملف القفل
npm ci

# 2. تشغيل الفرونت إند في وضع التطوير
npm run dev
# التطبيق يعمل على: http://localhost:3000

# 3. تشغيل الباكند في وضع التطوير (في نافذة طرفية مستقلة)
npm run backend:dev
# الباكند يعمل على: http://localhost:3001
```

---

## 3. بيئة الإنتاج المحلية الكاملة على Docker (Local Production)

تتكون من مشروع Supabase المحلي، وتطبيق Vortex الذي يشمل صورة الواجهة وصورة Backend، وعامل نسخ احتياطي اختياري. عناوين المنافذ وملفات البيئة موضحة في الجدول أعلاه.

أوامر فحص Docker وتشغيل مكدس Supabase وإيقافه موجودة في [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md). بيانات PostgreSQL وStorage مرتبطة بمجلدات مضيف؛ إيقاف الحاويات لا يعني حذف تلك البيانات.

---

## 4. إدارة وتحديث بناء الصور (Docker Build) وقواعد الكاش (Offline Policy)

يوجد مساران مختلفان: تحديث جهاز تطوير متصل بـGit، وإنشاء حزمة صور جاهزة لجهاز العميل. أوامر كل مسار، وسوم الصور، وتفعيل الحاويات بعد البناء، وسياسة الكاش موضحة في [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md). فتح الموقع أو نجاح `npm run build` لا يعني أن حاوية Docker أُعيد بناؤها.

---

## 5. الترحيلات وقواعد البيانات (Migrations)

ملفات المخطط الأمامية محفوظة في `supabase/migrations/`. يجب معاينة الترحيلات، وتحديد قاعدة البيانات المستهدفة، وأخذ نسخة احتياطية قبل تغيير مخطط قاعدة قائمة. أوامر الفحص والتطبيق والاستعادة، والفصل بين Docker المحلي وSupabase Cloud، موضحة في [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md). لا تستخدم `reset` أو `down -v` على قاعدة تحتوي بيانات مطلوبة.

---

## 6. النسخ الاحتياطي والتشغيل الآلي

### 6.1 مصطلحات النسخ المتاحة

يوجد مساران منفصلان ولا يجوز خلطهما:

1. **عامل النسخ الخادمي `backup-worker`** — النسخة المعتمدة للنظام، تعمل حاوية مستقلة وتأخذ dump كامل لـPostgreSQL 17 ولقطة Supabase Storage وتكتب حزمًا مشفرة وmanifest وملفات سجل.
2. **أداة تشغيل يدوي `npm run db:backup`** — أداة لبيئة Docker المحلية أو مشغل المشروع، لا تعتبر جدولة المستخدم ولا تستبدل عامل النسخ الخادمي.

### 6.2 إعدادات عامل النسخ

انسخ إعدادات المثال وغيّر القيم في ملف البيئة الخاص غير المتعقب. الملف نفسه يستخدمه التطبيق والباك اند وعامل النسخ:

```powershell
Copy-Item deploy/app.local-production.env.example deploy/.env.local-production
```

لا تنقل ملفات البيئة إلى Git. احتفظ بإعدادات التطبيق والباك اند وعامل النسخ في `deploy/.env.local-production`، وإعدادات Supabase في `deploy/supabase-stack/.env`. لا تضع أسرارًا في ملفات الأمثلة.

الإعدادات الأساسية:

```dotenv
BACKUP_DATABASE_URL=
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

عند ترك `BACKUP_DATABASE_URL` فارغًا يستخدم العامل `SERVER_DATABASE_URL` الموجود في الملف نفسه. لا تنشئ ملف بيئة مستقلًا لعامل النسخ.

معاني الوجهات:

- `filesystem`: يكتب العامل الحزم في مجلد المضيف المرتبط بـ `/var/lib/vortex-backups`.
- `storage`: يرفع العامل الحزمة إلى bucket `tenant-backups` في Supabase Storage.
- `both`: يتطلب نجاح المجلد وStorage معًا قبل تسجيل النسخة كنَجاح.

المجلد الافتراضي المحلي هو `deploy/backups`. الحاوية تنشئ التسلسل والـheartbeat والسجل والنسخ داخل هذا المسار. لا تحذف مجلدات البيانات أو volumes أو الحزم يدويًا أثناء تشغيل العامل.

### 6.3 بناء الصور المعتمدة

أوامر بناء وتحديث التطبيق، وسوم الصور، وتسليم الحزمة موجودة في [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md). لا تستخدم `--no-cache` ولا أوامر تنظيف كاش Docker العامة؛ راجع [سياسة كاش Docker](../deployment/docker-cache-policy.md). أوامر تشغيل عامل النسخ وفحصه أدناه تخص العامل وحده.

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

## 7. إعادة بناء قاعدة بيانات تطوير نظيفة من الصفر (Clean Rebuild)

> ⚠️ **تحذير:** هذا الإجراء جذري ويعيد إنشاء قاعدة Docker المحلية من الصفر؛ قد يحذف بياناتها الحالية. لا تستخدمه على قاعدة عميل أو على Supabase Cloud. تحقّق من هدف الاتصال والنسخة الاحتياطية قبل المتابعة.

### تشغيل إعادة البناء الجذرية:
```powershell
$env:CONFIRM_REBUILD = "REBUILD DATABASE"
npm run db:rebuild
```

لا تضف `SKIP_BACKUP=1`؛ اترك خطوة النسخ الاحتياطي المضمنة تعمل.

### إنشاء حساب المالك الأول (Store Owner):
بعد اكتمال بناء القاعدة النظيفة، أنشئ حسابك الرئيسي:
```powershell
npm run db:selfhosted:owner:local
```
*(أدخل بريدك، اسمك، وكلمة مرور قوية لا تقل عن 16 خانة).*

---

## 8. الربط مع سحابة Supabase Cloud

لترحيلات Supabase Cloud، استخدم فقط خطوات السحابة في [مرجع أوامر قاعدة البيانات وDocker](../deployment/database-and-docker-commands.md)، وتأكد من اسم المشروع المستهدف قبل التطبيق.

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

- الخطة المعتمدة والتفصيلية: [خطة حذف Offline وإبقاء PWA](../archive/plans/completed/OFFLINE_PWA_REMOVAL_PLAN.md)
- النظام يعمل داخليًا على Docker وSupabase وNestJS عند توفر الشبكة المحلية، ولا يعتمد على نت خارجي لتشغيل الخوادم المحلية.
- لا تبدأ عملية حذف Offline دون نسخ احتياطي ومراجعة استعمالات `sync_apply_operation` وحقول الطابور.
- لا تمسح PWA أو manifest أو Docker cache policy في مرحلة حذف Offline؛ هذه آليات منفصلة.
- عند انقطاع الشبكة المحلية، يعرض النظام خطأ اتصال ويمنع الحفظ؛ لا يُستخدم localStorage كطابور أعمال أو كبديل قاعدة البيانات.

هذه الخطة توثيق فقط في الوقت الحالي؛ لا تنفذها إلا بأمر تنفيذ مستقل وموافقة دقيقة لكل مرحلة.

---

## 11. إعادة تصميم التحديث اللحظي والRealtime الموحد

تم توثيق الخطة المعمارية الكاملة للتحديث اللحظي في:

- [خطة إعادة تصميم Realtime والكاش الموحد](../plans/UNIFIED_REALTIME_REDESIGN_PLAN.md)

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
