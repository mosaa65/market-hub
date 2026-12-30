# خطة إعادة تنظيم المشروع (Repository Reorganization Plan)

> **نوع المستند:** خطة هندسية · **التاريخ:** 2026-12-16
> **النطاق:** هيكلة المجلدات، التوثيق، السكربتات، الأرشيف، الملفات المؤقتة والسجلات.
> **القيد الحاكم:** لا تغيير في المنطق البرمجي أو سلوك النظام؛ التعديلات على الكود محصورة في تحديث المسارات والمراجع.
> **حالة توثيق النشر:** خطة تاريخية. فهرس تعليمات Docker وقواعد البيانات والحزم والتثبيت والتحديث الحالية في [`deployment/database-and-docker-commands.md`](../../deployment/database-and-docker-commands.md)، وتفاصيلها موزعة على الأدلة المرتبطة به.

---

## 0. المنهجية

تم إعداد هذه الخطة بعد تحليل فعلي (وليس بالاعتماد على أسماء الملفات) شمل:

- جرد كامل للمجلدات والملفات غير المستبعدة بـ `.gitignore`.
- مراجعة `git log` (`git ls-files` = 1957 ملفًا متتبعًا؛ 630 منها تحت `docs/`, `scripts/`, `supabase/`, `deploy/`, `screenshots/`, `video-production/`).
- فحص `git status` (22 ملفًا معدّلًا/محذوفًا غير مُلتزم — عمل جارٍ لم يُمسّ).
- تتبّع الاستخدام الفعلي لكل سكربت/وثيقة/ملف اختبار عبر البحث النصي في المستودع كله.
- مقارنة بصمات SHA-256 لاكتشاف التكرار المطابق.
- تشغيل خط الأساس: `tsc --noEmit` ✅، `vitest` (14 ملف / 77 اختبار) ✅، `run-tsx-tests` (40 ناجح / 1 فشل سابق `communication-engine.test.ts`).

---

## 1. تقييم الوضع الحالي

| المحور | الحالة | الملاحظة |
| :-- | :-- | :-- |
| الكود (`src/` 864 ملف، `backend/` 131MB) | منظم نسبيًا | طبقات واضحة: `components`, `domains`, `functions`, `lib`, `routes` — **لن يُمسّ**. |
| التوثيق | **مبعثر بشدة** | 187 ملف `.md` في `docs/` + 13 في `supabase/docs/archive` + 8 في الجذر + 3 في `src/`. فئتان متشابهتان (`audit` و`audits`)، فهارس تشير إلى ملفات غير موجودة، ووثائق قديمة بجانب الحديثة. |
| السكربتات | **مختلطة** | 52 ملفًا مسطّحًا في `scripts/` بلا تصنيف؛ منها ~18 غير مستخدم، وبعضها يحتوي بيانات اعتماد أو مسارات محلية صلبة. |
| السجلات والملفات المؤقتة | **متروكة** | 7 ملفات `.log` (~433KB)، سكربتان QA ببيانات دخول، سكربت `tsc` بمسارات مطلقة، ملف `.app-build.log` بحجم 333KB. |
| ملفات الجذر | **مزدحمة** | 8 ملفات Markdown في الجذر (خطط HRM، خطة المصروفات، 3 وثائق إعلان) تنتمي إلى `docs/`. |
| الأرشيف | متعدد ومتفرق | `scripts/archive/` جيد، لكن `docs/archive/`, `docs/database/archive/`, `supabase/docs/archive/` مفصولة. |
| الفهارس | غير متسقة | `docs/README.md` يذكر مجلدات/ملفات غير موجودة أو بأسماء قديمة. |

---

## 2. المشاكل في هيكلة المشروع

