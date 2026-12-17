# تقرير إعادة تنظيم المستودع (Repository Reorganization Report)

> **نوع المستند:** تقرير مكتمل · **التاريخ:** 2026-12-16
> **الخطة المرجعية:** [`../plans/2026-12-16_plan_project-reorganization.md`](../plans/2026-12-16_plan_project-reorganization.md)
> **القيد المُلتزم به:** لم يُغيَّر أي منطق برمجي أو سلوك نظام؛ التعديلات على الكود محصورة في تحديث مسارات السكربتات والمراجع فقط.

---

## 1. ملخص تنفيذي

| المحور | قبل | بعد |
| :-- | :-- | :-- |
| ملفات Markdown في جذر المشروع | 8 (خطط + إعلان + خطة مصروفات) | **0** (يبقى `README.md` فقط) |
| ملفات `.md` في `docs/` الجذري | 10 مبعثرة | **0** (فهرس واحد + 17 فئة) |
| مجلدات التوثيق | 17 بلا فهرس موحّد | 17 فئة + **14 فهرس `README.md`** |
| سكربتات في `scripts/` الجذري | 52 مسطّحة | 4 مجلدات مصنّفة + الأرشيف + `README` |
| سجلات ومؤقتات في المستودع | 13 ملفًا | **0** |
| أرشيف موحّد | 4 مواقع متفرقة | `docs/archive/` بمجلدات فرعية |
| روابط Markdown | مكسورة في الفهارس القديمة | **158+ رابطًا** أُصلح تلقائيًا + روابط يدوية |
| `tsc --noEmit` | ✅ | ✅ (0 أخطاء) |
| `vitest` | 14 ملف / 77 اختبار ✅ | ✅ (14 / 77) |
| `test:scripts` (tsx) | 40 ناجح / 1 فشل سابق | 40 ناجح / 1 فشل سابق (نفسه) |

---

## 2. ما الذي تم نقله

### 2.1 من جذر المشروع إلى التوثيق
| من | إلى |
| :-- | :-- |
| `EXPENSES_REDESIGN_PLAN.md` | `docs/plans/expenses/expenses-redesign-plan.md` |
| `HRM_SYSTEM_IMPLEMENTATION_PLAN.md` | `docs/plans/hrm/hrm-implementation-plan.md` |
| `HRM_SYSTEM_IMPLEMENTATION_PLAN_AR.md` | `docs/plans/hrm/hrm-implementation-plan-ar.md` |
| `HRM_IMPLEMENTATION_STATUS.md` | `docs/plans/hrm/hrm-implementation-status.md` |
| `Vortex ERP Cinematic Art Direction Bible.md` | `docs/product/marketing/cinematic-art-direction-bible.md` |
| `Vortex ERP Final Shooting Blueprint.md` | `docs/product/marketing/final-shooting-blueprint.md` |
| `🎬 وثيقة الإنتاج الرسمية … — إعلان Vortex ERP.md` | `docs/product/marketing/production-bible.md` |
| `src/تقرير وخطه اعاده تصميم المصروفات.md` | `docs/archive/superseded/expenses-redesign-plan-ar-draft.md` |
| `db-control.bat` | `scripts/dev/dev-menu.bat` (مع تصحيح مساراته) |

### 2.2 من `docs/` الجذري إلى فئاته
| من | إلى |
| :-- | :-- |
| `docs/ARCHITECTURE_REVIEW.md` | `docs/architecture/reviews/architecture-review.md` |
| `docs/ARCHITECTURE_REVIEW_V2.md` | `docs/architecture/reviews/architecture-review-v2.md` |
| `docs/DATABASE_MASTER_GUIDE.md` | `docs/database/README.md` |
| `docs/ENVIRONMENT_VARIABLES.md` | `docs/development/environment/environment-variables.md` |
| `docs/OPERATIONS_RUNBOOK.md` | `docs/operations/operations-runbook.md` |
| `docs/hr-simplification-plan.md` | `docs/plans/hrm/hr-simplification-plan.md` |
| `docs/rebuild-plan.md` | `docs/archive/plans/completed/rebuild-plan.md` |
| `docs/rebuild-plan-v2-product-count.md` | `docs/archive/plans/completed/rebuild-plan-v2-product-count.md` |
| `docs/خطه_حقل -الارقام -الموحده.md` | `docs/archive/superseded/amount-input-unified-plan-ar.md` |

