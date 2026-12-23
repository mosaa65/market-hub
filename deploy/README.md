# ملفات Docker وبيئة الإنتاج المحلية

هذا المجلد يحتوي ملفات Compose وقوالب الإعداد التي تستخدمها سكربتات المشروع. لا تنسخ ملفات البيئة أو مجلدات البيانات بين الأجهزة؛ مثبت العميل ينشئ إعدادًا ومسار بيانات لكل تثبيت.

| الملف | الغرض |
|---|---|
| `compose.production.yaml` | بناء وتشغيل صور التطبيق والباكند وعامل النسخ. |
| `compose.local-production.override.yaml` | منافذ جهاز التطوير المحلي وربطها على loopback. |
| `compose.customer.yaml` | تشغيل صور إصدار جاهزة على جهاز العميل. |
| `supabase-stack/docker-compose.yml` | تعريف خدمات وصور Supabase المثبتة للمشروع. |
| `supabase-stack/docker-compose.local-production.override.yaml` | تقييد منافذ Supabase المحلية وحفظ بيانات جهاز التطوير. |

الأوامر والتسلسل في [دليل التشغيل الموحد](../deployment/database-and-docker-commands.md). ملفات `.env.example` قوالب فقط، ولا تحذف مجلدات البيانات أو Docker volumes ضمن صيانة الصور.
