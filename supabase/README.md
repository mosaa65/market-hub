# Supabase وقواعد البيانات

هذا المجلد يحتوي ترحيلات المخطط والبذور ودوال Supabase. تم تنظيم المجلد ليحتوي في جذره **المسار النشط فقط**، وكل ما هو تاريخي في `archive/`.

## المسار النشط

| المسار | الغرض |
| :-- | :-- |
| [`migrations/`](migrations/README.md) | تاريخ الترحيلات النشط كاملًا (خط الأساس `001–022` ثم الترحيلات الأمامية المؤرخة). كل ملف SQL هنا جزء من تاريخ القاعدة ويجب الحفاظ على ترتيب إصداره. |
| [`seeds/`](seeds/README.md) | بيانات النظام (`01_system/`) والبذور المحلية (`05_local_production/`) واختبارات (`04_tests/`)، منفصلة تمامًا عن البنية. |
| [`tests/`](tests/) | اختبارات قبول SQL (مثل `customer_balance_reconciliation_acceptance.sql`). |
| [`functions/`](functions/) | دوال Edge (`admin-create-user`, `raw-rest`) و`tsconfig.json`. |
| [`config.toml`](config.toml) | إعداد Supabase CLI/البيئة (يُقرأ من أدوات CLI). |
| [`MIGRATIONS_RULES.md`](MIGRATIONS_RULES.md) | قواعد الترحيلات والبيانات الملزمة. |
| [`archive/`](archive/README.md) | **تاريخي فقط** (لا يُطبَّق على أي قاعدة). |

## إعدادات وأوامر

- أوامر الترحيل المحلي والسحابي: [دليل ترحيل قواعد البيانات](../deployment/database-migrations.md). أوامر النسخ والاستعادة: [دليل النسخ الاحتياطي](../deployment/backup-and-restore.md).
- ملفات Compose والبيئة المحلية: [دليل النشر](../deploy/README.md).

## اختيار مسار الترحيل

- قاعدة Docker محلية قائمة: اعرض الترحيلات المعلقة أولًا عبر `scripts/db/push-local-admin-migrations.ps1 -DryRun`، ثم اتبع خطوات النسخ والتطبيق في [دليل ترحيل قواعد البيانات](../deployment/database-migrations.md).
- Supabase Cloud: استخدم مسار السحابة الموثق فقط بعد مطابقة المشروع وسجل الترحيلات؛ لا تستخدم `db reset` على قاعدة تحتوي بيانات.
- قاعدة جديدة: اتبع [تهيئة Supabase المحلية](../deployment/local-supabase-setup.md). لا تستنتج مسار التثبيت من ملفات الخطط أو التقارير المؤرخة.

`docs/archive/database/MIGRATIONS_REBUILD_PLAN.md` وثيقة تاريخية لخطة إعادة البناء، وليست جردًا حيًا للترحيلات أو دليل أوامر حاليًا.