1. **صحيفة توثيق واحدة عملاقة مزدحمة**: 10 ملفات `.md` في جذر `docs/` بمستوى واحد مع 17 مجلدًا فرعيًا.
2. **تكرار مفهومي**: `docs/audit/` و`docs/audits/` لنفس الغرض؛ `docs/configuration/` و`docs/development/environment/environment-variables.md` لنفس الغرض؛ `docs/backup/` و`docs/deployment/backup-worker.md` لنفس المحور.
3. **خلط الوثائق التشغيلية بالتطويرية**: لا يوجد مجلد مستقل واضح لـ **Development Guide**.
4. **روابط وفهارس مكسورة**: `docs/README.md` يشير إلى `architecture/system-overview.md`, `reports/design-system-audit.md`, `database/schema-reference.md`, `agents/` … وكلها غير موجودة بأسمائها الحالية. `milling/README.md` يشير إلى `supabase/MIGRATIONS_REFACTOR_PLAN.md` غير الموجود.
5. **ملفات خارج أماكنها الطبيعية**: وثائق الإعلان الثلاثة وخطط HRM والمصروفات في الجذر؛ وثيقة عربية داخل `src/`.
6. **سكربتات غير مصنّفة ومهجورة**: 52 ملفًا بلا مجلدات فرعية، ولا فرق واضح بين نشط/مؤرشف/مكرر.
7. **بيانات حساسة في مستودع Git**: `.hr-qa-login2.mjs` يحتوي بريد المالك وكلمة مروره؛ `scripts/inspect-enums.mjs` يحتوي كلمة مرور PostgreSQL صلبة.
8. **ملفات اختبار SQL غير مستخدمة**: 3 ملفات في `supabase/tests/` بلا أي مرجع.
9. **مجلدات فارغة**: `src/lib/offline/{db,repositories,services}` و`src/components/offline/` (بقايا ميزة Offline ERP المحذوفة).
10. **أرشيف مبعثر في 4 أماكن** بدل أرشيف موحّد بمجلدات فرعية.

---

## 3. الملفات المكررة أو المتشابهة

لا توجد وثائق متطابقة بـ SHA-256، لكن توجد **تكرارات مفهومية**:

| الملف | السبب |
| :-- | :-- |
| `docs/archive/superseded/expenses-redesign-plan-ar-draft.md` + `docs/plans/expenses/expenses-redesign-plan.md` | خطتان لنفس محور إعادة تصميم المصروفات (الثانية أحدث/أشمل). |
| `docs/archive/superseded/amount-input-unified-plan-ar.md` + `docs/archive/plans/completed/amount-and-quantity-input-unified-plan.md` | الأولى (2026-10-18) سابقة للثانية (2026-10-19). |
| `docs/archive/superseded/amount-input-unified-plan.md` + `docs/archive/plans/completed/amount-and-quantity-input-unified-plan.md` | الأولى تخص المبالغ وحدها، استُبدلت بخطة المبالغ+الكميات. |
| `docs/plans/invoice-printing-system-analysis.md` (تحليل طباعة) + `docs/archive/plans/completed/rebuild-plan.md` (تقرير إعادة بناء) | اسمان متطابقان لمحتوى مختلف — تضليل شديد. |
| `docs/audit/` + `docs/audits/` | نفس الفئة باسمين. |
| `docs/archive/offline-first/2026-09-30_guide_offline-first-architecture.md` + `...-v2.md` + `audit` + `report` | سلسلة وثائق Offline ERP المُزال. |
| `docs/milling/04_القرارات_التكميلية.md` + `04_..._والثغرات.md` | ترقيم `04_` مكرر بمحتويين مختلفين. |
| `docs/product/...docx` + `...guide...md` | نفس التصميم بصيغتين (الـ docx أصل). |

**القرار:** لا حذف لتهاون؛ يُنقل القديم/المُستبدل إلى `docs/archive/superseded/`.

---

## 4. الملفات غير المستخدمة (بعد التحقق النصي)

### سكربتات غير مستخدمة إطلاقًا (لا مرجع في package.json ولا سكربت آخر ولا وثيقة نشطة)