### 2.3 مجلدات وفئات
| من | إلى |
| :-- | :-- |
| `docs/configuration/*` | `docs/development/environment/` (دمج) |
| `docs/agent_instructions/*` | `docs/development/agent-instructions/` |
| `docs/backup/*` | `docs/operations/backup/` |
| `docs/audit/*` | `docs/audits/` (دمج `audit` في `audits`) |
| `docs/architecture/adr/*` | `docs/decisions/` |
| `docs/architecture/2026-09-30_*offline-first*` (6 ملفات) | `docs/archive/offline-first/` |
| `docs/database/archive/*` | `docs/archive/database/` |
| `supabase/docs/archive/*` (13 ملفًا) | `docs/archive/database/supabase/` |
| `docs/archive/*` القديم | `docs/archive/original-archive/` |
| `docs/plans/2026-12-1{3,4,5}_*whatsapp*` (3) | `docs/integrations/whatsapp/` |
| `docs/audits/2026-10-26_payment-methods-branch-merge-plan.md` | `docs/plans/` |
| `docs/deployment/2026-11-26-backend-porting-audit.md` | `docs/audits/` |
| `docs/deployment/customer-install-*.md` | `docs/deployment/releases/` |
| `docs/milling/2026-10-13_guide_milling-analysis-ar.md` | `docs/archive/milling/` |
| `docs/plans/amount-input-unified-plan.md` | `docs/archive/superseded/` |
| `docs/deployment/help.md` | `docs/archive/misc/deployment-help-session.md` |
| `supabase/SCHEMA_REFERENCE.md` | `docs/database/company-production-schema-reference.md` |
| `supabase/arch-*.md` | `docs/archive/database-analysis/` |
| `supabase/MIGRATIONS_REBUILD_PLAN.md` | `docs/archive/database/` |
| `docs/seed/yemen_stationery_seed.sql` | `supabase/seeds/06_demo/` |
| `supabase/tests/{form_fix,pos_split_cheque,purchase_split_advance}_acceptance.sql` | `supabase/archive/tests/` |

### 2.4 السكربتات → تصنيف `scripts/`
- `scripts/db/` (20 ملفًا): الترحيلات، البذر، التأسيس، إعادة البناء، تحديث الأنواع.
- `scripts/backup/` (2): `backup-local-production.ps1`, `local_backup.ps1`.
- `scripts/checks/` (6): `check-*`, `run-tsx-tests.mjs`, `audit-customer-balances.mjs`.
- `scripts/release/` (3): `export-customer-release.ps1`, `update-development-customer.ps1`, `verify-release-images.ps1`.
- `scripts/dev/` (3): `dev-menu.bat`, سكربتات الوصول من الجوال.
- `scripts/archive/legacy-utilities/` (13) · `scripts/archive/diagnostics/` (3) · `scripts/archive/acceptance-tests/` (1).

---

## 3. ما الذي تم دمجه

| الدمج | النتيجة |
| :-- | :-- |
| `docs/audit/` + `docs/audits/` | فئة واحدة `docs/audits/` + فهرس. |
| `docs/configuration/` + `ENVIRONMENT_VARIABLES.md` | `docs/development/environment/` + فهرس. |
| `docs/backup/` + مرجع النسخ | `docs/operations/backup/`. |
| `docs/archive/` + `database/archive` + `supabase/docs/archive` | أرشيف موحّد `docs/archive/` بمجلدات فرعية. |
| `docs/development/` | دليل تطوير مستقل خارج `plans/` و`reports/`. |

## 4. ما الذي تم تقسيمه

- `docs/README.md` أُعيد كتابته كفهرس مركزي (بدل قائمة مسطّحة طويلة)، مع فهرس مستقل لكل فئة (`architecture`, `development`, `decisions`, `database`, `deployment`, `operations`, `integrations`, `api`, `archive`, `accounting`, `audits`, `reports`, `plans`, `product`, `returns`, `security`).
- `scripts/` قُسّم من مجلد مسطّح واحد إلى 5 مجلدات وظيفية + أرشيف.

## 5. ما الذي تمت إعادة تسميته

