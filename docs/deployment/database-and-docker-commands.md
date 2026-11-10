# دليل أوامر قواعد البيانات وDocker

هذا هو مرجع الأوامر التشغيلية الحالي للمشروع. الأوامر مكتوبة لـ **PowerShell من جذر المشروع**. المصدر النهائي لأوامر npm هو `package.json`؛ لا تفترض أن أمرًا مذكورًا في وثيقة قديمة ما زال موجودًا.

## اختر البيئة أولًا

| ما تريد تشغيله          | البيئة والملفات                                         | العنوان المعتاد                                                  | هل يلمس بيانات الإنتاج المحلي؟ |
| ----------------------- | ------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------ |
| تطوير التطبيق           | `.env` في جذر المشروع، الهدف `cloud`                    | `http://localhost:3000`                                          | لا                             |
| تطبيق الإنتاج في Docker | `deploy/.env.local-production`، الهدف `docker`          | `http://localhost:3001`                                          | يتصل بقاعدة الإنتاج المحلية    |
| خدمات Supabase المحلية  | `deploy/supabase-stack/.env` وملفات Compose التابعة لها | API على `http://localhost:8000`، PostgreSQL على `127.0.0.1:5433` | نعم، هذه قاعدة الإنتاج المحلية |
| Supabase Cloud          | إعداد المشروع السحابي في `.env` ولوحة Supabase          | عنوان `*.supabase.co`                                            | لا يغيّر قاعدة Docker المحلية  |

ملفات البيئة المذكورة خاصة ولا تُرسل إلى Git. لا تنسخ أسرار قاعدة محلية إلى ملف التطوير السحابي أو العكس. `VITE_*` قيم تصل إلى المتصفح، لذلك لا تضع فيها كلمة مرور قاعدة البيانات أو المفتاح السري.

## التطوير مع السحابة

```powershell
npm install
npm run dev
```

`npm run dev` يشغّل التطبيق على المنفذ `3000`، ويستخدم إعداد Supabase في `.env`. يجب أن يتطابق `VITE_SUPABASE_TARGET` مع `SUPABASE_TARGET`، وأن يكون كلاهما `cloud` عند اختيار السحابة. المتصفح يستخدم رابط Supabase ومفتاح النشر العام؛ اتصال PostgreSQL المباشر مطلوب لمسارات الخادم التي تستخدم قاعدة البيانات.

للبناء والتحقق فقط، من دون تحديث حاوية Docker:

```powershell
npm run build
npm run lint
```

نجاح `npm run build` لا يحدّث صورة أو حاوية الإنتاج.

## تشغيل وإدارة Supabase المحلي

تحقق من الإعداد أولًا. `config --quiet` لا يطبع تفاصيل الإعدادات السرية:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml config --quiet
```

تشغيل كل خدمات Supabase وانتظار جاهزيتها:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml up -d --wait
```

فحص الحالة والسجلات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml ps

docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml logs --tail 100 db
```

إيقاف الخدمات مع إبقاء الحاويات والبيانات:

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml stop
```

أعد تشغيلها بأمر `up -d --wait` أعلاه. بيانات PostgreSQL الأساسية محفوظة في `deploy/supabase-stack/volumes/db/data`؛ لا تحذف المجلد ولا تنقله أثناء عمل قاعدة البيانات.

## تحديث تطبيق Docker فقط

هذا هو المسار المعتاد عند تحديث كود التطبيق. لا يعيد بناء قاعدة Supabase ولا يوقف خدماتها:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml config --quiet

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build app

docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml up -d --no-deps app
```

ثم افحص التطبيق:

```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml ps