`apply-migration.mjs`, `apply-migration-once.mjs`, `arch-check-dead.mjs`, `arch-dep-scan.mjs`,
`audit-customer-balances.db.sql`, `audit-post-reset-schema.sql`, `db-connect-check.mjs`,
`db-local-status.ps1`, `docker-db-manage.ps1`, `functions-local-start.ps1`, `inspect-enums.mjs`,
`merge-schema-types.mjs`, `read-vitest.ps1`, `run-sql.mjs`, `validate-parser.ps1`,
`verify-backup.ps1`, `verify-pooler.mjs`.

ملاحظة: `apply-cloud-seeds.mjs`, `cloud-migrate.ps1`, `seed-platform-admins-cloud.mjs`, `db-rebuild-seeds.mjs` **مستخدمة فعليًا** (تُستدعى داخليًا من `push-cloud.ps1`/`db-rebuild-local.mjs`) — تُبقى.

### ملفات اختبار SQL غير مستخدمة

`supabase/archive/tests/form_fix_acceptance.sql`, `pos_split_cheque_acceptance.sql`, `purchase_split_advance_acceptance.sql` — لا مرجع لها. تُنقل إلى `supabase/archive/tests/` (مرشحة للتوثيق مستقبلًا، لا تُحذف).

### مجلدات فارغة

- `src/lib/offline/{db,repositories,services}` — فارغة تمامًا (بقايا Offline ERP).
- `src/components/offline/` — فارغ.
- `docs/agents/` (مذكور في الفهرس فقط، غير موجود).

---

## 5. الملفات المؤقتة وملفات السجلات (تُحذف)

| الملف | الحجم | التبرير |
| :-- | :-- | :-- |
| `.app-build.log` | 333KB | سجل بناء غير متتبع في الجذر. |
| `backend/backend.log` | 19KB | سجل تشغيل غير متتبع. |
| `backend/backend_debug.log` | 19KB | سجل تصحيح. |
| `backend/backend_debug_err.log` | 0B | فارغ. |
| `backend/backend_err.log` | 0B | فارغ. |
| `backend/backend_run.log` | 17KB | سجل تشغيل. |
| `backend/srv2.log` | 45KB | سجل تشغيل. |
| `.hr-qa-login.mjs` | 254B | سكربت QA مؤقت (مُتتبّع! انظر §7). |
| `.hr-qa-login2.mjs` | 383B | **يحتوي بيانات دخول المالك** — يُحذف فورًا. |
| `.tsc-check.ps1` | 299B | سكربت مؤقت بمسار مطلق لجهاز المؤلف. |
| `scripts/read-vitest.ps1` | 476B | يقرأ ملفًا مؤقتًا في `$env:TEMP`. |
| `scripts/validate-parser.ps1` | 273B | يشير إلى `C:\market-hup\scripts\start-site.ps1` غير الموجود. |
| `backend/test-routes.js` | 16KB | سكربت اختبار قديم يُستدعى من `backend` `test:e2e` — **يُبقى** (مرتبط بسكربت npm). |

---

## 6. الملفات القديمة (Legacy)

- `docs/architecture/2026-09-30_*offline-first*` (6 ملفات) — ميزة Offline ERP **أُزيلت** حسب `docs/archive/plans/completed/OFFLINE_PWA_REMOVAL_PLAN.md`.
- `docs/archive/milling/2026-10-13_guide_milling-analysis-ar.md` — مُعلَّم «⚠️ وثيقة مُلغاة».
- `docs/archive/misc/deployment-help-session.md` — محتوى جلسة مساعدة بمسارات مطلقة (`C:/Users/...`) ليس وثيقة رسمية.
- `docs/archive/*` — أرشيف قائم (يبقى تحت أرشيف موحّد).
- `docs/database/archive/*` — أرشيف قاعدة البيانات.
- `supabase/docs/archive/*` — أرشيف supabase (13 ملفًا).
- `docs/database/company-production-schema-reference.md` — مرجع قديم (2026-11-04) لتصنيع منتجات المنشأة (محتوى تاريخي/مرجعي — يُنقل إلى `docs/database/` كمرجع مع وسم).
- `docs/archive/database-analysis/arch-dep-scan.md` و`docs/archive/database-analysis/arch-fn-classification.md` — مخرجات تحليل مولّدة آليًا (تذهب إلى الأرشيف).

