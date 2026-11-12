# تشغيل الترحيلات على الإنتاج المحلي (Docker)

> **النطاق:** قاعدة Docker الإنتاجية على `127.0.0.1:5433` فقط.
> لا يمس السحابة ولا أي بيئة أخرى.

## المتطلبات المسبقة

| العنصر | المسار / التحقق |
|---|---|
| Docker Desktop يعمل | `docker version` |
| حزمة Supabase المحلية | `deploy/supabase-stack/` (`.env`, `docker-compose.yml`, override) |
| بيئة التطبيق | `deploy/.env.local-production` وفيه `SUPABASE_TARGET=docker` |
| ملفات الترحيل | `supabase/migrations/` تحوي **17 ملفًا** بأرقام `001..017` |
| Node + Supabase CLI | `node_modules/.bin/supabase.cmd` |

## 1. تأكد أن المجموعة سليمة (بدون لمس القاعدة)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-sequences-idempotent.ps1
```

يطبع أي `CREATE SEQUENCE` بلا `IF NOT EXISTS`. إن طبع شيئًا:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/make-sequences-idempotent.ps1 -Apply
```

يجب أن يكون كل `CREATE SEQUENCE` في `004` و`006` محميًا بـ `IF NOT EXISTS`؛
هذا ما يمنع فشل `42P07` المعروف.

## 2. شغّل الترحيلات

```powershell
npm run db:selfhosted:push:local
```

سيطلب منك بالضبط:

```
Type APPLY SELF-HOSTED MIGRATIONS to continue
```

اكتبها حرفيًا. السكربت **يرفض** المتابعة إذا:

- مشروع Compose لا ينشر القاعدة على `127.0.0.1:5433` فقط،
- `pg_isready` يفشل،
- يوجد أي كائن في `public` (جداول/دوال/أنواع)،
- سجل الترحيلات يحوي أي صف،
- `supabase db push --dry-run` يفشل،
- أو فشل منح دور `supabase_admin` لـ `postgres`.

## 3. ما يفعله السكربت بعد البناء

يطبّق `001..017` ثم البذور (`scripts/apply-selfhosted-seeds.mjs`)، ثم **يتحقق
إلزاميًا**:

```
ledger|17 rows, latest 017
anon-executable|0
without-service-role|0
tables|<عدد الجداول>
```

إن اختلف أي صف عن المتوقع يرفع استثناءً ويوقف السكربت. هذا يمنع «نجاح صامت»
سطح مفتوح أو جسر ناقص.

## 4. تحقق إضافي (اختياري لكن موصى به)

```powershell
docker compose --project-name supabase --env-file deploy/supabase-stack/.env `
  -f deploy/supabase-stack/docker-compose.yml `
  -f deploy/supabase-stack/docker-compose.local-production.override.yaml `
  exec -T db psql -U postgres -d postgres -f - < scripts/audit-baseline-idempotency.sql
```

## 5. بعد الترحيل — اختبارات التكافؤ

```powershell
$env:DATABASE_URL = "postgresql://postgres:PASSWORD@127.0.0.1:5433/postgres"
npm run test:equivalence    # أو الأمر المعرّف في package.json
```

## 6. ترحيلات أمامية على قاعدة Docker قائمة

السكربت `db:selfhosted:push:local` يبني خط الأساس `001..017` فقط، ويرفض قاعدة
فيها كائنات عامة. لا تستخدمه لتحديث هذه القاعدة القائمة. عند اعتماد ترحيل
أمامي جديد مثل `018_realtime_business_publication.sql`:

1. راجع SQL وتأكد أن الهدف هو Docker المحلي، ثم أنشئ نسخة كاملة عبر
  `npm run db:backup` واحفظ مجلد النسخة بسرية؛ فهو يحتوي ملفات البيئة الخاصة.
2. حمّل كلمة مرور `POSTGRES_PASSWORD` من
  `deploy/supabase-stack/.env` إلى متغير `PGPASSWORD` في جلسة PowerShell دون
  طباعتها أو وضعها في سطر الأمر.
3. نفذ dry-run باستخدام Supabase CLI على هذا الرابط المحلي فقط:
  `postgresql://supabase_admin@127.0.0.1:5433/postgres?sslmode=disable`.
  لا تتابع إذا لم يعرض CLI الترحيل الأمامي المتوقع وحده.
4. بعد مراجعة dry-run، طبّق الترحيل عبر `supabase db push` على الرابط نفسه، ثم
  تحقق من سجل `supabase_migrations.schema_migrations` ومن كائنات/إعدادات القاعدة
  باستعلامات قراءة فقط.

لا تستخدم `--linked` في هذا المسار؛ رابط القاعدة يجب أن يبقى صريحًا على
`127.0.0.1:5433`. لا تشغّل `reset`، ولا تتجاوز dry-run أو النسخة الاحتياطية.

الاختبارات تحتاج القاعدة حيّة على `5433`. إن لم تكن تعمل، لن تُشغّل.

## ماذا لو فشل الترحيل في المنتصف؟

- **لا تعمل `db reset`** على قاعدة فيها بيانات مطلوبة.
- إن كان الفشل قبل أي كتابة بيانات، أعد تشغيل السكربت — الـ sequences محمية.
- إن ظهر `42P07` رغم الإصلاح، شغّل
  `scripts/make-sequences-idempotent.ps1 -Apply` ثم أعد المحاولة.
- أي خطأ آخر: أرسل المخرجات كاملة؛ لا تخمّن.

## ماذا لو أردت بناء قاعدة إنتاج جديدة من الصفر؟

```powershell
docker compose -p supabase -f deploy/supabase-stack/docker-compose.yml down -v
# ثم أعد تشغيل الحزمة وطبّق السكربت
```

`down -v` يحذف البيانات نهائيًا. لا تستخدمه على قاعدة فيها بيانات حقيقية.