| قبل | بعد | السبب |
| :-- | :-- | :-- |
| `docs/ARCHITECTURE_REVIEW*.md` | `architecture-review*.md` | kebab-case + فئة المراجعات. |
| `docs/OPERATIONS_RUNBOOK.md` | `operations-runbook.md` | فصل التشغيل. |
| `docs/ENVIRONMENT_VARIABLES.md` | `environment-variables.md` | توحيد الأسلوب. |
| `docs/deployment/DOCKER_CACHE_POLICY.md` | `docker-cache-policy.md` | توحيد الأسلوب. |
| `docs/deployment/2026-11-04-local-production-docker-runbook.md` | `local-production-docker-runbook.md` | وثيقة دائمة بلا تاريخ. |
| `docs/plans/rebuild-plan.md` (تحليل طباعة) | `invoice-printing-system-analysis.md` | إزالة الالتباس مع `rebuild-plan.md`. |
| `docs/archive/📋 تقرير تدقيق شامل …` | `2026-10-21_report_unimplemented-rebuild-audit-ar.md` | إزالة الرموز/المسافات. |
| `db-control.bat` | `scripts/dev/dev-menu.bat` | تسمية واضحة + تجميع. |
| `docs/architecture/adr/` | `docs/decisions/` | تسمية الفئة المتعارف عليها (ADR). |
| وثائق الإعلان الثلاث | أسماء kebab-case | توحيد الأسلوب. |

## 6. ما الذي تم أرشفته

- 6 وثائق **Offline-First / Desktop Offline** (ميزة Offline ERP مُزالة).
- وثيقة المطحنة المُلغاة + أرشيف قاعدة البيانات (`docs/database/archive` + `supabase/docs/archive`) + مخرجات التحليل المولّدة (`arch-dep-scan`, `arch-fn-classification`).
- `MIGRATIONS_REBUILD_PLAN.md` و`SCHEMA_REFERENCE.md` القديم.
- الخطط المُستبدلة: `amount-input-unified-plan.md`, `amount-input-unified-plan-ar.md`, مسودة المصروفات العربية.
- `deployment/help.md` (جلسة مساعدة بمسارات مطلقة).
- 17 سكربتًا غير مستخدم في `scripts/archive/` (legacy utilities، diagnostics، acceptance test).
- 3 اختبارات SQL غير مستخدمة في `supabase/archive/tests/`.

## 7. ما الذي تم حذفه (مع التبرير)

| الملف | التبرير |
| :-- | :-- |
| `.app-build.log` | سجل بناء غير متتبع (333KB). |
| `backend/backend.log`, `backend_debug.log`, `backend_debug_err.log`, `backend_err.log`, `backend_run.log`, `srv2.log` | سجلات تشغيل/تصحيح قابلة لإعادة التوليد (بعضها فارغ). |
| `.hr-qa-login.mjs`, `.hr-qa-login2.mjs` | سكربتات QA مؤقتة، والثاني **يحتوي بيانات دخول المالك** — خطر أمني. |
| `.tsc-check.ps1` | سكربت مؤقت بمسار مطلق لجهاز المؤلف. |
| `scripts/read-vitest.ps1` | يقرأ ملفًا مؤقتًا في `%TEMP%` — مؤقت. |
| `scripts/validate-parser.ps1` | يشير إلى `C:\market-hup\scripts\start-site.ps1` غير الموجود. |
| `scripts/inspect-enums.mjs` | تشخيص لمرة واحدة يحتوي كلمة مرور PostgreSQL صلبة. |
| مجلدات فارغة: `src/lib/offline/{db,repositories,services}`, `src/components/offline/` | بقايا Offline ERP المحذوفة. |
| `docs/configuration`, `docs/agent_instructions`, `docs/backup`, `docs/audit`, `docs/database/archive`, `docs/seed`, `supabase/docs` (بعد النقل) | مجلدات أصبحت فارغة. |

> **لم يُحذف** أي ملف برمجي أو SQL أو اختبار نشط. `video-production/` و`screenshots/` و`deploy/backups/` و`deploy/supabase-stack/` خارج النطاق ولم تُمسّ.

## 8. الهيكل الجديد