---

## 7. الوثائق القديمة داخل مجلدات مزدحمة

- ملفات `docs/accounting/`, `docs/audits/`, `docs/reports/`, `docs/plans/` تحمل تواريخ 2026-09 → 2026-10 وهي **سجلات تاريخية** — تبقى في فئاتها (هي جزء من سجل التدقيق)، لا تُحذف.
- خطة إعادة التنظيم هذه (`docs/plans/2026-12-16_plan_project-reorganization.md`) هي الخطة؛ تقريرها النهائي هو `docs/reports/2026-12-16_report_project-reorganization.md`.

---

## 8. الملفات التي يمكن دمجها

| المصدر | الاتجاه المقترح |
| :-- | :-- |
| `docs/audit/` (5 ملفات) | تُدمج في `docs/audits/` (فئة واحدة). |
| `docs/development/environment/env-cloud-guide.md`, `env-local-guide.md` | تُنقل إلى `docs/development/environment/` بجانب `ENVIRONMENT_VARIABLES.md`. |
| `docs/backup/` (ملفان) | تُنقل إلى `docs/operations/backup/`. |
| `docs/deployment/DATABASE_MASTER_GUIDE.md`? (في docs الجذر) | يبقى كصفحة توجيه ضمن `docs/database/` (الملف أصلاً صفحة تحويل 773B). |
| `docs/development/README.md` | دليل تطوير مستقل يجمع: البيئة + قواعد الـ Agent + أدلة التصميم والتوجيه. |

---

## 9. الملفات التي يجب فصلها

- **Development Guide** → مجلد مستقل `docs/development/` خارج `docs/plans/` و`docs/reports/`:
  - `environment/` (متغيرات البيئة: cloud/local/المتغيرات الشاملة)
  - `agent-instructions/` (قواعد الـ Agent)
  - `design-system-guide.md` (نقل `src/design/README.md`؟ — **قرار:** يبقى في `src/design/` كدليل ملاصق للكود، ويُشار إليه من فهرس التطوير).
  - `routing-guide.md` (يبقى `src/routes/README.md` ويُشار إليه).
- **API** → `docs/api/README.md` (فهرس يشير إلى `backend/openapi.json` و`backend/src/modules/*` دون نقل الملف المولَّد).
- **Integrations** → `docs/integrations/whatsapp/` (خطط/تدقيق واتساب) و`docs/integrations/google-drive/` (مرجع النسخ السحابي إن لزم).

---

## 10. الملفات التي تحتاج إعادة تسمية

