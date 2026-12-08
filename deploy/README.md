# ملفات النشر المحلي

يحتوي هذا المجلد على ملفات Compose وإعدادات الأمثلة اللازمة لتشغيل Vortex وSupabase محليًا على Windows. ملفات البيئة الفعلية مثل `deploy/.env.local-production` و`deploy/supabase-stack/.env` خاصة بهذا الجهاز ولا تُحفظ في Git.

**كل أوامر PowerShell الخاصة بالتطوير وDocker وقاعدة البيانات موجودة في مرجع واحد:** [دليل أوامر قواعد البيانات وDocker](../docs/deployment/database-and-docker-commands.md). يبدأ المرجع باختيار البيئة ثم يتدرج إلى التهيئة والتشغيل والنسخ الاحتياطي والترحيل وتحديث التطبيق.

للتثبيت على جهاز عميل جديد، راجع [دليل تثبيت العميل على Windows](../docs/deployment/windows-customer-installation.md). لفهم بنية الإنتاج المحلي وحدود الوصول، راجع [مرجع بيئة الإنتاج المحلية](../docs/deployment/2026-11-04-local-production-docker-runbook.md).

لا تشغّل `docker compose down -v`، ولا تحذف `deploy/supabase-stack/volumes/`، ولا تستخدم `supabase db reset` على قاعدة تحتوي بيانات مطلوبة.

لتهيئة عامل النسخ الخادمي المستقل وجدولته ووجهاته، راجع [دليل تشغيل عامل النسخ الاحتياطي](../docs/deployment/backup-worker.md). العامل غير مفعل افتراضيًا؛ يتطلب إعداد أسرار وصلاحيات قاعدة البيانات وتفعيل Compose profile `backup`.

**تنبيه سياسة الكاش والفاليومات:**
- راجع [قواعد كاش Docker والبناء بدون إنترنت](../docs/deployment/DOCKER_CACHE_POLICY.md).
- ممنوع نهائياً تشغيل `docker builder prune -a` أو البناء بـ `--no-cache` لمنع استهلاك الإنترنت.
- ممنوع حذف فاليومات `nexora_*` أو فاليومات قاعدة البيانات.