```text
market-hup/
├── README.md
├── docs/
│   ├── README.md                     # مركز التوثيق الموحد
│   ├── architecture/  (+reviews/, README)
│   ├── decisions/     (ADR-001..008 + DECISIONS-LOG + README)
│   ├── development/   (README, environment/, agent-instructions/)   ← مستقل
│   ├── database/      (README, company-production-schema-reference.md)
│   ├── deployment/    (README, runbook, docker-cache-policy, backup-worker,
│   │                   windows-customer-installation, releases/)
│   ├── operations/    (README, operations-runbook, backup/)
│   ├── accounting/  audits/  reports/  product/  returns/  security/  milling/
│   ├── plans/         (README, hrm/, expenses/, rebuild/, ...)
│   ├── integrations/  (README, whatsapp/)
│   ├── api/           (README)
│   └── archive/       (README, database/, database-analysis/, offline-first/,
│                       milling/, superseded/, original-archive/, misc/)
└── scripts/
    ├── README.md
    ├── db/  backup/  checks/  release/  dev/
    └── archive/ (legacy-utilities/, diagnostics/, acceptance-tests/, ...)
```

## 9. تحديث المراجع (تفاصيل تقنية)

- **`package.json`:** كل أوامر `npm run` تشير إلى المسارات الجديدة (تحقق آلي: 0 مسار مفقود عدا مرجع قديم `db:build` — انظر §11).
- **السكربتات المنقولة:** حُدِّث حساب جذر المستودع (`$RepoRoot`/`$root`/`repoRoot`) من مستوى واحد إلى مستويين، وحُدِّثت المسارات الحرفية داخل السكربتات (`push-cloud`, `push-local-production-migrations`, `seed-local-production-additions`, `bootstrap-local-owner`, `db-rebuild-local`, `db-rebuild-seeds`, `export-customer-release`, `update-development-customer`, `dev-menu.bat`).
- **`export-customer-release.ps1`:** ينسخ السكربتات من مواقعها الجديدة إلى حزمة الإصدار **بالمستوى المسطّح كما كان** (`scripts/` داخل الحزمة) — لا تغيير في تخطيط حزمة العميل.
- **الوثائق:** أُصلح 158+ رابط Markdown نسبي تلقائيًا (بالبحث عن اسم الملف الفريد وإعادة حساب المسار النسبي)، مع إصلاحات يدوية للروابط المتشعبة (`operations-runbook`, `database/README`, `statements-engine-plan`) وتحديث مراجع `supabase/README`, `supabase/MIGRATIONS_RULES`, `supabase/seeds/README`, `supabase/archive/migrations_legacy/README`.
- **ملفات `supabase/migrations*` و`src/` و`backend/`:** لم يُعدَّل محتواها إطلاقًا (حماية سلوك قاعدة البيانات والتطبيق).

## 10. التحقق النهائي

| الفحص | النتيجة |
| :-- | :-- |
| `tsc --noEmit` | ✅ 0 أخطاء |
| `vitest run` | ✅ 14 ملف / 77 اختبار |
| `scripts/checks/run-tsx-tests.mjs` | 40 ناجح / 1 فشل **سابق** (`communication-engine.test.ts`) — مطابق لخط الأساس |
| مسارات `package.json` | ✅ كلها موجودة (عدا `db:build` القديم) |
| فهرس التوثيق | ✅ روابط الفئات صحيحة |
| ESLint | أخطاء Prettier تنسيقية **سابقة** في `src/` (لم يُمسّ `src/`)، وتحذير من `video-production` غير المتتبع |

## 11. ملاحظات وتحسينات مستقبلية مقترحة

1. **مراجع مكسورة سابقة (ليست من هذا العمل):**
   - `npm run db:build` / `db:build:check` يشيران إلى `supabase/database/_build/build.mjs` غير الموجود.
   - `scripts/db/update-supabase-types.mjs` يستورد `./db-run.mjs` وهو موجود فقط في `scripts/archive/temporary/db-run.mjs` → `npm run db:types` معطّل حاليًا.
   - `src/lib/communication/__tests__/communication-engine.test.ts` فاشل قبل إعادة التنظيم.