| قبل | بعد | السبب |
| :-- | :-- | :-- |
| `docs/architecture/reviews/architecture-review.md` | `docs/architecture/reviews/architecture-review.md` | توحيد kebab-case ووضع في فئة المراجعات. |
| `docs/architecture/reviews/architecture-review-v2.md` | `docs/architecture/reviews/architecture-review-v2.md` | نفسه. |
| `docs/operations/operations-runbook.md` | `docs/operations/operations-runbook.md` | فصل التشغيل + تسمية. |
| `docs/development/environment/environment-variables.md` | `docs/development/environment/environment-variables.md` | منهجية تسمية. |
| `docs/database/README.md` | `docs/database/README.md` | هو أصلاً صفحة توجيه لقاعدة البيانات. |
| `docs/deployment/docker-cache-policy.md` | `docs/deployment/docker-cache-policy.md` | منهجية. |
| `docs/deployment/local-production-docker-runbook.md` | `docs/deployment/local-production-docker-runbook.md` | إزالة التاريخ من وثيقة دائمة. |
| `docs/plans/invoice-printing-system-analysis.md` | `docs/plans/invoice-printing-system-analysis.md` | كان يلتبس مع `docs/archive/plans/completed/rebuild-plan.md`. |
| `docs/archive/plans/completed/rebuild-plan.md` | `docs/archive/plans/completed/rebuild-plan.md` | نقل لفئة الخطط. |
| `docs/archive/plans/completed/rebuild-plan-v2-product-count.md` | `docs/archive/plans/completed/rebuild-plan-v2-product-count.md` | نقل. |
| `docs/plans/hrm/hrm-implementation-plan.md` | `docs/plans/hrm/hrm-implementation-plan.md` | نقل + kebab-case. |
| `docs/plans/hrm/hrm-implementation-plan-ar.md` | `docs/plans/hrm/hrm-implementation-plan-ar.md` | نفسه. |
| `docs/plans/hrm/hrm-implementation-status.md` | `docs/plans/hrm/hrm-implementation-status.md` | نفسه. |
| `docs/plans/hrm/hr-simplification-plan.md` | `docs/plans/hrm/hr-simplification-plan.md` | نقل. |
| `docs/plans/expenses/expenses-redesign-plan.md` | `docs/plans/expenses/expenses-redesign-plan.md` | نقل. |
| `docs/archive/superseded/expenses-redesign-plan-ar-draft.md` | `docs/archive/superseded/expenses-redesign-plan-ar-draft.md` | خارج `src/` + أقدم (مُستبدل). |
| `docs/archive/superseded/amount-input-unified-plan-ar.md` | `docs/archive/superseded/amount-input-unified-plan-ar.md` | أقدم + اسم بمسافات/عربي. |
| `docs/product/marketing/cinematic-art-direction-bible.md` | `docs/product/marketing/cinematic-art-direction-bible.md` | نقل + kebab-case. |
| `docs/product/marketing/final-shooting-blueprint.md` | `docs/product/marketing/final-shooting-blueprint.md` | نفسه. |
| `docs/product/marketing/production-bible.md` | `docs/product/marketing/production-bible.md` | اسم برموز/طويل. |
| `scripts/dev/dev-menu.bat` | `scripts/dev-menu.bat` (أو يبقى جذر؟ — **قرار:** ينقل إلى `scripts/`因为他 أداة dev) | تجميع السكربتات. |
| `docs/architecture/adr/` | `docs/decisions/` | تسمية الفئة كما هو معتاد (ADR). |
| `docs/development/agent-instructions/2026-10-09_prompt_...` | يبقى (يحترم نمط التاريخ الموثق). | لا تغيير ضروري. |

---

## 11. الملفات التي تحتاج نقل (ملخص)

- **جذر المشروع**: كل ملفات `.md` (عدا `README.md`) → `docs/`؛ `scripts/dev/dev-menu.bat` → `scripts/`.
- **`docs/` الجذري**: الملفات العشرة → فئاتها (`architecture/reviews`, `development/environment`, `database`, `operations`, `plans/*`, `archive/superseded`).
- **`docs/configuration/`** → `docs/development/environment/` (يُحذف المجلد).
- **`docs/agent_instructions/`** → `docs/development/agent-instructions/`.
- **`docs/backup/`** → `docs/operations/backup/`.
- **`docs/audit/*`** → `docs/audits/` (يُحذف `audit/`).
- **`docs/architecture/adr/`** → `docs/decisions/`.
- **`docs/database/archive/`** + **`supabase/docs/archive/`** → `docs/archive/database/`.
- **`supabase/seeds/06_demo/yemen_stationery_seed.sql`** → `supabase/seeds/06_demo/yemen_stationery_seed.sql` (بيانات عرض، غير تلقائية).
- **`docs/architecture/2026-09-30_*offline-first*` + desktop packaging** → `docs/archive/offline-first/`.
- **`docs/database/company-production-schema-reference.md`** → `docs/database/company-production-schema-reference.md`.
- **`supabase/arch-*.md`** → `docs/archive/database-analysis/`.
- **`docs/plans/2026-10-26_payment-methods-branch-merge-plan.md` (من `audits/`)** → `docs/plans/`.
- **خطط واتساب (3 ملفات في plans)** → `docs/integrations/whatsapp/`.
- **`docs/deployment/customer-install-...`** → `docs/deployment/releases/`.
- **`docs/reports/PHASE_*`, `SYSTEM_AUDIT_AND_FIX_REPORT.md`, إلخ** تبقى في `docs/reports/`.

