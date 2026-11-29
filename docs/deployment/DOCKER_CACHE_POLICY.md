# قواعد صارمة للبناء والتعامل مع Docker (Offline / No Re-download)

تاريخ التحديث: 2026-11-29  
الهدف: منع أي استهلاك للإنترنت أثناء عمليات التطوير، ومنع حذف الكاش، والحفاظ على طبقات الحزم الجاهزة محلياً.

---

## 1. المبدأ الذهبي (Golden Rules)
1. **ممنوع منعاً باتاً استخدام `--no-cache`** عند تشغيل `docker build` أو `docker compose build`.
2. **ممنوع تشغيل `docker builder prune -a` أو `docker system prune -a`**.
   - كاش BuildKit يحتوي على أرشيف حزم npm (`/root/.npm`) وطبقات Node.js الجاهزة، وأي تفريغ له يجبر Docker على تحميل مئات الميجابايت من الإنترنت.
3. **لا تقم بتعديل `package.json` أو `package-lock.json`** إلا إذا كان هناك طلب صريح وضروري لإضافة مكتبة جديدة.
4. **الاعتماد على الحاويات والصور المبنية محلياً** وعدم سحب صور جديدة من Docker Hub ما دامت الصور موجودة محلياً.

5. **حماية الفاليومات وقواعد البيانات وفاليومات nexora:**
   - **ممنوع قطعيًا حذف أي فاليوم يخص nexora** (`nexora_meili-data`, `nexora_postgres-data`, `nexora_redis-data`).
   - فاليومات Supabase ومجلدات البيانات محمية بالكامل ولا يجوز تشغيل `docker volume prune` أو مسحها.

---

## 2. الأوامر القياسية للتطوير والبناء (Offline Build Commands)

### أ. بناء صورة الواجهة (Frontend / App):
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build app
```

### ب. بناء صورة الباكند (Backend):
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml build backend
```

### ج. إعادة تشغيل الحاويات بعد البناء السريع:
```powershell
docker compose --env-file deploy/.env.local-production `
  -f deploy/compose.production.yaml `
  -f deploy/compose.local-production.override.yaml up -d --no-deps app backend
```

---

## 3. الأوامر المحظورة تماماً على الأيجنت والمطور (Strictly Forbidden)

| الأمر المحظور | سبب المنع | البديل الصحيح |
| :--- | :--- | :--- |
| `docker build --no-cache` | يحذف كل المراحل المحفوظة ويحمّل npm من الصفر | تشغيل `build` العادي بدون أي أعلام إضافية |
| `docker compose build --no-cache` | يعيد بناء كل الصور وسحب الحزم | `docker compose build` العادي |
| `docker system prune -a` | يحذف كافة الصور غير المشغلة والكاش | مراجعة تقرير الصيانة وحذف الصور المستهدفة فقط بالاسم |
| `docker builder prune -a -f` | يحذف كاش BuildKit كاملاً (20GB+) | تركه كما هو؛ Docker يُدير الكاش بنظام LRU |
| `docker compose down -v` | يدمّر الفاليومز والبيانات وقاعدة البيانات | `docker compose stop` أو `docker compose down` بدون `-v` |

---

## 4. سياسة تنظيف الأقراص الآمنة (Safe Maintenance Policy)
- **الحاويات:** حذف الحاويات المتوقفة المنتهية ذات الأسماء العشوائية فقط: `docker container rm <id>`.
- **الصور القديمة:** حذف الصور التي لا تحمل أسماء (Dangling `<none>`) أو نسخ تجريبية قديمة بالاسم فقط:
  `docker rmi deploy-app:latest vortex-erp-backend:test vortex-erp-backend:production` (فقط بعد التأكد من عدم استخدامها).
- **الفاليومز:**
  - عدم لمس فاليومز البيانات نهائياً (`supabase_db-config`, `deploy/supabase-stack/volumes/db/data`).
  - **يُمنع منعاً باتاً حذف فاليومات nexora** (`nexora_meili-data`, `nexora_postgres-data`, `nexora_redis-data`).
  - تجنب تشغيل `docker volume prune`.
