# تأسيس Supabase المحلي

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## تأسيس Supabase المحلي على جهاز التطوير

استخدم هذا التسلسل مرة واحدة على جهاز تطوير جديد. لا تنفذ bootstrap فوق إعداد قائم أو قاعدة فيها بيانات.

### تهيئة البيئة والتحقق من Compose

```powershell
npm run db:selfhosted:bootstrap:local
npm run db:selfhosted:protect:local

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml config --quiet

docker compose --project-name vortex-erp --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml config --quiet
```

إذا قال bootstrap إن ملفًا موجودًا، توقف ولا تحذفه. الإعدادات الخاصة بالجهاز لا تُستبدل بقيم من جهاز آخر.

### تنزيل صور Supabase وتشغيلها أول مرة

هذا الجزء يحتاج اتصال إنترنت لتنزيل الصور غير الموجودة محليًا. لا تعِد `pull` عندما تكون الصور المطلوبة موجودة وتريد العمل دون إنترنت.

```powershell
$supabaseComposeArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)

docker compose @supabaseComposeArgs pull
if ($LASTEXITCODE -ne 0) { throw 'فشل تنزيل صورة أو أكثر من صور Supabase.' }

docker compose @supabaseComposeArgs up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'لم تصل كل خدمات Supabase إلى الحالة السليمة.' }

docker compose @supabaseComposeArgs ps
```

### ترحيل قاعدة جديدة فارغة

```powershell
npm run db:selfhosted:push:local
```

يعرض المشغّل المعاينة ويتحقق من أن الهدف هو PostgreSQL المحلي على `127.0.0.1:5433`. وافق فقط إذا كان سجل القاعدة فارغًا أو بادئة سليمة من الترحيلات المتاحة. يطبق الترحيلات والبذور الأساسية. لا يستخدم هذا الأمر لمسح قاعدة قائمة.

إنشاء مالك النظام الأول إجراء مستقل:

```powershell
npm run db:selfhosted:owner:local
```

لا يعيد هذا الأمر بناء الصور أو تغيير سجل الترحيلات.