---

## 12. الأرشيف والحذف (مع التبرير)

### يُنقل إلى `docs/archive/` (يُحتمل الحاجة إليه)
- `docs/archive/misc/deployment-help-session.md` → `docs/archive/misc/deployment-help-session.md` (محتوى جلسة بمسارات مطلقة).
- `docs/archive/milling/2026-10-13_guide_milling-analysis-ar.md` → `docs/archive/milling/` (مُلغاة نصًا).
- `docs/archive/superseded/amount-input-unified-plan.md`, `docs/plans/2026-10-06_plan_general.md`? (الأخير «MASTER PROMPT» قديم — يُؤرشف كـ `archive/superseded/`).
- `docs/archive/database-analysis/arch-dep-scan.md`, `docs/archive/database-analysis/arch-fn-classification.md` → `docs/archive/database-analysis/`.
- `scripts/` المهجورة (17 سكربت) → `scripts/archive/legacy-utilities/` و`scripts/archive/diagnostics/`.

### يُحذف نهائيًا (تبرير واضح)
- 7 ملفات `.log` (مخرجات تشغيل/بناء قابلة لإعادة التوليد).
- `.app-build.log` (سجل بناء).
- `.hr-qa-login.mjs`, `.hr-qa-login2.mjs` (سكربتات QA مؤقتة + تحتوي بيانات دخول حقيقية — خطر أمني).
- `.tsc-check.ps1` (مسار مطلق لجهاز المؤلف).
- `scripts/read-vitest.ps1`, `scripts/validate-parser.ps1` (مؤقتة/تشير لملف غير موجود).
- `scripts/inspect-enums.mjs` (يحتوي كلمة مرور قاعدة بيانات صلبة، تشخيص لمرة واحدة).
- `scripts/archive/legacy-utilities/verify-pooler.mjs` (مرجع مشروع/مستخدم صلب، تشخيص لمرة واحدة).
- `docs/agents/` إن وُجد (غير موجود).
- المجلدات الفارغة: `src/lib/offline/**`, `src/components/offline/`.
- `backend/backend_debug_err.log`, `backend/backend_err.log` (فارغة).

---

## 13. هيكل المستندات الهدف

```text
docs/
├── README.md                        # فهرس التوثيق الموحد
├── architecture/                    # المعمارية والأدلة الهندسية
│   ├── README.md
│   ├── system-overview.md ... (canonical guides)
│   ├── reviews/                     # مراجعات معمارية (ARCHITECTURE_REVIEW, NESTJS plan...)
│   └── ...
├── decisions/                       # ADR-001..008 + DECISIONS-LOG + README
├── development/                     # دليل التطوير (مستقل)
│   ├── README.md
│   ├── environment/                 # متغيرات البيئة (شامل/سحابي/محلي)
│   └── agent-instructions/          # تعليمات وقواعد الـ Agent
├── database/
│   ├── README.md                    # (كان DATABASE_MASTER_GUIDE.md)
│   └── company-production-schema-reference.md
├── deployment/
│   ├── README.md
│   ├── database-and-docker-commands.md
│   ├── local-production-docker-runbook.md
│   ├── backup-worker.md
│   ├── docker-cache-policy.md
│   ├── windows-customer-installation.md
│   └── releases/
├── operations/
│   ├── README.md
│   ├── operations-runbook.md
│   └── backup/
├── accounting/  milling/  product/  returns/  security/  reports/  audits/  plans/
├── integrations/
│   ├── README.md
│   └── whatsapp/
├── api/
│   └── README.md
├── seed/                            # (يبقى فارغًا/يُحذف بعد نقل seed إلى supabase)
└── archive/
    ├── README.md
    ├── original-archive/            # محتوى docs/archive القديم
    ├── database/                    # أرشيف قاعدة البيانات + supabase/docs/archive
    ├── offline-first/
    ├── milling/
    ├── superseded/
    └── misc/
```

