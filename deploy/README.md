# ملفات النشر المحلي

يحتوي هذا المجلد على ملفات Docker الخاصة ببيئة Vortex المحلية وتسليم العملاء. لا تعدّل ملفات التطوير `.env` في الجذر أو `backend/.env` عند إعداد الإنتاج المحلي.

## ملفات البيئة المعتمدة

- `deploy/.env.local-production`: الملف الوحيد لإعدادات التطبيق والباك اند وعامل النسخ. لا يوجد ملف بيئة منفصل للنسخ الاحتياطي.
- `deploy/supabase-stack/.env`: ملف Supabase المحلي، ويحوي مفاتيح ومعلومات خاصة بهذا الجهاز. لا يُحفظ في Git.
- `deploy/app.local-production.env.example`: مثال للتهيئة الأولى فقط؛ قيمه التوضيحية لا تستخدم للتشغيل.
- `.env.backup.local` و`.env.backup.example` و`deploy/supabase-stack/.env.old`: نسخ محلية قديمة لا يقرأها Compose. لا تستخدمها؛ إعدادات التطبيق والباك اند والنسخ موجودة في `deploy/.env.local-production`، وإعداد Supabase الحالي في `deploy/supabase-stack/.env`.

المتغير المعتمد لمفتاح الخادم هو `SUPABASE_SECRET_KEY`. يقبل Compose اسم
`SUPABASE_SERVICE_ROLE_KEY` القديم كخيار توافق فقط؛ إذا احتوى الملفان على
المفتاحين، فليكونا من مكدس Supabase نفسه. يولّد كل تثبيت مستقل مفاتيحه الخاصة،
لذلك تتوحد أسماء المتغيرات ومسارات الملفات بين العملاء، بينما تبقى قيم الأسرار
مطابقة لمكدس Supabase الخاص بذلك العميل ولا تُنسخ من جهاز إلى آخر.

## مسؤولية كل ملف

- `compose.production.yaml`: المسار المحلي الذي يبني صور التطبيق والباكند وعامل النسخ ويشغّلها. أسماء الصور موحدة، والوسم الافتراضي `local-production`.
- `compose.local-production.override.yaml`: تشغيل محلي للمطور؛ يربط الواجهة والباكند إلى `127.0.0.1` ويبدّل منافذ المضيف. لا يحتوي صورًا أو بيانات قاعدة.
- `compose.customer.yaml`: تشغيل صور جاهزة فقط. لا يحدد `build` ولا يحتاج مجلد المصدر. لا يستخدم إلا بعد تحميل أرشيف إصدار إلى Docker.
- `supabase-stack/docker-compose.yml`: نسخة مكدس Supabase الرسمي المثبتة على `self-hosted/v0.8.3`، وتشمل تعريف الخدمات والصور ومداخل الإعداد.
- `supabase-local-production.override.yaml`: يقيّد بوابة API إلى `127.0.0.1:8000` وقاعدة PostgreSQL إلى `127.0.0.1:5433`، ويخفي منفذ Supavisor عن المضيف. لا يبني صورًا ولا ينقل بيانات.
- الملف التعريفي `mailpit` في `compose.production.yaml` يشغّل صندوق بريد محليًا على `http://127.0.0.1:8025` لالتقاط رسائل Supabase. لا يرسل رسائل إلى عملاء؛ استخدم مزود SMTP حقيقيًا في تثبيت العميل.
- `compose.backend.yaml`: ملف قديم غير معتمد، يستخدم شبكة قديمة وقيمة افتراضية غير آمنة لاتصال قاعدة البيانات. لا تستخدمه للنشر.

اسم مشروع Docker Compose موحد إلى `vortex-erp` في ملفات الإنتاج والعميل. يفرض Compose أن يكون اسم المشروع بأحرف صغيرة؛ لذلك لا يمكن استخدام `VORTEX-ERP` كاسم داخلي للمشروع. يبقى اسم مجلد الملفات `deploy` كما هو لأن المسارات والسكربتات الحالية تعتمد عليه، ولا يغيّر ذلك اسم المشروع الظاهر في Docker.

صور التطبيق تحمل أسماء `vortex-erp-frontend:<release>` و`vortex-erp-backend:<release>` و`vortex-erp-backup-worker:<release>` بالوسم نفسه بصيغة `YYYY.MM.DD.N`، والحاويات `vortex-erp-app` و`vortex-erp-backend` و`vortex-erp-backup-worker`. تُبنى وتُسلّم كصور `linux/amd64`. حزم التحديث تنقل هذه الصور، ولا تضم ملفات البيئة أو قاعدة PostgreSQL أو ملفات Storage. في التثبيت المحلي الحالي تبقى البيانات تحت `deploy/supabase-stack/volumes/db/data` و`deploy/supabase-stack/volumes/storage`؛ لا تنقل هذه المجلدات كجزء من أرشيف صور التطبيق. استخدم النسخ الاحتياطي والاستعادة لنقل بيانات العميل.

**كل أوامر PowerShell الخاصة بالتطوير وDocker وقاعدة البيانات موجودة في مرجع واحد:** [دليل أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md). يبدأ المرجع باختيار البيئة ثم يتدرج إلى التهيئة والتشغيل والنسخ الاحتياطي والترحيل وتحديث التطبيق.

للتثبيت على جهاز عميل جديد، راجع [دليل تثبيت العميل على Windows](../docs/deployment/windows-customer-installation.md). لفهم بنية الإنتاج المحلي وحدود الوصول، راجع [مرجع بيئة الإنتاج المحلية](../docs/deployment/local-production-docker-runbook.md).

لتصدير تحديث صور جاهزة، استخدم `scripts/release/export-customer-release.ps1` على جهاز البناء، ثم شغّل سكربت التحديث الموجود داخل الحزمة على جهاز عميل مهيأ. تفاصيل النقل والترحيلات في [مرجع أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md).

لا تشغّل `docker compose down -v`، ولا تحذف `deploy/supabase-stack/volumes/`، ولا تستخدم `supabase db reset` على قاعدة تحتوي بيانات مطلوبة.

لتهيئة عامل النسخ الخادمي المستقل وجدولته ووجهاته، راجع [دليل تشغيل عامل النسخ الاحتياطي](../docs/deployment/backup-worker.md). العامل غير مفعل افتراضيًا؛ يتطلب إعداد أسرار وصلاحيات قاعدة البيانات وتفعيل Compose profile `backup`.

**تنبيه سياسة الكاش والفاليومات:**
- راجع [قواعد كاش Docker والبناء بدون إنترنت](../docs/deployment/docker-cache-policy.md).
- ممنوع نهائياً تشغيل `docker builder prune -a` أو البناء بـ `--no-cache` لمنع استهلاك الإنترنت.
- ممنوع حذف فاليومات `nexora_*` أو فاليومات قاعدة البيانات.
