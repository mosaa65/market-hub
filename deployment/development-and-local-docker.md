# التطوير وبناء التطبيق محليًا

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى فهرس التشغيل](database-and-docker-commands.md).

## تطوير التطبيق من المصدر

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

## بناء وتشغيل تطبيق Docker المحلي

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
