# ملفات النشر المحلي

يحتوي هذا المجلد على ملفات Compose وإعدادات الأمثلة اللازمة لتشغيل Vortex وSupabase محليًا على Windows. ملفات البيئة الفعلية مثل `deploy/.env.local-production` و`deploy/supabase-stack/.env` خاصة بهذا الجهاز ولا تُحفظ في Git.

## مسؤولية كل ملف

- `compose.production.yaml`: المسار المحلي الذي يبني صور التطبيق والباكند وعامل النسخ ويشغّلها. أسماء الصور موحدة، والوسم الافتراضي `local-production`.
- `compose.local-production.override.yaml`: تشغيل محلي للمطور؛ يربط الواجهة والباكند إلى `127.0.0.1` ويبدّل منافذ المضيف. لا يحتوي صورًا أو بيانات قاعدة.
- `compose.customer.yaml`: تشغيل صور جاهزة فقط. لا يحدد `build` ولا يحتاج مجلد المصدر. لا يستخدم إلا بعد تحميل أرشيف إصدار إلى Docker.
- `supabase-stack/docker-compose.yml`: نسخة مكدس Supabase الرسمي المثبتة على `self-hosted/v0.8.3`، وتشمل تعريف الخدمات والصور ومداخل الإعداد.
- `supabase-local-production.override.yaml`: يقيّد بوابة API إلى `127.0.0.1:8000` وقاعدة PostgreSQL إلى `127.0.0.1:5433`، ويخفي منفذ Supavisor عن المضيف. لا يبني صورًا ولا ينقل بيانات.
- `compose.backend.yaml`: ملف قديم غير معتمد، يستخدم شبكة قديمة وقيمة افتراضية غير آمنة لاتصال قاعدة البيانات. لا تستخدمه للنشر.

صور التطبيق تحمل أسماء `vortex-erp-frontend:<release>` و`vortex-erp-backend:<release>` و`vortex-erp-backup-worker:<release>` بالوسم نفسه بصيغة `YYYY.MM.DD.N`، وتُبنى وتُسلّم كصور `linux/amd64`. حزم التحديث تنقل هذه الصور، ولا تضم ملفات البيئة أو قاعدة PostgreSQL أو ملفات Storage. في التثبيت المحلي الحالي تبقى البيانات تحت `deploy/supabase-stack/volumes/db/data` و`deploy/supabase-stack/volumes/storage`؛ لا تنقل هذه المجلدات كجزء من أرشيف صور التطبيق. استخدم النسخ الاحتياطي والاستعادة لنقل بيانات العميل.

**كل أوامر PowerShell الخاصة بالتطوير وDocker وقاعدة البيانات موجودة في مرجع واحد:** [دليل أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md). يبدأ المرجع باختيار البيئة ثم يتدرج إلى التهيئة والتشغيل والنسخ الاحتياطي والترحيل وتحديث التطبيق.

للتثبيت على جهاز عميل جديد، راجع [دليل تثبيت العميل على Windows](../docs/deployment/windows-customer-installation.md). لفهم بنية الإنتاج المحلي وحدود الوصول، راجع [مرجع بيئة الإنتاج المحلية](../docs/deployment/2026-11-04-local-production-docker-runbook.md).

لتصدير تحديث صور جاهزة، استخدم `scripts/export-customer-release.ps1` على جهاز البناء، ثم شغّل سكربت التحديث الموجود داخل الحزمة على جهاز عميل مهيأ. تفاصيل النقل والترحيلات في [مرجع أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md).

لا تشغّل `docker compose down -v`، ولا تحذف `deploy/supabase-stack/volumes/`، ولا تستخدم `supabase db reset` على قاعدة تحتوي بيانات مطلوبة.

لتهيئة عامل النسخ الخادمي المستقل وجدولته ووجهاته، راجع [دليل تشغيل عامل النسخ الاحتياطي](../docs/deployment/backup-worker.md). العامل غير مفعل افتراضيًا؛ يتطلب إعداد أسرار وصلاحيات قاعدة البيانات وتفعيل Compose profile `backup`.

**تنبيه سياسة الكاش والفاليومات:**
- راجع [قواعد كاش Docker والبناء بدون إنترنت](../docs/deployment/DOCKER_CACHE_POLICY.md).
- ممنوع نهائياً تشغيل `docker builder prune -a` أو البناء بـ `--no-cache` لمنع استهلاك الإنترنت.
- ممنوع حذف فاليومات `nexora_*` أو فاليومات قاعدة البيانات.