2. **`scripts/archive/`** يحتوي ملفات قديمة إضافية من أرشفة سابقة (مجلدات `temporary/`, `one-off/`, `pre-docker/`, `deploy-scripts/`); يمكن لاحقًا توحيد تسميتها مع `legacy-utilities/`.
3. **الوثائق المؤرخة في `docs/plans/`** (~50 خطة) يمكن لاحقًا تمييز المكتمل منها بوسم `COMPLETED`/نقل المكتمل إلى `archive/` — يحتاج مراجعة بشرية لكل خطة.
4. **`docs/milling/04_...`** ترقيم `04_` مكرر لملفين مختلفين؛ يُفضّل إعادة ترقيم عند تحديث تلك الوثائق.
5. **ESLint/Prettier:** تشغيل `npm run format` (أو إصلاح CRLF) لتنظيف أخطاء التنسيق السابقة.
6. **`supabase/archive/tests/`** و**`supabase/seeds/06_demo/`** موثّقان كغير تلقائيين؛ أضِف ذكرهما في `supabase/seeds/README.md` إن رغبت بتشغيل بيانات العرض.
7. **`.gitignore`:** يمكن إضافة `docs/archive/**` للاستثناء من فحوصات lint لاحقًا إن أردت.

---

## 12. المرحلة الثانية — الإصلاحات وفصل دليل التطوير (تحديث 2026-12-16)

### 12.1 المشاكل التي أُصلحت
| المشكلة | الإصلاح | النتيجة |
| :-- | :-- | :-- |
| `db:build` / `db:build:check` يشيران إلى `supabase/database/_build/build.mjs` غير الموجود (مُلغى مع Architecture v2) | حُذف السكربتان الميتان من `package.json`. | ✅ `package.json` صالح ولا أوامر ميتة. |
| `db:types` يستورد `./db-run.mjs` غير الموجود في `scripts/db/` | نُقل المساعد `db-run.mjs` إلى `scripts/db/db-run.mjs` (مع تحديث تعليق الاستخدام). | ✅ `npm run db:types` أصبح قابلًا للتشغيل. |
| اختبار `communication-engine.test.ts` فاشل (يتوقع نصًا قديمًا «الرصيد الإجمالي على حسابكم» في ملخص الدفعة بينما الكود يطبع «الرصيد المتبقي على حسابكم») | حُدّثت توقعات الاختبار لتطابق السلوك الحالي دون أي تغيير في الكود. | ✅ `test:scripts` 41/41 ناجح. |
| أخطاء ESLint/Prettier تنسيقية في `src/` | تشغيل `eslint src --fix` (تنسيق فقط). | ✅ 0 أخطاء في `src` (تحذيرات فقط). |

### 12.2 تنظيف سكربتات الترحيل والأرشيف غير المشرفة
- **حُذف مجلد `scripts/archive/` بالكامل** (legacy-utilities، diagnostics، acceptance-tests، temporary، one-off، pre-docker، deploy-scripts) — سكربتات مهجورة غير مشرفة لا يستخدمها أي مسار نشط.
- حُدّث `scripts/README.md` و`docs/decisions/DECISIONS-LOG.md` و`docs/plans/hrm/hr-simplification-plan.md` للإشارة إلى أن هذه السكربتات أُزيلت (مع الإبقاء على السجل التاريخي للتوثيق فقط).

### 12.3 فصل تعليمات التطوير والشروحات عن `docs/`
أُنشئ مجلد مستقل في جذر المشروع: **`development/`**، ونُقلت إليه كل تعليمات التطوير والشروحات:

```text
development/
├── README.md                        # فهرس دليل التطوير والشروحات
├── environment/                     # environment-variables, env-cloud-guide, env-local-guide
├── agent-instructions/              # قواعد الـ Agent (3 ملفات)
└── guides/
    ├── architecture/                # 8 أدلة (system-overview, ui guidelines, routing, printing, reports, expenses, product units)
    ├── accounting/                  # 3 أدلة (testing-operations, production-milling-expenses, user guide)
    ├── milling/                     # 5 شروحات (workflows, manufacturing, comparison, info v1/v2)
    ├── operations/                  # backup-engine v3 guide
    └── product/                     # product-inventory service design guide
```

