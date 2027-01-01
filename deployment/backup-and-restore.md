# النسخ الاحتياطي والاستعادة

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## إجراءات النسخ والاستعادة

### نسخة قاعدة Docker المحلية وStorage

```powershell
npm run db:backup
```

المجلد الافتراضي تحت `%USERPROFILE%\MarketHubBackups`. يحتوي قاعدة البيانات وملفات Storage وملفات إعداد حساسة؛ خزّنه في موقع آمن ومشفّر. لتحديد موقع آخر:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File scripts/backup/backup-local-production.ps1 `
  -DestinationRoot 'D:\VortexERP-Backups'
```

هذا النسخ الاحتياطي محلي فقط ولا ينسخ Supabase Cloud. تحقق من وجود ملفات الحزمة وmanifest قبل أي تغيير في قاعدة البيانات.

لا تستعد نسخة فوق الإنتاج مباشرة. جرّب استعادتها إلى قاعدة staging متوافقة، ثم افحص عدد السجلات والمخطط قبل اعتماد خطة الاستعادة.

### عامل النسخ الاحتياطي داخل Docker

الخدمة اختيارية وتعمل عبر Compose profile اسمه `backup`. صورة العامل ضمن صور التطبيق المصدرة. في البيئة المحلية:

```powershell
$appComposeArgs = @(
  '--project-name', 'vortex-erp',
  '--env-file', 'deploy/.env.local-production',
  '-f', 'deploy/compose.production.yaml',
  '-f', 'deploy/compose.local-production.override.yaml'
)

docker compose @appComposeArgs --profile backup up -d --no-deps --pull never --wait backup-worker
docker compose @appComposeArgs --profile backup ps backup-worker
```

إعدادات الجدولة والوجهة داخل التطبيق. لا تبدأ العامل في جهاز العميل قبل إعداد الوجهة والأسرار المطلوبة. تحديث العميل يحدّث العامل إذا كان يعمل مسبقًا.
