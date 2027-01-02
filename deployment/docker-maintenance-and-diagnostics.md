# صيانة Docker والتشخيص

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## كاش Docker والبيانات الدائمة

- تبقى صور Docker وكاش البناء منفصلة عن مجلد PostgreSQL وStorage. الصور لا تحتوي بيانات العميل.
- لا تستخدم `docker builder prune -a` أو `docker system prune -a` أو `--no-cache` في البناء المعتاد؛ هذه الأوامر تحذف كاشًا قد يتطلب تنزيله من جديد.
- لا تستخدم `docker volume prune` أو `docker compose down -v` لصيانة التطبيق.
- على جهاز التطوير تحفظ البيانات تحت `deploy/supabase-stack/volumes`. تثبيت العميل الجديد يستخدم `%ProgramData%\VortexERP\data`. لا تنقل هذه المسارات ضمن TAR الصور.
- صور Supabase مثبتة بإصداراتها في ملفات Compose. لا تحدّثها ضمن تحديث التطبيق؛ حدّثها بإجراء مستقل بعد مراجعة إصدارها وحاجتها.
- سجّل إصدار التطبيق من `release.json` والوسوم في Docker. وجود صورة محلية لا يثبت أنها قيد التشغيل؛ افحص `docker compose ps` ووسم الصورة للحاوية.

## أوامر التشخيص الأساسية

عرّف مسارات Compose في جلسة PowerShell من جذر المستودع قبل أوامر التشخيص:

```powershell
$supabaseComposeArgs = @(
  '--project-name', 'supabase',
  '--env-file', 'deploy/supabase-stack/.env',
  '-f', 'deploy/supabase-stack/docker-compose.yml',
  '-f', 'deploy/supabase-stack/docker-compose.local-production.override.yaml'
)

$appComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)
```

حالة Supabase:

```powershell
docker compose @supabaseComposeArgs ps
docker compose @supabaseComposeArgs logs --tail 100 db
```

حالة التطبيق:

```powershell
docker compose @appComposeArgs ps
docker compose @appComposeArgs logs --tail 100 app backend
```

إذا اختلفت بيئتان، اجمع لكل واحدة: وسم التطبيق الجاري، آخر migration في السجل، عدد migrations المسجلة، وصحة الخدمات. لا ترسل ملفات `.env` أو dump قاعدة البيانات إلى سجل دعم عام.
