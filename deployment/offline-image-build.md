# بناء صور التطبيق دون إنترنت

يوثق هذا الإجراء بناء صور Vortex الثلاث محليًا وإعادة تشغيل خدمات التطبيق من الصور الموجودة محليًا، باستخدام PowerShell من جذر المشروع. لا يبني صور Supabase ولا يغيّر قاعدة البيانات أو مجلدات البيانات.

## المتطلبات

- تشغيل Docker Desktop ومكدس Supabase المحلي، مع وجود شبكة Docker المسماة `supabase_default`.
- وجود ملف `deploy/.env.local-production` صالح.
- تخزين صورة Node الأساسية وطبقات البناء والاعتماديات في Docker محليًا. بناء عامل النسخ يستخدم طبقات تثبيت نظام أيضًا؛ إذا لم تكن طبقات مطلوبة متاحة، فسيفشل البناء دون اتصال.
- افصل اتصال الإنترنت قبل البناء لضمان عدم محاولة تنزيل صور أو حزم. خيار `--network` غير مدعوم في `docker compose build` المستخدم هنا؛ لا تضفه إلى الأمر.

## بناء الصور وتشغيلها

لا تمسح كاش Docker ولا تستخدم `--no-cache` أو أوامر prune. `--pull=false` يمنع سحب صور الأساس، والبناء يعيد استخدام الكاش المحلي. إذا كانت صورة الأساس غير موجودة، فسيفشل البناء بدل سحبها.

```powershell
$ErrorActionPreference = 'Stop'

$composeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

docker compose @composeArgs --profile backup build --pull=false app backend backup-worker
if ($LASTEXITCODE -ne 0) { throw 'فشل البناء؛ لا تكمل إلى تشغيل الصور الجديدة.' }

docker compose @composeArgs --profile backup up -d --no-build --pull never --wait app backend backup-worker
if ($LASTEXITCODE -ne 0) { throw 'فشل تشغيل الحاويات أو انتظار جاهزيتها.' }

docker compose @composeArgs --profile backup ps
```

يشغّل هذا الإجراء الواجهة والباكند وعامل النسخ الاحتياطي وينتظر فحوصات صحتها. إذا فشل البناء، لا تنفذ خطوة `up`: تبقى الصور والحاويات الحالية كما هي. بعد نجاح البناء، `--no-build` و`--pull never` يجعلان Compose يستخدم الصور المحلية فقط.

## الحدود

- لا يطبق هذا الإجراء migrations ولا يشغّل `supabase db push`، ولا يحدّث صور أو حاويات Supabase.
- أمر `npm run update:customer:local` ليس بديلًا لهذا الإجراء عند العمل دون إنترنت؛ فهو ينفذ `git pull` قبل البناء.
- إذا فشل البناء بسبب طبقة أو اعتماد مفقود، لا يمكن إكمال بناء الصور المطلوبة دون توفير تلك المتطلبات محليًا. لا تعِد المحاولة مع اتصال الإنترنت إذا كان المطلوب منع التنزيلات.