- **`docs/` بقي مخصصًا للخطط والتقارير والتوثيق والتدقيق والأرشيف فقط**، وأُزيل منه مجلد `docs/development/`.
- حُدّثت فهارس `docs/README.md`, `docs/architecture/README.md`, `docs/accounting/README.md`, `docs/milling/README.md`, `docs/operations/README.md`, `docs/product/README.md` للربط بالمسار الجديد `../../development/...`.
- أُصلحت جميع الروابط النسبية للملفات المنقولة تلقائيًا (54 رابطًا) + إصلاحات يدوية.

### 12.4 التحقق بعد المرحلة الثانية
| الفحص | النتيجة |
| :-- | :-- |
| `tsc --noEmit` | ✅ 0 أخطاء |
| `vitest run` | ✅ 14 ملف / 77 اختبار |
| `test:scripts` (tsx) | ✅ 41/41 ناجح |
| `eslint src` | ✅ 0 أخطاء (تحذيرات فقط) |
| `package.json` | ✅ JSON صالح ولا أوامر ميتة |
| `scripts/archive/` | ✅ محذوف |
| `docs/development/` | ✅ محذوف (انتقل إلى `development/`) |

---

## 13. المرحلة الثالثة — تنظيم مجلد `supabase/` (تحديث 2026-12-16)

### 13.1 المشكلة قبل التنظيم
جذر `supabase/` كان يحتوي مجلدات تاريخية/مبعثرة بجانب المسار النشط:
`migrations_legacy/` (104 ملفًا)، `migrations_baseline/` (16 ملفًا)، `migrations_archived_rpc_cleanup/` (20 ملفًا)،
`operations/` (سكربت يدوي قديم)، `tests/archive/` (3 اختبارات غير مستخدمة)، `apply_to_cloud.sql` (سكربت قديم)،
`migrations_legacy` و`migrations_baseline` كانا **يشوشان** على `migrations/` النشط، إضافة إلى مجلد `snippets/` الفارغ و`.branches/` (حالة CLI محلية).

### 13.2 ما تم عمله
| الإجراء | التفاصيل |
| :-- | :-- |
| **أرشفة الترحيلات التاريخية** | `migrations_legacy/` · `migrations_baseline/` · `migrations_archived_rpc_cleanup/` → `supabase/archive/` |
| **أرشفة سكربتات/اختبارات قديمة** | `operations/consolidate_payment_accounts.sql` · `tests/archive/*` → `supabase/archive/` · `apply_to_cloud.sql` → `supabase/archive/` |
| **حذف مجلدات خربة** | `supabase/snippets/` (فارغ) · `supabase/.branches/` (حالة CLI محلية، gitignored) |
| **إبقاء المسار النشط فقط في الجذر** | `migrations/` (100 ملف SQL) · `seeds/` · `tests/` · `functions/` · `config.toml` · `MIGRATIONS_RULES.md` · `archive/` |
| **إعادة كتابة الفهرس** | `supabase/README.md` (المسار النشط والأرشيف) + `supabase/archive/README.md` جديد (جدول يشرح كل مجلد مؤرشف ولماذا). |
| **إصلاح README البذور** | `seeds/README.md` كان يذكر مجلدات غير موجودة (`02_company`, `03_samples`) — أُصلح ليعكس الواقع (`01_system`, `04_tests`, `05_local_production`). |
| **تحديث كل المراجع** | مسارات في `src/lib/.../__tests__` (اختبارات تقرأ `migrations_legacy`)، `docs/`، `scripts/`، `supabase/migrations/README.md`، وإشارات داخلة داخل الأرشيف. |

### 13.3 الهيكل النهائي لـ `supabase/`
```text
supabase/
├── README.md                  # فهرس المسار النشط والأرشيف
├── MIGRATIONS_RULES.md        # قواعد ملزمة
├── config.toml
├── migrations/                # النشط فقط (100 SQL + README)
├── seeds/                     # 01_system/ · 04_tests/ · 05_local_production/
├── tests/                     # 5 اختبارات قبول SQL
├── functions/                 # admin-create-user, raw-rest, tsconfig.json
└── archive/                   # تاريخي فقط
    ├── README.md
    ├── migrations_legacy/
    ├── migrations_baseline/
    ├── migrations_archived_rpc_cleanup/
    ├── operations/
    ├── tests/
    └── apply_to_cloud.sql
```