Invoke-WebRequest http://localhost:3001
```

`build app` يبني صورة التطبيق فقط. لا تشغّل `build` على مكدس Supabase لمجرد تحديث التطبيق.

## النسخ الاحتياطي وقاعدة الإنتاج المحلية

قبل أي تغيير على قاعدة إنتاج أو ترحيل مخطط:

```powershell
npm run db:backup
```

ينشئ النسخ في `%USERPROFILE%\MarketHubBackups` افتراضيًا، ويضم نسخة PostgreSQL وملفات Supabase Storage وملفي البيئة الخاصين بهذا التثبيت. الحزمة تحتوي أسرارًا؛ احفظها في مكان آمن وخارج الجهاز أيضًا. النسخ الاحتياطي هذا لقاعدة Docker المحلية، وليس نسخة احتياطية تلقائية لـSupabase Cloud.

أوامر التأسيس المتاحة:

| الأمر                                        | الاستخدام المقصود                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `npm run db:selfhosted:bootstrap:local`      | إعداد أولي لمكدس Supabase المحلي؛ ليس أمر تحديث يومي، ويرفض الكتابة فوق إعداد موجود.                                                |
| `npm run db:selfhosted:protect:local`        | تقييد أذونات ملفات البيئة المحلية على Windows.                                                                                      |
| `npm run db:selfhosted:push:local`           | تطبيق خط الأساس `001..017` على قاعدة Docker فارغة فقط. يفحص خلو المخطط ويطلب تأكيدًا صريحًا؛ ليس ترحيلًا عامًا لقاعدة إنتاج موجودة. |
| `npm run db:selfhosted:seed:additions:local` | إضافة البذور المحددة لقاعدة محلية مهيأة مسبقًا، وفق الفحوص والتأكيدات التي يجريها السكربت.                                          |
| `npm run db:selfhosted:owner:local`          | إنشاء المالك الأول صراحة بعد التهيئة والترحيلات.                                                                                    |

لا يوجد في الوقت الحالي أمر عام موثق لترحيل أي تغيير جديد إلى قاعدة Docker الإنتاجية القائمة. لا تستخدم `db:selfhosted:push:local` لهذا الغرض؛ فهو يرفض القاعدة التي تحتوي كائنات عامة. يلزم إعداد ترحيل أمامي ومراجعته، وأخذ نسخة احتياطية والتحقق من نسخة اختبار قبل تطبيق أي تغيير على الإنتاج. راجع [دليل ترحيلات الإنتاج المحلي](../RUNBOOK-local-production-migrations.md).

## تغييرات Supabase Cloud

`npm run db:cloud:push` هو المساعد الموجود لنشر الترحيلات إلى السحابة، وليس أمر تشغيل التطبيق. يتحقق من المشروع المرتبط ورابط قاعدة البيانات وسجل الترحيلات قبل المتابعة، وقد يرفض قاعدة ذات سجل غير متوافق. لا تتجاوز فحوصه بأمر `db reset`.

يوجد فرق بين رابط PostgreSQL المستخدم وقت تشغيل التطبيق ورابط أداة الترحيل: مساعد السحابة الحالي يتحقق من اتصال مباشر على `db.<project-ref>.supabase.co` باسم المستخدم `postgres`. عنوان pooler مثل `*.pooler.supabase.com` قد يصلح لبعض اتصالات التطبيق، لكنه لا يطابق شرط مساعد الترحيل الحالي. راجع إعدادات الاتصال من لوحة Supabase بدل تخمين العنوان أو إعادة استخدام كلمة مرور قديمة.

أمر `npm run db:backup` لا ينسخ السحابة. قبل أي تغيير سحابي، وفّر نسخة احتياطية مناسبة من Supabase وتأكد من قاعدة الهدف وسجل الترحيلات. لا تنفذ `supabase db reset --linked` على قاعدة قائمة أو إنتاجية.

## أوامر قديمة أو خطرة

| الأمر/الملف                                                                                                 | الحالة الحالية                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `npm run db:local:start`, `npm run db:local:status`, `npm run db:local:migrate`, `npm run db:local:rebuild` | أوامر مذكورة في وثائق قديمة، لكنها غير معرفة في `package.json`. لا تستخدمها كأوامر حالية.                                 |
| `scripts/apply-local-migrations.ps1`                                                                        | سكربت قديم يختار حاوية باسم عام `supabase_db_*` ويشير إلى أمر تشغيل غير موجود. لا تستخدمه على قاعدة الإنتاج الحالية.      |
| `scripts/db-local-rebuild.ps1`                                                                              | يعيد بناء Supabase CLI المحلي ويمسح قاعدة ذلك المسار. ليس قاعدة Compose الإنتاجية الحالية، ولا يُستخدم على بيانات مطلوبة. |
| `backup.bat`                                                                                                | نسخة قديمة تعتمد أسماء شبكة/حاوية ثابتة؛ استخدم `npm run db:backup` لنسخ الإنتاج المحلي.                                  |
| `supabase db reset --linked`                                                                                | يعيد ضبط قاعدة المشروع المرتبط وقد يحذف بيانات ومخطط السحابة. لا تستخدمه على مشروع قائم أو إنتاجي.                        |
| `docker compose down -v` أو حذف `deploy/supabase-stack/volumes/db/data`                                     | قد يحذف وحدات البيانات. لا تستخدمه لصيانة عادية أو لتحديث التطبيق.                                                        |

`db-control.bat` مجرد قائمة مختصرة لتشغيل التطوير والنسخ الاحتياطي وفتح الدليل؛ ليس مديرًا لكل عمليات قواعد البيانات. راجع هذا الملف قبل أي أمر قاعدة بيانات غير معتاد.

الملفات تحت مجلدات `archive/` وتقارير التدقيق المؤرخة توثق ما حدث وقت كتابتها، وقد تحتوي أوامر قديمة؛ لا تعتبرها خطوات تشغيل حالية ما لم يؤكدها هذا الدليل أو `package.json`.

## مرجع الأوامر

- قائمة npm الكاملة: [`package.json`](../../package.json).
- تشغيل وإعداد Docker المحلي: [`deploy/README.md`](../../deploy/README.md) و[دليل الإنتاج المحلي](2026-11-04-local-production-docker-runbook.md).
- الترحيلات المحلية: [دليل ترحيلات الإنتاج المحلي](../RUNBOOK-local-production-migrations.md).
- متغيرات السحابة: [دليل إعداد السحابة](../configuration/env-cloud-guide.md).
