# النسخ الاحتياطي والاستعادة

شغّل الأوامر من جذر المستودع في PowerShell. [العودة إلى README وأوامر التشغيل](../README.md#operations).

## إجراءات النسخ والاستعادة

### اختيار وجهة USB للنسخ اليدوي

من صفحة النسخ الاحتياطي في Chrome أو Edge، اختر **مجلد أو فلاشة** مرة واحدة. يحفظ التطبيق إذن هذا المجلد في المتصفح نفسه، ثم ينسخ كل حزمة يدوية مكتملة وملف التحقق المرافق إليها. النسخة الأساسية تظل محفوظة عبر عامل Docker؛ إذا كانت الفلاشة غير متاحة، يعرض التطبيق تنبيهًا ويظل بالإمكان تنزيل النسخة أو نسخها بعد إعادة توصيل الفلاشة من سجل النسخ.

هذه الوجهة خاصة بالنسخ اليدوي الذي يبدأ من المتصفح. أما النسخ المجدول على الخادم فيستخدم مسارات Docker المربوطة مسبقًا.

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