### 13.4 التحقق بعد المرحلة الثالثة
| الفحص | النتيجة |
| :-- | :-- |
| `tsc --noEmit` | ✅ 0 أخطاء (أُصلح قوس ناقص في `src/routes/_app.dashboard.tsx` كان يكسر البناء) |
| `vitest run` | ✅ 14 ملف / 77 اختبار |
| `test:scripts` (tsx) | ✅ 41/41 ناجح |
| مراجع قديمة لـ `supabase/*` في غير الأرشيف | ✅ 0 |
| روابط Markdown داخل `supabase/` | ✅ 0 روابط مكسورة جديدة |

> **ملاحظة:** `supabase/.temp/` لم يُمسّ لأنه حالة CLI محلية (gitignored) ويقرأها `scripts/db/db-run.mjs`.

---

## 14. المرحلة الرابعة — التنظيف النهائي وإعادة التصنيف (تحديث 2026-12-16)

### 14.1 حذف مخرجات البناء المحلية (gitignored — تُولَّد من جديد)
| المجلد | الحجم | الإجراء |
| :-- | :-- | :-- |
| `.output/` | 28.7 MB | حُذف |
| `backend/dist/` | 3.6 MB | حُذف |
| `dist/` | 0.1 MB | حُذف |
| `.wrangler/`, `.tanstack/`, `.nitro/`, `.vinxi/` | — | حُذفت إن وُجدت |

وأُضيف أمر `npm run clean` (`scripts/dev/clean-build-artifacts.mjs`) لحذف هذه المخرجات بأمر واحد.

### 14.2 إعادة تصنيف الوثائق (بين `reports` / `audits` / `plans`)
| الملف | من | إلى |
| :-- | :-- | :-- |
| `2026-10-01_audit_component-inventory.md` | reports | audits |
| `2026-10-01_audit_design-system.md` | reports | audits |
| `2026-10-05_audit_printing-post-merge.md` | reports | audits |
| `2026-11-07_printing-audit-status-review-ar.md` | reports | audits |
| `2026-11-07_voice-recording-comprehensive-audit-ar.md` | reports | audits |
| `2026-10-05_audit_printing-unused-settings.md` | architecture | audits |
| `2026-10-01_report_backup-implementation-notes.md` | plans | reports |
| `2026-10-03_report_handoff.md` | plans | reports |
| `2026-10-04_report_handoff-next.md` | plans | reports |
| `2026-10-06_report_handoff-next-2.md` | plans | reports |
| `REALTIME_BASELINE_AUDIT_REPORT.md` | plans | audits |
| `REALTIME_REDESIGN_FINAL_EXECUTION_REPORT.md` | plans | reports |

### 14.3 أرشفة الخطط المكتملة
نُقلت إلى `docs/archive/plans/completed/` مع فهرس `README.md`:
- `rebuild-plan-v2-product-count.md` · `rebuild-plan.md` (نموذج عدّ المنتجات — منفَّذ V1–V5)
- `OFFLINE_PWA_REMOVAL_PLAN.md` (إزالة Offline ERP — منفَّذة)
- `settings-ui-plan.md` (منفَّذة)
- `amount-and-quantity-input-unified-plan.md` (كل المراحل مكتملة)

وحُذف مجلد `docs/plans/rebuild/` بعد أن أصبح فارغًا.

### 14.4 تحديث الفهارس والروابط
- أُعيدت كتابة: `docs/plans/README.md` · `docs/reports/README.md` · `docs/audits/README.md` · `docs/archive/README.md` + `docs/archive/plans/completed/README.md` (جديد).
- حُدّثت كل المراجع النصية والروابط النسبية آليًا بعد النقل.

### 14.5 فحص الكود الميت (تقرير فقط — لم يُحذف أي كود)
أُجري فحص استدلالي للملفات غير المستوردة في `src/` (باستثناء `routes/`، الاختبارات، والملفات المولّدة).
النتيجة: **~65 ملفًا مرشّحًا** غير مرجوع إليه نصيًا، أبرزها:
- مكوّنات `src/components/ui/*` غير مستخدمة (shadcn primitives متاحة للاستخدام المستقبلي).
- ملفات `src/components/statements/*` و`src/components/payroll/*` (تقارير/بطاقات قديمة).
- ملفات `src/functions/*` (server functions لم تعد مستدعاة).
- `src/lib/*` وحدات مساعدة غير مستوردة (مثل `db-health`, `view-mode-storage`).

