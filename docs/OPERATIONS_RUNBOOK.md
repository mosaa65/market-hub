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
6. [النسخ الاحتياطي (Backup)](#6-النسخ-الاحتياطي-backup)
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

## 6. النسخ الاحتياطي (Backup)

يُنشئ نسخة احتياطية مشفرة وصحيحة تشمل قاعدة البيانات (Dump) وملفات Supabase Storage وملفات التكوين.

```powershell
npm run db:backup
```
> تُحفظ النسخ افتراضياً في المسار: `%USERPROFILE%\MarketHubBackups\<تاريخ-ووقت>\`

لتحديد مسار مخصص (مثلاً على قرص خارجي):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup-local-production.ps1 -DestinationRoot "D:\Backups"
```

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
