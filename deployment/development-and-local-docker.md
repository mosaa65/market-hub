# التطوير وبناء التطبيق محليًا

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## تطوير التطبيق من المصدر

```powershell
npm ci
npm run dev
```

تشغيل الباكند أثناء التطوير:

```powershell
npm run backend:dev
```

بناء كل جزء من المصدر:

```powershell
npm run lint
npm run build
npm run backend:build
```

| الجزء | الأمر | الناتج |
| --- | --- | --- |
| الواجهة | `npm run build` | مخرجات Vite في `.output/` |
| الباكند | `npm run backend:build` | مخرجات NestJS في `backend/dist/` |
| فحص المشروع | `npm run lint` | فحوص ESLint وقواعد المشروع |

هذه الأوامر تبني مخرجات محلية ولا تبني صور Docker ولا تطبق ترحيلات قاعدة البيانات. أوامر `npm run` تستدعي السكربتات المقابلة في `package.json`.

ملفات البيئة منفصلة حسب الهدف:

- `.env` لتطوير الواجهة واتصال المشروع السحابي.
- `backend/.env` لإعداد الباكند أثناء التطوير.
- `deploy/.env.local-production` لتطبيق الإنتاج المحلي داخل Docker.
- `deploy/supabase-stack/.env` لمكدس Supabase المحلي.

لا تنسخ ملفات الأسرار بين الأجهزة أو الأهداف. قيم `VITE_*` تصل إلى المتصفح ولا تضع فيها أسرار الخادم.

## بناء وتشغيل تطبيق Docker المحلي

### بناء صورة واحدة

```powershell
$appComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

# الواجهة
docker compose @appComposeArgs build --pull=false app

# الباكند
docker compose @appComposeArgs build --pull=false backend

# عامل النسخ الاحتياطي، وهو ضمن profile اختياري
docker compose @appComposeArgs --profile backup build --pull=false backup-worker
```

### الأمر اليومي لبناء التطبيق وتحديث Docker

غيّر رقم الإصدار فقط إلى SemVer جديد في كل إصدار. الأمر يحدّث مصدر الفرع الحالي بـ`git pull --ff-only` بعد التأكد من نظافة مجلد العمل، ويبني صور الواجهة والباكند والعامل مع `--pull=false`، ويعاين ترحيلات قاعدة Docker. عند وجود ترحيلات، ينشئ نسخة احتياطية كاملة ويطلب التأكيد بالأسهم وEnter قبل التطبيق، ثم يعيد إنشاء خدمات التطبيق السليمة. إذا كان عامل النسخ يعمل قبل التحديث، يعيد إنشاءه أيضًا. بعد نجاح الفحوص يحذف وسوم صور الإصدار السابق واحدةً واحدة إذا لم تعد مرتبطة بحاوية. صور Supabase وقاعدة بياناتها لا تدخل في هذا التحديث.

```powershell
npm run update:local:docker -- -Version 1.0.1-dev.1
```

`1.0.0` هو خط البداية المقترح للمشروع. استخدم لاحقة مثل `-dev.1` لإصدارات اختبار Docker المحلية؛ حزمة العميل المنشورة تستخدم رقمًا مستقرًا مثل `1.0.1`. يحفظ الأمر `VORTEX_RELEASE` في `deploy/.env.local-production` بعد تشغيل الخدمات واجتياز فحوص الصحة.

### تشغيل الخدمات بعد البناء

لبناء الصور فقط ثم تشغيل الواجهة والباكند والعامل يدويًا:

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

`--pull=false` يمنع طلب تحديث صور الأساس؛ إذا لم تكن صورة أساس مطلوبة موجودة محليًا، قد يجلب Docker الصورة اللازمة لإكمال البناء. و`--pull never` يمنع Compose من سحب صورة خدمة عند تشغيلها. لا تمسح الكاش عند فشل البناء؛ وفّر الاعتماد الناقص ثم أعد المحاولة.

هذا المسار يبني صور التطبيق فقط؛ لا يوقف مكدس Supabase ولا يهيئ قاعدة جديدة.