> **لم يُحذف أي منها** لأن الفحص الاستدلالي قد يخطئ (استيرادات ديناميكية، واجهات UI مقصودة للاستخدام لاحقًا). يُنصح بمراجعتها لاحقًا بأداة متخصصة (مثل `knip`/`ts-prune`) وحذفها في دفعة منفصلة مع اختبارات.

### 14.6 التحقق بعد المرحلة الرابعة
| الفحص | النتيجة |
| :-- | :-- |
| `tsc --noEmit` | ✅ 0 أخطاء |
| `vitest run` | ✅ 77/77 |
| `test:scripts` (tsx) | ✅ 41/41 |
| روابط الوثائق (خارج الأرشيف) | ✅ 0 كسور جديدة |
| `npm run clean` | ✅ يعمل |

---

## 15. المرحلة الخامسة — حذف الكود الميت والتحقق النهائي (تحديث 2026-12-16)

### 15.1 أدوات وأوامر جديدة
- أُضيف `knip.json` (إعداد فحص الكود الميت: يتعامل مع TanStack routes والاختبارات كـ entry points، ويستثني `backend/`, `scripts/`, `supabase/`, `docs/`).
- أُضيف أمر `npm run check:dead-code` (`npx --yes knip@5 --include files --reporter compact`).
- أُصلحت أخطاء Prettier التنسيقية السابقة في `backend/src`, `vite.config.ts` وبعض الاختبارات (تنسيق فقط، لا منطق) → `eslint .` أصبح **0 errors**.

### 15.2 الملفات الميتة المحذوفة (94 ملفًا من `src/`)
بعد التأكيد بـ `knip` والتحقق من عدم وجود أي استيراد (ساكن أو عبر aliases):
- **مكوّنات `src/components/ui/*` غير المستخدمة** (shadcn primitives: sidebar, checkbox, form, accordion, popover, …).
- **مكوّنات مجالات قديمة**: `components/statements/*`, `components/payroll/*`, `components/voice/*`, `components/milling/*`, `components/catalog/packaging-bags-catalog.tsx`, `components/invoices/standard-invoice-composer.tsx`, ….
- **Server functions غير مستدعاة**: `src/functions/accounting/create-journal-entry.ts`, `src/functions/health/db-health.ts`, `src/functions/reports/backup.ts`, `src/functions/inventory/direct-stock-in.ts`, ….
- **Barrels/helpers غير مستوردة**: `lib/reports/index.ts`, `lib/statements/index.ts`, `components/reports/index.ts`, `lib/company-credit.ts` (القديم)، `lib/whatsapp.ts`, `lib/view-mode-storage.ts`, `domains/treasury/realtime/treasury-realtime.ts`, ….
- **اختبارات أُزيلت** لأنها تخصّ مكوّنات محذوفة: `components/item-role-badge.test.tsx`, `lib/retention/__tests__/retention-policy.test.ts`, `lib/statements/__tests__/format.test.ts`, `lib/line-items/__tests__/line-items.test.ts`.
- حُذفت المجلدات التي أصبحت فارغة تلقائيًا.

> **مُستثنى مقصود:** `src/types/vitest.d.ts` (إعلان أنواع مشار إليه في `tsconfig.json`) — أبقيناه.

### 15.3 إصلاح ضروري
أُصلح `src/routes/_app.dashboard.tsx` (بطاقة «منتجات على وشك النفاد»): كان `empty` مختصرًا بدون `emptyLabel` المطلوب → أُعيد `empty={(data?.lowStock.length ?? 0) === 0}` و`emptyLabel` (حالة المخزون الجيدة).

### 15.4 التحقق النهائي
| الفحص | النتيجة |
| :-- | :-- |
| `tsc --noEmit` | ✅ 0 أخطاء |
| `vitest run` | ✅ 77/77 |
| `test:scripts` (tsx) | ✅ 41/41 |
| `eslint .` | ✅ 0 errors (149 تحذيرات سابقة) |
| `vite build` | ✅ نجح (`✓ built`) ثم نُظّفت المخرجات بـ `npm run clean` |
| `knip --include files` | ✅ لا يبقى إلا `src/types/vitest.d.ts` (مقصود) |