---

## 14. هيكل السكربتات الهدف

```text
scripts/
├── README.md
├── db/          # ترحيلات، بذر، نسخ احتياطي محلي، إعادة بناء، إدارة قاعدة
├── release/     # تصدير/تحديث/تحديث أنواع/فهرس الإصدارات
├── checks/      # فحوصات الجودة (lint helpers, arch, customer balances...)
├── dev/         # تشغيل محلي/جوال/دوال
├── archive/     # (قائم) + legacy-utilities/ + diagnostics/
```

> ملاحظة فنية: نظرًا لأن السكربتات تعتمد `Split-Path -Parent $PSScriptRoot` (في PowerShell) و`process.cwd()` أو عمق `..` (في `.mjs`)، فإن نقل أي سكربت **يستلزم** تصحيح حساب الجذر داخله وتحديث `package.json` و`deploy/*` وكل الإشارات النصية.
> **قرار مسؤول:** للحفاظ على القيد «لا تغيير سلوك»، تُنقل السكربتات النشطة مع **ضبط مسار الجذر تلقائيًا** (logger/alin) واختبارها؛ أما السكربتات 내부 المرتبطة بمسار الإصدار (`export-customer-release.ps1` الذي ينسخ سكربتات محددة بالاسم) فتبقى في `scripts/` الجذر لأنه يستخدم `$PSScriptRoot` ويُوزّعها كحزمة مسطّحة.

---

## 15. خطة التنفيذ (خطوات)

1. إنشاء المجلدات الهدف واستخدام `git mv` (يحفظ التاريخ).
2. نقل الوثائق حسب §10–§12 + كتابة فهارس `README.md` لكل فئة.
3. حذف السجلات/المؤقتات/الملفات الحساسة (§5/§12).
4. أرشفة السكربتات المهجورة ونقل السكربتات النشطة إلى مجلداتها مع تصحيح `repoRoot`.
5. تحديث كل المراجع: `package.json`, `deploy/*`, `supabase/README.md`, `docs/README.md`, `README.md`, `eslint.config.js` (النص فقط), وكل cross-links.
6. التحقق: `tsc` + `vitest` + `run-tsx-tests` + `eslint` + فحص الروابط المكسورة.
7. كتابة التقرير النهائي `docs/reports/2026-12-16_report_project-reorganization.md`.

---

## 16. ملاحظات ومخاطر

- **عمل Git الجاري (22 ملفًا معدّلًا)**: لا يُمسّ؛ النقل يستخدم `git mv` فوق الحالة الحالية.
- **المسارات المطلقة**: `docs/archive/misc/deployment-help-session.md`، `.tsc-check.ps1` تم رصدهما.
- **`README.md` الجذر يحوي روابط قديمة** ستصحّح.
- **الوثائق الداخلية كثير منها روابط نسبية** (`../`, `./`)؛ بعد النقل ستحتاج تحديثًا آليًا حسب عمق كل ملف — سيُنفَّذ سكربت تصحيح نسبي.
- **السكربتات ذات المسارات النسبية داخلية**: سيتم تصحيح `repoRoot` في كل `.mjs`/`.ps1` منقول.
- **`video-production/` (1.19GB، غير متتبع في git)** خارج نطاق إعادة التنظيم (أصول وسائط ثقيلة ومنفصلة عن التطبيق) — لا يُحذف.
- **`screenshots/` (12 صورة، غير متتبعة)** مرجع لتصوير الإعلان — يبقى كما هو.
- **`deploy/backups/`, `deploy/supabase-stack/` (غير متتبعة)** بيئة إنتاج محلية — تُستثنى من أي مس.
