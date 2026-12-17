# خطة تنفيذ نظام الموارد البشرية (HRM) — Vortex ERP

> **نوع المستند:** خطة معمارية وتنفيذية (تحليل فقط — بلا كود، بلا ترحيلات)
> **الحالة:** مقترحة · **التاريخ:** 2026-12-07
> **الجهة المالكة:** هندسة حلول ERP
> **النطاق:** تصميم وحدة موارد بشرية أصلية (HRM) لنظام Vortex ERP، متكاملة تكاملاً كاملاً مع محرك المحاسبة القائم ومنظومة التصميم.

---

## فهرس المحتويات

1. [الملخص التنفيذي](#1-الملخص-التنفيذي)
2. [تحليل المشروع الحالي](#2-تحليل-المشروع-الحالي)
3. [نطاق وحدة الموارد البشرية](#3-نطاق-وحدة-الموارد-البشرية)
4. [المتطلبات التجارية](#4-المتطلبات-التجارية)
5. [المتطلبات الوظيفية](#5-المتطلبات-الوظيفية)
6. [خطة تصميم قاعدة البيانات](#6-خطة-تصميم-قاعدة-البيانات)
7. [هيكل التنقل](#7-هيكل-التنقل)
8. [قائمة الصفحات الكاملة](#8-قائمة-الصفحات-الكاملة)
9. [إرشادات واجهة المستخدم وتجربة المستخدم](#9-إرشادات-واجهة-المستخدم-وتجربة-المستخدم)
10. [علاقات الوحدة بكل وحدات النظام](#10-علاقات-الوحدة-بكل-وحدات-النظام)
11. [تكامل الرواتب مع المحاسبة](#11-تكامل-الرواتب-مع-المحاسبة)
12. [مراجعة دليل الحسابات](#12-مراجعة-دليل-الحسابات)
13. [الأدوار والصلاحيات](#13-الأدوار-والصلاحيات)
14. [التقارير](#14-التقارير)
15. [مراحل التنفيذ](#15-مراحل-التنفيذ)
16. [المخاطر والحالات الحدية](#16-المخاطر-والحالات-الحدية)
17. [ترتيب التطوير الموصى به](#17-ترتيب-التطوير-الموصى-به)

---

## 1. الملخص التنفيذي

يُعدّ **Vortex ERP** اليوم نظاماً تجارياً أولاً (**commerce-first ERP**) بنواة معاملاتية ناضجة (نقطة البيع، المبيعات، المشتريات، المخزون، الخزينة، المصروفات، الإنتاج، الطحن) وبمحرك **محاسبة قيد مزدوج حقيقي** (`accounts`, `journal_entries`, `journal_lines`, `fiscal_periods`) لا يُكتب فيه إلا عبر خدمة الباك إند `AccountingService` — ولم يُكتب فيه أبداً عبر SQL عشوائي. وقد نُقل منطق الأعمال عمداً من PostgreSQL إلى باك إند NestJS/Fastify، ولم يبقَ للترحيلات إلا المخطط والقيود والفهارس وRLS ومشغّلات سلامة البيانات.

لذلك يجب بناء وحدة الموارد البشرية (HRM) **كنطاق من الدرجة الأولى داخل هذه المعمارية**، لا كتطبيق مصغّر موازٍ:

- **نموذج محاسبي واحد.** كل حدث رواتب يتحوّل إلى قيد يومية متوازن يُنشأ عبر `AccountingService.createJournalEntryInner`، يحمل `source_type` / `source_id` يشير إلى مستند HR. لا دفتر خاص بـ HR، ولا أرصدة ظلّية.
- **نموذج هوية واحد.** الموظفون بيانات رئيسية للموارد البشرية؛ والمستخدمون هويات مصادقة. يُربط بينهما ولا يُدمجان. الرواتب **ليست** نظام صلاحيات.
- **منظومة تصميم واحدة.** كل شاشات HR تُركَّب من `ListPage` و`RecordsView` و`DataTable` و`Modal` و`FormGrid`/`FormSection` و`StatusBadge` و`AmountInput` و`Pagination` والتوكنز القائمة. لا جداول ولا نوافذ ولا لوحات ألوان مخصصة.
- **سجل تنقل واحد.** صفحات HR تُسجَّل مرة واحدة في `ROUTE_REGISTRY` وتُحمى مرة واحدة في `ROUTE_ACCESS`؛ والقائمة الجانبية والبحث الشامل ولوحة الأوامر كلها تُشتق من المصدر نفسه.

**أهم نتيجة معمارية.** الرواتب هي سير العمل الوحيد في ERP الذي يتقاطع في الوقت نفسه مع *الموظفين* (بيانات رئيسية)، و*الحضور* (عمليات يومية)، و*الالتزامات القانونية* (خصوم)، و*الخزينة* (مدفوعات)، و*المحاسبة* (استحقاق + تسوية). لذلك تقع HR في سلّم الاعتماديات (ADR-007) **فوق الخزينة (L10)** — وهي **نطاق HR جديد بمستوى L13** يجوز له استدعاء `accounting` و`treasury`، ولا يُستدعى إلا من طبقة النقل والتقارير. ووضعه في مستوى أدنى يخلق اعتماداً صاعداً ويخالف المعمارية.

**أهم فجوة.** لا يملك `journal_lines` حالياً **بعد مركز تكلفة أو مشروع**. مراكز التكلفة موجودة فقط داخل وحدة المصروفات (`expense_cost_centers`). ولأن الرواتب يجب أن تكون قابلة للتوزيع على الإدارات/الفروع/مراكز التكلفة لأغراض التقارير الإدارية، فإن المرحلة 6 يجب أن تضيف **`cost_center_id` (و`project_id`) قابلاً للـ NULL إلى `journal_lines`** عبر ترحيل *للمخطط فقط* — بلا منطق أعمال، بما يتوافق مع ADR-008.

**شكل التسليم.** سبع مراحل تدرّجية (بيانات التنظيم → العقود → الحضور والانصراف → الإجازات → محرك الرواتب → محاسبة الرواتب → المدفوعات/السلف/التقارير)، كل مرحلة قابلة للتسليم مستقلاً، وكل مرحلة تُغلق ببوابات الجودة القائمة في المشروع (`npm run lint`، بناء الباك إند، اختبارات الوحدات + اختبارات المعاملات).

---

## 2. تحليل المشروع الحالي

### 2.1 المكدّس التقني (موثّق)

| الطبقة | التقنية | الدليل |
| :--- | :--- | :--- |
| الواجهة | React 19، TanStack Start / Router (مسارات مبنية على الملفات) | `package.json`، `src/routes/*` |
| واجهة المستخدم | Tailwind CSS v4، shadcn/ui (New York)، Radix، Lucide، Recharts، Sonner | `src/components/ui/*`، `src/components/vortex-ui/*` |
| الحالة / البيانات | TanStack React Query، تحقق عبر Zod | `src/hooks/*`، `backend/**/dto/*` |
| الباك إند | **NestJS + Fastify مستقل** (`backend/`)، وحدات سداسية، `nestjs-zod`، Swagger | `backend/src/app.module.ts`، `docs/architecture/NESTJS_MIGRATION_MASTER_PLAN.md` |
| الوصول للبيانات | Pool `pg` + أنواع Kysely، `withTransaction` كوحدة عمل، `withSavepoint` | `backend/src/core/database/*`، ADR-003/004 |
| قاعدة البيانات | PostgreSQL (Supabase) — مخطط وقيود وفهارس وRLS ومشغّلات سلامة فقط | `supabase/migrations/*`، ADR-002/008 |
| المصادقة | Supabase Auth (JWT) → `SupabaseAuthGuard` → `ServerSession` | `backend/src/core/auth/*` |
| الترجمة | مزوّد مخصص، قواميس عربي/إنجليزي، اتجاه RTL/LTR أثناء التشغيل | `src/lib/i18n.tsx` |
| الطباعة | بيانات مستند موحّدة + سجل قوالب + PDF | `src/lib/templates/*`، `src/lib/printing/*` |

### 2.2 وحدات الباك إند المنفّذة بالفعل

`identity`, `catalog`, `accounting`, `stock`, `inventory`, `sales`, `treasury`, `purchasing`, `expenses`, `production`, `milling`, `reports` (انظر `backend/src/app.module.ts`). وكل وحدة تتبع البنية الداخلية نفسها:

```
backend/src/modules/<domain>/
├── <domain>.module.ts
├── controllers/        # طبقة نقل رقيقة: guard + zod DTO + نداء الخدمة
├── services/           # حالات الاستخدام، حدود المعاملة (withTransaction)
├── domain/             # قواعد نقية (بلا إطار عمل، بلا SQL)
├── infrastructure/     # المستودعات — المكان الوحيد الذي يعيش فيه SQL
└── dto/                # schemas nestjs-zod + كلاسات مشتقة
```

تصل الواجهة إلى الباك إند عبر `src/lib/api/nest-client.ts` (حقن JWT Bearer، `ApiResponse<T>` مُنمّطة، `ApiError` بالرمز/الرسالة/التفاصيل). ويجب أن تمتد وحدة HR على **هذا** العميل، لا على `supabase.rpc`.

### 2.3 محرك المحاسبة (عقود موثّقة)

| الكائن | الأعمدة الرئيسية | ملاحظات |
| :--- | :--- | :--- |
| `accounts` | `code varchar(20)`، `name_ar`، `account_type` (`ASSET`/`LIABILITY`/`EQUITY`/`REVENUE`/`EXPENSE`)، `parent_id`، `is_system`، `is_postable`، `is_active`، `requires_reconciliation`، `costing_scope` | **أكواد الحسابات عقود** يستهلكها منطق الترحيل. |
| `journal_entries` | `entry_number`، `entry_date`، `memo`، `status` (`DRAFT`/`POSTED`/`REVERSED`)، `source_type`، `source_id`، `is_system`، `reverses_id`، `total_debit`، `total_credit` | القيد `journal_posted_has_totals` يشترط قيداً مُرحّلاً متوازناً وغير صفري. |
| `journal_lines` | `entry_id`، `account_id`، `debit`، `credit`، `memo`، `partner_type`، `partner_id` | قيد الجهة الواحدة مُطبَّق؛ **لا يوجد عمود مركز تكلفة اليوم**. |
| `fiscal_periods` | `fiscal_year`، `period_no`، `start_date`، `end_date`، `status` (`OPEN`/`CLOSED`) | `assertPeriodOpen` يمنع الترحيل في فترة مقفلة؛ ويُسمح بالتواريخ خارج أي فترة معرّفة. |

عقد الترحيل في الكود: `AccountingService.createJournalEntry(session, dto)` → `createJournalEntryInner(tx, session, dto)` — يتحقق من المذكرة، و≥ سطرين، ولا سطر ثنائي الجهة، وعدم سالبية المبالغ، و**التوازن**، وفترة مفتوحة، ويحل أكواد الحسابات، ويُسنِد رقم `JE-YYYYMMDD`، ويكتب التدقيق. القيود اليدوية مقصورة على `owner|manager|accountant`؛ والقيود النظامية تمرّ بـ `isSystem: true`. والعكس عبر `reverseJournalEntryInner` (سبب مطلوب، و`POSTED` فقط).

### 2.4 الهوية والأدوار والوصول

- تعداد `app_role` = `owner | manager | accountant | cashier | warehouse`. **لا يوجد دور HR** اليوم.
- تخويل المسارات مركزي: `ROUTE_REGISTRY` (بيانات وصفية، أدوار، moduleId) → `ROUTE_ACCESS` (قواعد احتياطية) → `canAccessRoute()`؛ والقائمة الجانبية والبحث الشامل ولوحة الأوامر كلها تُشتق منه. المسارات غير المعروفة **تُرفض افتراضياً**.
- حجب الوحدات: `SYSTEM_MODULES` في `src/lib/modules.tsx` (المعرّفات: `core`, `pos`, `purchases`, `expenses`, `analytics`, `multi_warehouse`, `batches`, `milling_operations`, `advanced_accounting`, …) مع `dependencies` و`navItems` و`routes`؛ والباقات (`starter`/`professional`/`enterprise`) تختار الوحدات.
- تخويل الباك إند قائم على القدرات (`authorize(session, capability, resource)`، ADR-005) مع RLS كدفاع في العمق.

### 2.5 نقاط التلامس الحالية مع «الموظف» (يجب التوفيق بينها لا تكرارها)

| نقطة التلامس | الحالة الحالية | الأثر على HR |
| :--- | :--- | :--- |
| `expense_entries.employee_id uuid` | يقبل NULL، **بلا FK** (لأن HR لم يكن موجوداً) | إضافة FK إلى `hr_employees(id)` فور إنشائها؛ ويبقى قابلاً للـ NULL للصفوف القديمة. |
| تعداد `expense_entries.payee_type` | يشمل `EMPLOYEE`؛ و`expense_entry_type` يشمل `EMPLOYEE` و`ADVANCE` | تعويضات الموظفين والسلف تمرّ بالفعل عبر المصروفات. ويجب ألا **تكرّرها** الرواتب. |
| `expense_ledger_account_mappings` | `EMPLOYEE_PAYABLE` → الحساب `2221` (مصروفات مستحقة) | يجب أن يستخدم صافي الرواتب حساباً فرعياً مستقلاً (انظر §12)، لا `2221` المشترك. |
| `expense_cost_centers`، `expense_projects` | جداول مستقلة تستخدمها بنود المصروفات | **تُعاد استخدامها كبعد مراكز التكلفة/المشاريع لـ HR.** لا تُنشأ `hr_cost_centers`. |
| `warehouses` | `name`، `code`، `address`، `is_default`، `is_active` — وهي **جدول الفرع** الفعلي | الموظف يُحال إلى فرع عبر `warehouse_id`. |
| `company_settings` (صف وحيد `id=1`) | ملف الشركة، العملة، الترقيم، كتل JSON للميزات | إعدادات HR تعيش هنا ككتلة JSON باسم `hr`، بما يتسق مع `catalog_modules`. |
| التوثيق | `development/guides/architecture/2026-09-30_guide_expenses-module.md` §7 ينص صراحةً: *«تعويضات الموظفين … لا يوجد ربط بالأجور لأن بنية HR غير موجودة»* | هذه الخطة تغلق هذه الفجوة الموثّقة. |

### 2.6 ترقيم المستندات والترجمة

يعرّف `src/lib/document-numbering.ts` الأقسام `sales | purchase | inventory | production | milling | receipts | payments | finance | general`. ويحتاج HR عائلة بادئات خاصة (`PAY`, `ADV`, `LOAN`, `LV`, `OT`) — إما قسم `hr` جديد أو ربطاً موثّقاً بقسم `finance`؛ انظر §7.4. ومفاتيح الترجمة مسطّحة بنقاط (`nav.*`، `common.*`، `expenses.*`)؛ ويضيف HR مساحة `hr.*` إضافة إلى `nav.section.hr`.

---

## 3. نطاق وحدة الموارد البشرية

### 3.1 داخل النطاق

| مجال القدرة | مشمول | ملاحظات |
| :--- | :--- | :--- |
| هيكل التنظيم | الإدارات (شجرة)، الوظائف/المسميات، الفروع (عبر المستودعات)، ربط مراكز التكلفة | الإدارات تُربط اختيارياً 1:1 بـ `expense_cost_centers` لتحقيق تكافؤ التقارير. |
| البيانات الرئيسية للموظف | البيانات الشخصية، الرقم الوطني، جهات الاتصال، بيانات البنك، تواريخ التعيين/الإنهاء، حالة التوظيف | أعمدة حساسة محمية (انظر §13.4). |
| عقود العمل | أنواع العقود، البداية/النهاية، فترة التجربة، الإشعار، أساس الراتب، التعديلات | التعديلات مستندات مُصدَّرة بإصدارات، لا تعديلات صامتة. |
| هيكل التعويضات | مكوّنات الراتب (استحقاق / استقطاع / مساهمة المنشأة)، إسنادات الموظف، السريان الزمني | أنواع المكوّنات بيانات وليست كوداً — لأن النسب القانونية تتغير. |
| الوقت والحضور | الورديات، الجداول، الحضور اليومي، البصمات/الإدخال اليدوي، الوقت الإضافي، التأخير، الغياب | الإدخال اليدوي أولاً؛ وتكامل الأجهزة/API لاحقاً. |
| إدارة الإجازات | أنواع الإجازات، الاستحقاقات، الاستحقاق التدريجي، الأرصدة، الطلبات، سير الاعتماد | الإجازات تغذّي الرواتب (إجازة غير مدفوعة، تسييل). |
| الأعياد والعطلات | تقويم العطلات الرسمية/عطلات الشركة، لكل فرع | يقود حساب أيام العمل للتناسب والوقت الإضافي. |
| الرواتب | الفترات، التشغيلات، الحساب، المراجعة، الاعتماد، الترحيل، الدفع، العكس | القلب المالي للوحدة. |
| محاسبة الرواتب | الاستحقاق، الالتزامات القانونية، التسوية، السلف/القروض، مكافأة نهاية الخدمة | عبر `AccountingService` فقط. |
| السلف والقروض | قروض الموظفين، الأقساط، السلف وسط الدورة، الاسترداد من الرواتب | أصل مدين، وليس مصروفاً. |
| إنهاء الخدمة | الاستقالة، الفصل، انتهاء العقد، المخالصة، التسوية النهائية، مكافأة نهاية الخدمة | يولّد تشغيل رواتب نهائياً وتسوية للالتزام. |
| مستندات الموظف | العقود، الهويات، الشهادات، تنبيهات الانتهاء | حاوية تخزين + جدول بيانات وصفية. |
| عُهد الموظف | تسليم/استرجاع أصول الشركة، إقرار العهدة | يرتبط بـ `fixed_assets` حين يكون الأصل مرسَملاً. |
| الأداء (خفيف) | دورات التقييم، التقديرات، الأهداف (مفتاح وحدة اختياري) | متعمّد أن يكون محدوداً؛ ليس حزمة مواهب كاملة. |
| التقارير ولوحات المتابعة | الرواتب، الحضور، عدد الموظفين، التكاليف، القانونية، المطابقة | يستخدم عقود محرك التقارير القائمة. |
| الصلاحيات | مصفوفة القدرات، حراس المسارات، سرية الرواتب | يمتد على نموذج الأدوار القائم؛ انظر §13. |

### 3.2 خارج النطاق صراحةً (لهذه الخطة)

- التوظيف / نظام تتبع المتقدمين (ATS)، بوابات الانضمام، نظام إدارة التدريب (LMS)، أطر الكفاءات.
- حزمة الأداء/المواهب الكاملة (9-box، التعاقب الوظيفي، قياس التعويضات المرجعية).
- مشغّلات أجهزة البصمة البيومترية (يُصمَّم فقط عقد استقبال البيانات).
- محركات الالتزامات القانونية متعددة الدول — النموذج يدعم نطاقاً قانونياً واحداً لكل شركة، والنسب بيانات.
- تطبيق الخدمة الذاتية للموظف على الجوال (يُصمَّم كامتداد لاحق، وليس في الإصدار الأول).

### 3.3 مبادئ التصميم

1. **الموظفون ≠ المستخدمون.** قد يوجد موظف بلا حساب دخول (عمالة المستودع، السائقون). وقد يوجد مستخدم بلا سجل موظف (محاسب خارجي). الربط اختياري وصريح.
2. **مستندات لا صفوفاً.** الحضور والإجازات والرواتب والإنهاء تتبع نمط المستند في المشروع: رأس + بنود + آلة حالات + أثر تدقيق، ولا تُعدَّل إلا عبر حالات الاستخدام.
3. **السريان الزمني.** العقود وهياكل الرواتب ونسب المكوّنات تحمل `effective_from` / `effective_to`؛ والتاريخ لا يُستبدل أبداً.
4. **المال `numeric(18,2)` والنسب `numeric(9,4)`.** لا أرقام عشرية عائمة (floats) في أي موضع من الرواتب.
5. **اللاتكرار (Idempotency).** كل نداء ترحيل/دفع يقبل `idempotencyKey`؛ والطلب المعاد لا يُرحّل مرتين.
6. **عدم القابلية للتعديل بعد الترحيل.** تشغيل الرواتب المُرحَّل يُعكس ولا يُعدَّل — على غرار المصروفات وقيود اليومية.

---

## 4. المتطلبات التجارية

| المعرّف | المتطلب | التبرير | الأولوية |
| :--- | :--- | :--- | :--- |
| BR-01 | الحفاظ على سجل موظفين واحد يشترك فيه الرواتب والمصروفات وعهد الأصول. | هوية الموظف اليوم نص/معرّف حر بلا FK؛ والسجلات المكررة تكسر تقارير التكلفة. | P0 |
| BR-02 | يجب أن تُنتج الرواتب قيود يومية متوازنة تلقائياً عند الترحيل. | قيود الرواتب اليدوية أكبر مصدر لأخطاء إقفال الشهر في ERP التجارية. | P0 |
| BR-03 | الالتزامات القانونية (التأمينات الاجتماعية للموظف وللمنشأة، ضريبة الدخل) تُتابع كخصوم حتى السداد. | الامتثال القانوني ورؤية التدفق النقدي. | P0 |
| BR-04 | يجب أن تكون الرواتب قابلة للتوزيع على الإدارة/الفرع/مركز التكلفة. | التقارير الإدارية واستيعاب تكلفة الإنتاج/الطحن (الحسابان `5251` و`5351`). | P0 |
| BR-05 | السلف والقروض تخفض صافي الأجر تلقائياً وتُطفئ الذمة المدينة. | يمنع الإقراض خارج الدفاتر والمصروفات الوهمية. | P0 |
| BR-06 | لا تُسجَّل الرواتب مرتين — مرة كتشغيل رواتب ومرة كمصروف. | ازدواج احتساب الرواتب فشل شائع في ERP. | P0 |
| BR-07 | الحضور والإجازات والوقت الإضافي قابلة للتدقيق لكل يوم ولكل موظف. | النزاعات والتفتيش القانوني. | P1 |
| BR-08 | بيانات الرواتب لا تظهر إلا للأدوار المصرّح لها، ويُفرض ذلك من الخادم. | السرية؛ وRLS وحدها لا تعبّر عن سرية على مستوى العمود في جدول مشترك. | P0 |
| BR-09 | فترات الرواتب تحترم قفل الفترة المالية. | الترحيل في فترة مقفلة ممنوع أصلاً بـ `assertPeriodOpen`. | P0 |
| BR-10 | قسائم الرواتب وسجلات الرواتب تُطبع بالعربية والإنجليزية وواعية بـ RTL. | محرك الطباعة القائم والتزام الواجهة ثنائية اللغة. | P1 |
| BR-11 | الإنهاء يحسب التسوية النهائية متضمنةً تسييل الإجازات ومكافأة نهاية الخدمة. | التعرض القانوني عند الخروج. | P1 |
| BR-12 | كل إجراء رواتب قابل للنسبة في `audit_logs`. | تكافؤ الحوكمة مع المبيعات/المصروفات. | P0 |

### 4.1 قواعد الأعمال (معيارية)

| القاعدة | النص |
| :--- | :--- |
| BR-R1 | لا يُرحَّل تشغيل رواتب إلا إذا كانت فترته `OPEN` وحالته `APPROVED`. |
| BR-R2 | التشغيل المُرحَّل لا يُعدَّل؛ يُعكس فقط (عكس كامل، بسبب)، ثم يُعاد التشغيل. |
| BR-R3 | صافي الأجر = Σ الاستحقاقات − Σ استقطاعات الموظف. ولا يكون سالباً أبداً؛ والنتيجة السالبة خطأ تحقق حاجب. |
| BR-R4 | مساهمات المنشأة مصروفات وخصوم، وليست استقطاعات من الموظف أبداً. |
| BR-R5 | استرداد السلفة/القرض في التشغيل لا يتجاوز الرصيد المستحق. |
| BR-R6 | عقد نشط واحد لكل موظف في أي لحظة (التداخل مرفوض بقيد/تحقق). |
| BR-R7 | الموظف المُنهى لا يظهر في تشغيل تبدأ فترته بعد تاريخ الإنهاء، إلا في تشغيل التسوية النهائية. |
| BR-R8 | الحضور الخاص بفترة رواتب مقفلة يصبح للقراءة فقط. |
| BR-R9 | ترحيل الرواتب يُنشئ قيداً واحداً بالضبط لكل تشغيل (استحقاق)، وقيداً لكل حدث دفع. وإعادة الترحيل مستحيلة (فرادة `source_type`+`source_id`). |
| BR-R10 | العملة تتبع `company_settings`؛ ويحفظ التشغيل لقطة عملة للدقة التاريخية. |

---

## 5. المتطلبات الوظيفية

### 5.1 التنظيم

- **FR-ORG-1** إنشاء/تعديل الإدارات بهرمية أب (آمنة من الدوران)، والمدير، وربط اختياري بمركز تكلفة.
- **FR-ORG-2** إنشاء/تعديل الوظائف مع الإدارة والدرجة ونطاق راتب افتراضي (معلوماتي).
- **FR-ORG-3** إسناد الموظف إلى فرع (مستودع) وإدارة؛ وقائمة الفروع تُقرأ من `warehouses`.

### 5.2 الموظفون والعقود

- **FR-EMP-1** ملف الموظف: الكود (مرقّم تلقائياً `EMP-0001`)، الأسماء (عربي/إنجليزي)، الرقم الوطني، تاريخ الميلاد، الجنس، الحالة الاجتماعية، الهاتف، البريد، العنوان، جهة اتصال للطوارئ، اسم البنك/IBAN/الحساب، تاريخ التعيين، الحالة (`DRAFT`، `ACTIVE`، `ON_LEAVE`، `SUSPENDED`، `TERMINATED`).
- **FR-EMP-2** ربط اختياري بمستخدم مصادقة (`user_id`)، واحد لواحد، فريد حين يوجد.
- **FR-EMP-3** مرفقات مستندات بالنوع والرقم وتواريخ الإصدار/الانتهاء وتنبيهات الانتهاء.
- **FR-EMP-4** العقود: النوع (`PERMANENT`، `FIXED_TERM`، `PART_TIME`، `CONTRACTOR`)، البداية/النهاية، التجربة، مدة الإشعار، دورية الأجر، الراتب الأساسي، العملة، ساعات العمل.
- **FR-EMP-5** تعديلات العقد تُنشئ إصداراً جديداً بـ `effective_from`؛ والإصدار السابق يُغلق ولا يُحذف أبداً.
- **FR-EMP-6** هيكل الراتب: إسناد مكوّنات بمبالغ/نسب وتواريخ سريان؛ وإجمالي الأجر يُحسب ولا يُكتب يدوياً.

### 5.3 الوقت والحضور والورديات والعطلات

- **FR-TIME-1** تعريف الورديات (البداية، النهاية، الاستراحة، دقائق السماح، نمط عطلة الأسبوع، علم عبور منتصف الليل).
- **FR-TIME-2** إسناد الجداول لكل موظف لكل نطاق تواريخ؛ مع وردية افتراضية احتياطية.
- **FR-TIME-3** تسجيل الحضور اليومي: حاضر، غائب، متأخر (بالدقائق)، انصراف مبكر، نصف يوم، عمل في عطلة، عن بعد.
- **FR-TIME-4** الإدخال اليدوي بسبب + معتمد؛ وعقد استيراد جماعي للأجهزة (لاحقاً).
- **FR-TIME-5** طلبات الوقت الإضافي بمعامل واعتماد؛ والوقت الإضافي المعتمد يصبح مكوّن استحقاق في الرواتب.
- **FR-TIME-6** تقويم العطلات لكل فرع؛ يُستخدم في التناسب وتصنيف الوقت الإضافي.

### 5.4 الإجازات

- **FR-LEV-1** أنواع الإجازات (سنوية، مرضية، غير مدفوعة، أمومة، طارئة) مع علم مدفوعة/غير مدفوعة وقاعدة استحقاق (شهري/سنوي، حد الترحيل).
- **FR-LEV-2** الاستحقاق والرصيد لكل موظف لكل سنة، مع دفتر استحقاقات/استهلاكات/تسويات.
- **FR-LEV-3** سير الطلب: `DRAFT → SUBMITTED → APPROVED | REJECTED → CANCELLED`.
- **FR-LEV-4** الاعتماد يتحقق من الرصيد والتداخل والحد الأدنى للعمالة (اختياري) وتواريخ الحظر.
- **FR-LEV-5** أيام الإجازة غير المدفوعة تخفض أيام الأجر المستحقة في التشغيل؛ والتسييل استحقاق لمرة واحدة.

### 5.5 الرواتب

- **FR-PAY-1** فترة الرواتب (شهرية افتراضياً) بالبداية/النهاية وتاريخ الدفع، وحالة مستقلة عن `fiscal_periods` (لكن الترحيل يفحص القفل المالي).
- **FR-PAY-2** تشغيل الرواتب: `DRAFT → CALCULATED → REVIEWED → APPROVED → POSTED → PAID → CLOSED` (+ `CANCELLED`، `REVERSED`).
- **FR-PAY-3** محرك الحساب: التناسب بأيام الأجر، المكوّنات الثابتة والنسبية، الوقت الإضافي، البدلات، الاستقطاعات، المساهمات القانونية، أقساط القروض، المتأخرات.
- **FR-PAY-4** التفصيل على مستوى السطر: كل مبلغ قابل للتتبع إلى المكوّن أو الحضور أو التعديل.
- **FR-PAY-5** التعديلات اليدوية (مكافأة، جزاء، تصحيح) تتطلب سبباً واعتماداً؛ وهي بنود لا تعديلات على القيم المحسوبة.
- **FR-PAY-6** شاشة المراجعة تُظهر الاستثناءات: صافي سالب، بيانات بنك ناقصة، عقد مفقود، حضور صفري، استرداد قرض زائد.
- **FR-PAY-7** الترحيل يولّد قيد الاستحقاق ويُجمّد التشغيل.
- **FR-PAY-8** الدفع يولّد قيود التسوية حسب طريقة الدفع (نقد/بنك/محفظة/شيك) عبر الخزينة.
- **FR-PAY-9** توليد قسيمة راتب لكل موظف، قابلة للطباعة وPDF، ثنائية اللغة.

### 5.6 القروض والسلف والإنهاء

- **FR-LOAN-1** القرض: الأصل، الأقساط، فترة البداية، الفائدة (اختيارية، افتراضي 0)، الحالة.
- **FR-LOAN-2** الصرف يقيّد مدين ذمة الموظف / دائن النقدية-البنك.
- **FR-LOAN-3** كل تشغيل رواتب يسترد القسط المجدول ويقيّد الذمة دائنة.
- **FR-LOAN-4** السداد المبكر وإعادة الهيكلة مدعومان مع التدقيق.
- **FR-TERM-1** مستند الإنهاء: النوع، آخر يوم عمل، السبب، قائمة المخالصة.
- **FR-TERM-2** تشغيل التسوية النهائية: راتب غير مدفوع، تسييل إجازات، مكافأة نهاية الخدمة، تخليص القروض، إرجاع العهد.
- **FR-TERM-3** الإنهاء يمنع الرواتب المستقبلية ويعطّل المستخدم المرتبط (اختياري، مدقّق).

### 5.7 الأصول والأداء

- **FR-AST-1** إسناد أصول الشركة (من `fixed_assets` أو نص حر للأصناف منخفضة القيمة) إلى موظف مع تواريخ التسليم/الإرجاع والحالة.
- **FR-AST-2** إقرار عهدة قابل للطباعة؛ والعهد غير المُرجعة تمنع المخالصة.
- **FR-PRF-1** (علم اختياري) دورات تقييم بالفترة والمُقيِّم والتقدير والملاحظات؛ للقراءة فقط بعد الإغلاق.

### 5.8 التقارير والإعدادات

- **FR-REP-1** سجل الرواتب، قسائم الرواتب، ملف التحويل البنكي، ملخص الإدارة/مركز التكلفة، التقارير القانونية، أعمار القروض، تقارير الحضور والإجازات، عدد الموظفين والدوران.
- **FR-SET-1** كتلة إعدادات HR في `company_settings.hr`: أيام العمل، نمط عطلة الأسبوع، معاملات الوقت الإضافي، أساس التناسب (`CALENDAR_DAYS` | `WORKING_DAYS`)، معتمد الرواتب، قالب قسيمة الراتب، مفاتيح الوحدات (الأداء، الخدمة الذاتية).

---

## 6. خطة تصميم قاعدة البيانات

> **قواعد موروثة من المشروع (غير قابلة للتفاوض):**
> الترحيلات تحتوي **فقط** الجداول والمفاتيح الخارجية والفهارس والقيود والتعدادات وRLS ومشغّلات سلامة البيانات — **بلا منطق أعمال** (ADR-002/008). وكل قواعد سير العمل تعيش في `backend/src/modules/hr/**`. وكل جدول في `public.*`، يستخدم `uuid DEFAULT gen_random_uuid()`، و`numeric(18,2)` للمال، و`numeric(9,4)` للنسب، و`timestamptz DEFAULT now()` لأعمدة التدقيق، وتسمية `snake_case`. وكل الجداول الجديدة تُفعّل RLS بدوال `has_role` / `is_staff` القائمة.

### 6.1 جرد الجداول (مقترح)

| # | الجدول | الغرض | العلاقات الرئيسية |
| :--- | :--- | :--- | :--- |
| 1 | `hr_settings` | إعدادات HR لكل شركة (أو كتلة JSON في `company_settings`) | — |
| 2 | `hr_departments` | شجرة الإدارات | `parent_id → hr_departments`، `cost_center_id → expense_cost_centers` (قابل للـ NULL) |
| 3 | `hr_positions` | المسميات الوظيفية / الدرجات | `department_id → hr_departments`، `reports_to_position_id` |
| 4 | `hr_employees` | السجل الرئيسي | `department_id`، `position_id`، `branch_id → warehouses.id`، `user_id → auth.users` (قابل للـ NULL، فريد) |
| 5 | `hr_employee_contracts` | إصدارات العقود | `employee_id`، نافذة نشطة فريدة لكل موظف |
| 6 | `hr_salary_components` | دليل المكوّنات | تعداد `type` (`EARNING`/`DEDUCTION`/`EMPLOYER_CONTRIBUTION`) |
| 7 | `hr_employee_components` | إسناد الموظف ↔ المكوّن (بسريان زمني) | `employee_id`، `component_id` |
| 8 | `hr_shift_templates` | تعريف الوردية | — |
| 9 | `hr_shift_assignments` | جدول الموظف | `employee_id`، `shift_id`، نطاق تواريخ |
| 10 | `hr_attendance_days` | صف لكل موظف لكل تاريخ | `employee_id`، `shift_id`، `status` |
| 11 | `hr_overtime_requests` | طلبات واعتمادات الوقت الإضافي | `employee_id`، `attendance_day_id` |
| 12 | `hr_holidays` | تقويم العطلات | `branch_id` قابل للـ NULL (على مستوى الشركة حين يكون NULL) |
| 13 | `hr_leave_types` | دليل الإجازات وقواعد الاستحقاق | — |
| 14 | `hr_leave_balances` | لكل موظف، لكل نوع، لكل سنة | `employee_id`، `leave_type_id`، `year` |
| 15 | `hr_leave_requests` | مستندات الإجازات | `employee_id`، `leave_type_id` |
| 16 | `hr_payroll_periods` | تقويم الرواتب | الشهر/السنة، تاريخ الدفع، الحالة |
| 17 | `hr_payroll_runs` | رأس مستند الرواتب | `period_id`، `status`، الإجماليات، `journal_entry_id` |
| 18 | `hr_payroll_lines` | صف لكل موظف في التشغيل | `run_id`، `employee_id`، `contract_id`، الإجماليات |
| 19 | `hr_payroll_line_components` | تفصيل المكوّنات لكل سطر | `line_id`، `component_id`، `amount`، `source` |
| 20 | `hr_payroll_adjustments` | مكافأة/جزاء/تصحيح يدوي | `run_id`، `employee_id`، `component_id`، السبب |
| 21 | `hr_payroll_payments` | التسوية لكل تشغيل/موظف/طريقة | `run_id`، `journal_entry_id`، مرجع سند الخزينة |
| 22 | `hr_loans` | قروض الموظفين | `employee_id`، `principal`، `outstanding` |
| 23 | `hr_loan_installments` | الجدولة والاسترداد | `loan_id`، `payroll_line_id` (قابل للـ NULL حتى الاسترداد) |
| 24 | `hr_employee_documents` | البيانات الوصفية للمستندات | `employee_id`، `document_type` |
| 25 | `hr_employee_assets` | عهدة الأصول | `employee_id`، `fixed_asset_id` (قابل للـ NULL) |
| 26 | `hr_terminations` | الإنهاء / التسوية النهائية | `employee_id`، `run_id` (النهائي) |
| 27 | `hr_performance_reviews` | تقييمات اختيارية | `employee_id`، `cycle_id` |

### 6.2 تفصيل الأعمدة الأساسية

**`hr_employees`**

```text
id uuid PK
employee_code varchar(20) UNIQUE          -- EMP-0001، يُولّد بترقيم الباك إند
full_name_ar text NOT NULL
full_name_en text
national_id varchar(40) UNIQUE
birth_date date, gender text, marital_status text
phone text, email text, address text, emergency_contact text
branch_id uuid → warehouses(id)           -- مفهوم الفرع في المشروع
department_id uuid → hr_departments(id)
position_id uuid → hr_positions(id)
user_id uuid → auth.users(id) UNIQUE NULL -- ربط دخول اختياري
hire_date date NOT NULL
termination_date date NULL
status text CHECK IN ('DRAFT','ACTIVE','ON_LEAVE','SUSPENDED','TERMINATED')
bank_name text, bank_account text, iban text
salary_secret boolean DEFAULT false        -- علم سرية إضافي (انظر §13.4)
created_at, updated_at timestamptz
```

**`hr_payroll_runs`**

```text
id uuid PK
run_number text UNIQUE                    -- PAY-YYYYMM-0001
period_id uuid → hr_payroll_periods(id)
status text CHECK IN ('DRAFT','CALCULATED','REVIEWED','APPROVED','POSTED','PAID','CLOSED','CANCELLED','REVERSED')
currency text NOT NULL, currency_symbol text NOT NULL
employee_count integer, total_earnings numeric(18,2), total_deductions numeric(18,2),
total_employer_contributions numeric(18,2), total_net numeric(18,2)
journal_entry_id uuid → journal_entries(id) NULL
reverses_run_id uuid NULL, reversed_by_entry_id uuid NULL
calculated_at, approved_by, approved_at, posted_by, posted_at, paid_at, closed_at
version integer DEFAULT 1                 -- قفل تفاؤلي، بنفس نمط المصروفات
```

**`hr_payroll_lines`**

```text
id uuid PK
run_id uuid → hr_payroll_runs(id) ON DELETE CASCADE
employee_id uuid → hr_employees(id)
contract_id uuid → hr_employee_contracts(id)
department_id uuid, branch_id uuid, cost_center_id uuid   -- لقطة للتوزيع
payable_days numeric(6,2), absent_days numeric(6,2), unpaid_leave_days numeric(6,2)
basic numeric(18,2), earnings numeric(18,2), deductions numeric(18,2),
employer_contributions numeric(18,2), net_pay numeric(18,2) CHECK (net_pay >= 0)
loans_recovered numeric(18,2), tax_amount numeric(18,2), social_employee numeric(18,2)
UNIQUE (run_id, employee_id)
```

**`hr_payroll_line_components`**

```text
id uuid PK
line_id uuid → hr_payroll_lines(id) ON DELETE CASCADE
component_id uuid → hr_salary_components(id)
component_code text, component_type text                 -- لقطة (لا تعتمد على الوصلات للتاريخ)
quantity numeric(12,4), rate numeric(18,4), amount numeric(18,2)
source text CHECK IN ('CONTRACT','ATTENDANCE','OVERTIME','LEAVE','ADJUSTMENT','LOAN','STATUTORY','ARREARS','TERMINATION')
source_ref uuid NULL
```

**`hr_loans`** — `principal`، `outstanding`، `installment_amount`، `installments_count`، `start_period_id`، `status` (`DRAFT`,`ACTIVE`,`SETTLED`,`WRITTEN_OFF`,`CANCELLED`)، `disbursement_entry_id`.

**`hr_attendance_days`** — `employee_id`، `work_date`، `shift_id`، `check_in`، `check_out`، `worked_minutes`، `late_minutes`، `early_minutes`، `overtime_minutes`، `status` (`PRESENT`,`ABSENT`,`LATE`,`HALF_DAY`,`LEAVE`,`HOLIDAY`,`REMOTE`,`REST_DAY`)، `source` (`MANUAL`,`IMPORT`,`DEVICE`,`SYSTEM`)، `UNIQUE (employee_id, work_date)`.

### 6.3 التعدادات (أنواع `public.*` جديدة)

`hr_employment_status`، `hr_contract_type`، `hr_contract_status`، `hr_attendance_status`، `hr_attendance_source`، `hr_leave_status`، `hr_component_type`، `hr_component_calc` (`FIXED`,`PERCENT_OF_BASIC`,`PERCENT_OF_GROSS`,`PER_DAY`,`PER_HOUR`,`FORMULA_REF`)، `hr_payroll_run_status`، `hr_payroll_period_status`، `hr_loan_status`، `hr_termination_type`، `hr_document_type`، `hr_asset_status`.

### 6.4 القيود والفهارس (توضيحية، ليست كوداً)

| الشأن | التصميم |
| :--- | :--- |
| عقد نشط واحد | فهرس فريد جزئي `(employee_id) WHERE status = 'ACTIVE'`؛ مع فحص التداخل في حالة الاستخدام. |
| منع الترحيل المزدوج | فهرس فريد جزئي على `journal_entries (source_type, source_id) WHERE source_id IS NOT NULL AND source_type LIKE 'hr_%'`. |
| منع الدفع المزدوج | `UNIQUE (run_id, employee_id, payment_method)` في `hr_payroll_payments`، مع `idempotency_key UNIQUE`. |
| قفل تعديل الرواتب | مشغّل/قيد: بعد `POSTED` تصبح الأعمدة المالية غير قابلة للتعديل (بنفس نمط `expense_entries`). |
| استعلامات سريعة | `hr_attendance_days (employee_id, work_date)`، `hr_payroll_lines (run_id)`، `hr_leave_requests (employee_id, status)`، `hr_employees (status, department_id)`، `hr_loans (employee_id, status)`. |
| سلامة المال | `CHECK (amount >= 0)` على مكوّنات الاستحقاق؛ والصافي `>= 0`؛ وقيد الجهة الواحدة للـ `credit/debit` مفروض بقيد اليومية القائم. |
| أمان المستأجر | لا `tenant_id` (المشروع شركة واحدة لكل نشر؛ وتعدد المستأجرين يعيش في `platform_*`). وRLS يحاكي `is_staff` / دوال الأدوار. |

### 6.5 إضافات مطلوبة للمخطط فقط على الجداول القائمة

| الجدول | التغيير | السبب | المرحلة |
| :--- | :--- | :--- | :--- |
| `journal_lines` | إضافة `cost_center_id uuid → expense_cost_centers(id)` قابل للـ NULL، و`project_id uuid → expense_projects(id)`، وفهرس على `(cost_center_id, account_id)`. | توزيع الرواتب والمصروفات يجب أن يكون قابلاً للتقرير من دفتر الأستاذ. الصفوف القائمة لا تُمس؛ ومسارات الترحيل القائمة تتجاهل الأعمدة. | 6 |
| `expense_entries` | إضافة FK `employee_id → hr_employees(id)` (قابل للـ NULL، `ON DELETE SET NULL`). | تحويل المعرّف الحر القائم إلى مرجع حقيقي بعد وجود الموظفين. | 2 |
| `company_settings` | لا تغيير بنيوي — تُقبل كتلة JSON باسم `hr`. | بما يتسق مع `catalog_modules`. | 2 |
| `journal_entries` | فهرس فريد جزئي لأنواع المصدر `hr_*`. | يجعل الترحيل المزدوج مستحيلاً على مستوى قاعدة البيانات. | 6 |

### 6.6 علاقات الكيانات

```mermaid
erDiagram
    hr_departments ||--o{ hr_positions : has
    hr_departments ||--o{ hr_employees : groups
    hr_positions ||--o{ hr_employees : titles
    warehouses ||--o{ hr_employees : branch
    auth_users ||--o| hr_employees : login
    hr_employees ||--o{ hr_employee_contracts : signs
    hr_employees ||--o{ hr_employee_components : earns
    hr_salary_components ||--o{ hr_employee_components : defines
    hr_employees ||--o{ hr_attendance_days : attends
    hr_shift_templates ||--o{ hr_attendance_days : schedules
    hr_employees ||--o{ hr_leave_requests : requests
    hr_leave_types ||--o{ hr_leave_requests : typed
    hr_payroll_periods ||--o{ hr_payroll_runs : opens
    hr_payroll_runs ||--o{ hr_payroll_lines : contains
    hr_payroll_lines ||--o{ hr_payroll_line_components : breaks_down
    hr_payroll_runs ||--o{ hr_payroll_payments : settles
    hr_employees ||--o{ hr_loans : borrows
    hr_loans ||--o{ hr_loan_installments : schedules
    hr_payroll_runs ||--o| journal_entries : posts
    hr_employees ||--o{ hr_employee_assets : custodies
    hr_employees ||--o{ hr_terminations : exits
```

---

## 7. هيكل التنقل

### 7.1 موقع الموارد البشرية

يُضاف قسم جانبي جديد بمستوى أعلى **«الموارد البشرية / Human Resources»** إلى `RouteCategory` وإلى `SIDEBAR_SECTION_ORDER`، ويوضع **بعد `opening_balances` وقبل `admin`** — فالموارد البشرية نطاق تشغيلي، لا ملحق إداري، ويجب الوصول إليها دون فتح الإعدادات.

```text
… → finance → treasury → opening_balances → HR → admin → settings
```

صفحات HR **ليست** مخفية خلف الإعدادات؛ فقط *إعدادات* HR (`/hr/settings`) تعيش في قسم HR، بينما الافتراضيات على مستوى الشركة (عطلة الأسبوع، العملة) تبقى في `/settings`.

### 7.2 مدخلات القائمة الجانبية (المستوى الأعلى للقسم)

| الترتيب | المدخل | المسار | الأيقونة (Lucide) | الأدوار الأساسية |
| :--- | :--- | :--- | :--- | :--- |
| 1 | لوحة الموارد البشرية | `/hr` | `LayoutDashboard` | owner, manager |
| 2 | الموظفون | `/hr/employees` | `Users` | owner, manager |
| 3 | الحضور والانصراف | `/hr/attendance` | `Clock` | owner, manager, warehouse |
| 4 | الإجازات | `/hr/leaves` | `CalendarDays` | owner, manager |
| 5 | الرواتب | `/hr/payroll` | `Wallet` | owner, manager, accountant |
| 6 | السلف والقروض | `/hr/loans` | `HandCoins` | owner, manager, accountant |
| 7 | عقود ومستندات | `/hr/documents` | `FileText` | owner, manager |
| 8 | العُهد والأصول | `/hr/assets` | `PackageCheck` | owner, manager, warehouse |
| 9 | التقارير | `/hr/reports` | `BarChart3` | owner, manager, accountant |
| 10 | إعدادات الموارد البشرية | `/hr/settings` | `Settings2` | owner |

الصفحات الفرعية (`/hr/employees/$id`، `/hr/payroll/runs/$runId`، `/hr/leaves/types`، …) تستخدم `sidebarParentId` لتبقى قابلة للبحث والفتح المباشر دون ازدحام القائمة الجانبية — وهو النمط نفسه المستخدم في مدخلات التقارير الفرعية.

### 7.3 تسجيل الوحدة

أضف مدخلاً `hr` إلى `SYSTEM_MODULES` في `src/lib/modules.tsx`:

```text
id: "hr"  ·  category: "module"  ·  dependencies: ["core", "expenses", "advanced_accounting"]
navItems: ["/hr", "/hr/employees", "/hr/attendance", "/hr/leaves", "/hr/payroll", "/hr/loans", …]
routes:   ["/_app/hr", "/_app/hr/employees", …]
```

الاعتماديات معلنة لأن HR **يقرأ** مراكز التكلفة (المصروفات) و**يكتب** قيود اليومية (المحاسبة المتقدمة). والباقات: `professional` و`enterprise` تشمل `hr`؛ و`starter` تستثنيها (أو تشمل الموظفين فقط، عبر مفتاح ميزة في `company_settings.hr`).

### 7.4 تسمية المسارات وترقيم المستندات

ملفات المسارات تتبع اصطلاح النقاط المسطّح القائم:

```text
src/routes/_app.hr.tsx                    → /hr (لوحة المتابعة، غلاف التخطيط)
src/routes/_app.hr.employees.tsx          → /hr/employees
src/routes/_app.hr.employees.$employeeId.tsx
src/routes/_app.hr.attendance.tsx
src/routes/_app.hr.leaves.tsx
src/routes/_app.hr.payroll.tsx
src/routes/_app.hr.payroll.runs.$runId.tsx
src/routes/_app.hr.loans.tsx
src/routes/_app.hr.reports.tsx
src/routes/_app.hr.settings.tsx
```

أرقام المستندات يُولّدها الباك إند (لا المتصفح أبداً)، بنمط خدمة الترقيم نفسه المستخدم في `next_journal_number` / `next_stock_*_number`:

| المستند | النمط | القسم |
| :--- | :--- | :--- |
| تشغيل الرواتب | `PAY-YYYYMM-####` | قسم ترقيم `hr` جديد |
| كود الموظف | `EMP-####` | `hr` |
| قرض | `LOAN-YYYY-####` | `hr` |
| سلفة | `ADV-YYYY-####` | `hr` |
| طلب إجازة | `LV-YYYY-####` | `hr` |
| وقت إضافي | `OT-YYYY-####` | `hr` |
| إنهاء خدمة | `TRM-YYYY-####` | `hr` |

**التوصية:** توسيع `DocumentNumberingSection` بإضافة `"hr"` وإظهاره في الإعدادات ← ترقيم المستندات. وإذا تأجّل توسيع الاتحاد، فربط مستندات HR بقسم `finance` القائم مع توثيق القرار — لكن القسم المخصص أنظف ويتجنب تعارض البادئات مع السندات.

### 7.5 مساحة الترجمة

```text
nav.section.hr              → "الموارد البشرية" / "Human Resources"
nav.hr_dashboard            → "لوحة الموارد البشرية"
nav.hr_employees            → "الموظفون"
hr.employees.title          → "الموظفون"
hr.payroll.run.status.posted→ "مُرحّل"
…
```

القاعدة: **لا نصوص عربية أو إنجليزية مكتوبة مباشرة داخل مكوّنات HR** — كل النصوص تمرّ عبر `useI18n()` مع `t("hr.…")`، بما يطابق بقية التطبيق.

---

## 8. قائمة الصفحات الكاملة

الدليل — **التركيب** يسرد المكوّنات المشتركة القائمة فقط. **API** يسرد نقاط الباك إند (`/hr/...`). **المرحلة** تشير إلى §15.

### 8.1 لوحة المتابعة والتنظيم

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `/hr` | لوحة الموارد البشرية: عدد الموظفين، تكلفة الرواتب الشهرية، حضور اليوم، الاعتمادات المعلّقة، التزام الإجازات | عنوان قسم بنمط `PageHeader` + بطاقات KPI (`Card`)، مخططات `Recharts`، `StatusBadge`، `EmptyState`، `Spinner` | `GET /hr/dashboard` | owner, manager | 7 |
| 2 | `/hr/departments` | شجرة الإدارات + CRUD | `ListPage` (جدول)، `Modal` (إنشاء/تعديل)، `FormGrid`/`FormSection`، `StatusBadge` | `GET/POST/PATCH /hr/departments` | owner, manager | 1 |
| 3 | `/hr/positions` | الوظائف/الدرجات | `ListPage`، `Modal`، `FormGrid` | `/hr/positions` | owner, manager | 1 |
| 4 | `/hr/settings` | إعدادات HR (أيام العمل، معاملات الوقت الإضافي، التناسب، المعتمدون، مفاتيح الوحدات) | غلاف إعدادات رئيسي-تفصيلي (بنفس نمط أقسام `/settings`)، `FormGrid`، `Switch`، `FormActions` | `GET/PUT /hr/settings` | owner | 1 |

### 8.2 الموظفون والعقود

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 5 | `/hr/employees` | سجل الموظفين بفلاتر (إدارة، فرع، حالة، وظيفة) | `RecordsView` (بطاقات/قائمة/جدول)، `RecordsToolbarSurface`، فلاتر `TableToolbar`، `Pagination`، `StatusBadge`، `RecordIdentityCell` | `GET /hr/employees` | owner, manager | 2 |
| 6 | `/hr/employees/new` | إنشاء موظف (أقسام: شخصي، وظيفي، بنكي، ربط الدخول) | `FormGrid`، `FormSection`، `FormActions`، صفحة كاملة بلا `Modal` | `POST /hr/employees` | owner, manager | 2 |
| 7 | `/hr/employees/$employeeId` | ملف الموظف 360: الملف، العقد، هيكل الراتب، ملخص الحضور، رصيد الإجازات، القروض، المستندات، العهد، القسائم | `SegmentedTabs` + لوحات أقسام، `DataTable` لكل تبويب، `StatusBadge`، `EmptyState` | `GET /hr/employees/:id` (+ الموارد الفرعية) | owner, manager (الراتب: انظر §13.4) | 2–7 |
| 8 | `/hr/employees/$employeeId/contracts` | تاريخ العقود والتعديلات | `ListPage` + `Modal` (معالج في كتل `FormSection`)، `StatusBadge` | `/hr/employees/:id/contracts` | owner, manager | 2 |
| 9 | `/hr/employees/$employeeId/salary` | هيكل الراتب (بسريان زمني) | `FormGrid`، `AmountInput`، `DataTable` للمكوّنات | `/hr/employees/:id/components` | owner, manager, accountant | 2 |
| 10 | `/hr/documents` | سجل مستندات على مستوى الشركة مع تنبيهات الانتهاء | `RecordsView` + فلاتر، `StatusBadge` (نغمات الانتهاء)، `EmptyState` | `/hr/documents` | owner, manager | 5 |
| 11 | `/hr/documents/types` | دليل أنواع المستندات | `ListPage`، `Modal` | `/hr/document-types` | owner | 5 |

### 8.3 الوقت والحضور

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 12 | `/hr/attendance` | سجل الحضور (نطاق تواريخ، إدارة، حالة) | `RecordsView` جدول، `TableToolbar` (نطاق تواريخ، إدارة)، `StatusBadge`، `Pagination` | `GET /hr/attendance` | owner, manager, warehouse | 3 |
| 13 | `/hr/attendance/daily` | شبكة الإدخال اليومي (صف لكل موظف لتاريخ) | `DataTable` بخلايا قابلة للتعديل، حقول رقمية بنمط `AmountInput`، تذييل `FormActions` ثابت | `PUT /hr/attendance/bulk` | owner, manager | 3 |
| 14 | `/hr/attendance/import` | استيراد البصمات (CSV) بمعاينة وأخطاء | `Modal` (lg)، `DataTable` للمعاينة، `EmptyState` | `POST /hr/attendance/import` | owner, manager | 3 (لاحقاً) |
| 15 | `/hr/shifts` | قوالب الورديات | `ListPage`، `Modal`، `FormGrid` | `/hr/shifts` | owner, manager | 3 |
| 16 | `/hr/shifts/roster` | إسناد الجداول (موظف × نطاق تواريخ) | `DataTable`، `Modal`، `SegmentedTabs` | `/hr/shifts/roster` | owner, manager | 3 |
| 17 | `/hr/overtime` | طلبات واعتمادات الوقت الإضافي | `ListPage` + `Modal` تفاصيل، `StatusBadge`، `FormActions` | `/hr/overtime` | owner, manager | 3 |
| 18 | `/hr/holidays` | تقويم العطلات | `ListPage`، `Modal`، `FormGrid` | `/hr/holidays` | owner, manager | 3 |

### 8.4 الإجازات

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 19 | `/hr/leaves` | سجل طلبات الإجازات (لي/فريقي/الكل) | `RecordsView`، فلاتر بالحالة/النوع/الموظف، `StatusBadge` | `/hr/leaves` | owner, manager | 4 |
| 20 | `/hr/leaves/new` | طلب إجازة جديد | `Modal` (md) أو صفحة كاملة، `FormGrid`، `FormSection`، منتقي تواريخ، تلميح الرصيد | `POST /hr/leaves` | owner, manager | 4 |
| 21 | `/hr/leaves/balances` | الأرصدة ودفتر الاستحقاق | `DataTable`، `TableToolbar` (السنة، النوع)، `StatusBadge` | `/hr/leaves/balances` | owner, manager, accountant | 4 |
| 22 | `/hr/leaves/types` | أنواع الإجازات وقواعد الاستحقاق | `ListPage`، `Modal`، `FormGrid` | `/hr/leave-types` | owner | 4 |

### 8.5 الرواتب

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 23 | `/hr/payroll` | نظرة عامة على الرواتب: الفترات، آخر تشغيل، الالتزامات، إجراءات سريعة | بطاقات KPI، `DataTable` للتشغيلات الأخيرة، `StatusBadge`، `EmptyState` | `GET /hr/payroll/overview` | owner, manager, accountant | 5 |
| 24 | `/hr/payroll/periods` | فترات الرواتب | `ListPage`، `Modal`، `StatusBadge` | `/hr/payroll/periods` | owner, accountant | 5 |
| 25 | `/hr/payroll/runs` | سجل تشغيلات الرواتب | `RecordsView` جدول، فلاتر (فترة، حالة)، `StatusBadge` | `/hr/payroll/runs` | owner, manager, accountant | 5 |
| 26 | `/hr/payroll/runs/new` | إنشاء تشغيل (اختيار الفترة، الموظفون، النطاق) | `FormGrid`، `FormSection`، معاينة العدد | `POST /hr/payroll/runs` | owner, accountant | 5 |
| 27 | `/hr/payroll/runs/$runId` | مساحة عمل التشغيل: الملخص، سطور الموظفين، الاستثناءات، تفصيل المكوّنات، الإجراءات (حساب/مراجعة/اعتماد/ترحيل/دفع/عكس) | `SegmentedTabs`، شريط KPI، `DataTable`، `StatusBadge`، `Modal` (تأكيد + سبب)، `FormActions` | `/hr/payroll/runs/:id` + `/calculate|/approve|/post|/pay|/reverse` | owner, manager, accountant | 5–6 |
| 28 | `/hr/payroll/runs/$runId/lines/$lineId` | تفاصيل السطر: المكوّنات، الحضور، التعديلات | `Modal` (lg) أو درج، `DataTable`، `FormGrid` | `/hr/payroll/runs/:id/lines/:lineId` | owner, manager, accountant | 5 |
| 29 | `/hr/payroll/components` | دليل مكوّنات الراتب | `ListPage`، `Modal`، `FormGrid`، `SegmentedTabs` (استحقاق/استقطاع/منشأة) | `/hr/payroll/components` | owner, accountant | 5 |
| 30 | `/hr/payroll/adjustments` | قائمة التعديلات (مكافأة/جزاء/تصحيح) | `ListPage` + `Modal`، `AmountInput`، `StatusBadge` | `/hr/payroll/adjustments` | owner, accountant | 5 |
| 31 | `/hr/payroll/payslips` | مستعرض قسائم الرواتب + PDF جماعي | `RecordsView`، `TableToolbar`، إجراءات طباعة/تصدير | `/hr/payroll/payslips` | owner, manager, accountant | 7 |

### 8.6 القروض والإنهاء والأصول والأداء

| # | المسار | الصفحة | التركيب | API | الأدوار | المرحلة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 32 | `/hr/loans` | سجل القروض والسلف | `RecordsView`، فلاتر (حالة، موظف)، `StatusBadge` | `/hr/loans` | owner, manager, accountant | 6 |
| 33 | `/hr/loans/new` | قرض/سلفة جديد | `Modal` (md)، `AmountInput`، `FormGrid` | `POST /hr/loans` | owner, accountant | 6 |
| 34 | `/hr/loans/$loanId` | تفاصيل القرض: الجدولة، الاستردادات، التسوية | `DataTable` للجدولة، `StatusBadge`، `FormActions` | `/hr/loans/:id` | owner, accountant | 6 |
| 35 | `/hr/terminations` | سجل إنهاء الخدمة | `ListPage`، `StatusBadge` | `/hr/terminations` | owner, manager | 6 |
| 36 | `/hr/terminations/new` | معالج الإنهاء (قائمة المخالصة) | `Modal` (lg) بخطوات `FormSection`، `FormActions` | `POST /hr/terminations` | owner | 6 |
| 37 | `/hr/assets` | عهدة أصول الموظفين | `RecordsView`، `Modal` (تسليم/إرجاع)، `StatusBadge` | `/hr/assets` | owner, manager, warehouse | 5 |
| 38 | `/hr/performance` | دورات التقييم (علم اختياري) | `ListPage`، `Modal`، `SegmentedTabs` | `/hr/performance` | owner, manager | 8 |

### 8.7 التقارير

| # | المسار | الصفحة | التركيب | API | الأدوار |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 39 | `/hr/reports` | مركز التقارير (بطاقات لكل تقرير) | شبكة بطاقات، `EmptyState` | `GET /hr/reports` | owner, manager, accountant |
| 40 | `/hr/reports/payroll-register` | سجل الرواتب (لكل تشغيل، لكل موظف) | `DataTable`، `TableToolbar`، تصدير/طباعة | `/hr/reports/payroll-register` | owner, accountant |
| 41 | `/hr/reports/payroll-summary` | ملخص الرواتب حسب الإدارة / مركز التكلفة | `DataTable`، مخططات | `/hr/reports/payroll-summary` | owner, accountant |
| 42 | `/hr/reports/bank-transfer` | ملف التحويل البنكي (بنمط WPS) | `DataTable`، تصدير | `/hr/reports/bank-transfer` | owner, accountant |
| 43 | `/hr/reports/attendance` | ملخص الحضور والتأخير | `DataTable`، مخططات | `/hr/reports/attendance` | owner, manager |
| 44 | `/hr/reports/leave` | أرصدة الإجازات واستخدامها | `DataTable` | `/hr/reports/leave` | owner, manager |
| 45 | `/hr/reports/loans` | أعمار القروض والمستحق | `DataTable` | `/hr/reports/loans` | owner, accountant |
| 46 | `/hr/reports/headcount` | عدد الموظفين والدوران | مخططات + `DataTable` | `/hr/reports/headcount` | owner, manager |
| 47 | `/hr/reports/statutory` | التزامات التأمينات الاجتماعية والضريبة | `DataTable` | `/hr/reports/statutory` | owner, accountant |
| 48 | `/hr/reports/eos-liability` | التزام مكافأة نهاية الخدمة | `DataTable` | `/hr/reports/eos` | owner, accountant |
| 49 | `/hr/reports/payroll-reconciliation` | مطابقة الرواتب ↔ دفتر الأستاذ | `DataTable` بعمود الفروقات، `StatusBadge` | `/hr/reports/reconciliation` | owner, accountant |

---

## 9. إرشادات واجهة المستخدم وتجربة المستخدم

### 9.1 قاعدة الطبقات الثلاث (من إرشادات الواجهة الإلزامية)

```text
الطبقة 0 التوكنز    → src/styles.css, src/design/tokens.ts, src/design/styles.ts
الطبقة 1 الأساسيات  → src/components/ui/*        (Button, Input, Modal, DataTable, StatusBadge, AmountInput…)
الطبقة 2 الأنماط    → src/components/vortex-ui/*  (TableToolbar, FormGrid, FormField, FormSection…)
الطبقة 3 الصفحات    → src/routes/_app.hr.*.tsx    (بيانات ونصوص فقط)
```

يُمنع على صفحات HR أن تحتوي تنسيقات Tailwind مخصصة للجداول أو النوافذ أو الحقول. وإذا ظهرت حاجة لا تعبّر عنها المنظومة، يُوسَّع المكوّن في `ui/` أو `vortex-ui/` ثم يُستخدم في كل مكان — ولا يُفرَّع داخل HR أبداً.

### 9.2 خريطة المكوّنات (استخدام هذه فقط)

| الحاجة | المكوّن | ملاحظات |
| :--- | :--- | :--- |
| قائمة بشريط أدوات وفلاتر وحالات وترقيم | `ListPage` | المفضّل لقوائم CRUD البسيطة (الإدارات، الوظائف، الورديات، المكوّنات، العطلات). |
| قائمة بأوضاع البطاقات / القائمة / الجدول | `RecordsView` + `RecordsToolbarSurface` + `RecordsSkeleton` + `RecordsEmpty` | المفضّل للسجلات (الموظفون، تشغيلات الرواتب، الإجازات، القروض، المستندات، العهد). يحفظ وضع العرض لكل شاشة (السلوك القائم). |
| الجداول | `DataTable` | تُلفّ بـ `<div className="panel-elevated -mx-1 sm:mx-0">`. يُمنع `overflow-hidden` على الأب. `minWidth` متجاوب: 440/560/720/960. |
| البحث / الفلترة / الترتيب / اختيار الأعمدة | `TableToolbar` + `column-registry` | تُسجَّل أعمدة HR في `src/lib/records/registries.ts` (إعلانات فقط). |
| الترقيم | `Pagination` (واجهة offset) أو «تحميل المزيد» | يُستخدم **ترقيم keyset** على الخادم للحضور وسطور الرواتب (مجموعات كبيرة). |
| نوافذ الإنشاء/التعديل | `Modal` | `size="md"` للنماذج أحادية السجل، `size="lg"` للمتعددة الأقسام، `mobile="auto"` → درج سفلي. |
| النماذج الطويلة | `FormGrid` (`cols={1\|2\|3}`)، `FormSection`، `FormField`، `FormActions` | نماذج الموظف/العقد/التشغيل تستخدم كتل `FormSection`. |
| إدخال المال | `AmountInput` | واعٍ بالعملة، وتطبيع الأرقام العربية-الهندية. |
| الحالة | `StatusBadge` مع `tone` | الخريطة في §9.4. لا أقراص حالة يدوية أبداً. |
| فارغ / تحميل / خطأ | `EmptyState`، `Spinner`، `RecordsSkeleton`، `QueryErrorState` | الحالات الفارغة توفر دائماً الإجراء الأساسي (مثل «إضافة موظف»). |
| تبويبات داخل الصفحة | `SegmentedTabs` | ملف الموظف 360، مساحة عمل التشغيل، دليل المكوّنات. |
| هوية السطر | `RecordIdentityCell` | اسم الموظف + كود كصورة رمزية، متسق مع العملاء/المنتجات. |
| تأكيد الإجراءات المدمِّرة | `Modal` + `FormActions` + حقل السبب | عكس الترحيل، الإنهاء، الإلغاء — السبب مطلوب. |
| الطباعة / PDF | محرك الطباعة القائم (`UnifiedDocumentData` + سجل القوالب) | قسائم الرواتب والتسويات النهائية تعيد استخدام قوالب المستندات. |

### 9.3 تشريح الصفحة (قياسي)

```text
┌──────────────────────────────────────────────────────────────┐
│ عنوان القسم + وصف + الإجراء الأساسي (يمين / نهاية)          │  ← رأس الصفحة
├──────────────────────────────────────────────────────────────┤
│ شريط KPI (اختياري)  — 4–5 بطاقات، فلاتر بنقرة واحدة          │
├──────────────────────────────────────────────────────────────┤
│ RecordsToolbarSurface: بحث · فلاتر · ترتيب · أعمدة            │
├──────────────────────────────────────────────────────────────┤
│ RecordsView (بطاقات | قائمة | جدول) / DataTable               │
│   تحميل → هياكل عظمية · فارغ → EmptyState · خطأ → إعادة محاولة│
├──────────────────────────────────────────────────────────────┤
│ ترقيم / تحميل المزيد + "عرض X من Y"                           │
└──────────────────────────────────────────────────────────────┘
```

### 9.4 خريطة الحالة → النغمة

| الحالة | النغمة | المعنى |
| :--- | :--- | :--- |
| `DRAFT`، `CALCULATED` | `neutral` | غير نهائي |
| `SUBMITTED`، `REVIEWED`، `PENDING` | `info` | قيد التنفيذ |
| `APPROVED` | `warning` | جاهز، لم يُرحَّل بعد |
| `POSTED`، `PAID`، `CLOSED`، `ACTIVE` | `success` | مكتمل |
| `REJECTED`، `CANCELLED`، `REVERSED`، `TERMINATED`، `ABSENT` | `danger` | سلبي / نهائي |
| `ON_LEAVE`، `SUSPENDED`، `PARTIALLY_PAID` | `warning` | يحتاج انتباهاً |
| انتهاء المستند | `danger` (منتهٍ)، `warning` (≤30 يوماً)، `neutral` (ساري) | مُشتق، غير مخزّن |

### 9.5 قواعد تجربة مستخدم خاصة بـ HR

1. **السرية في الواجهة.** خلايا وتَبويبات الراتب تُعرض فقط حين يبلّغ الـ API بـ `canViewSalary` — والخادم يحذف الحقول، فلا يمكن للواجهة أن تعرضها «بالخطأ».
2. **الترحيل على خطوتين.** «ترحيل الرواتب» يفتح نافذة تأكيد تعرض الإجماليات والفترة والقيد المستهدف؛ وتتطلب تأكيداً صريحاً. والعكس يتطلب سبباً مكتوباً.
3. **غير قابل للتعديل بعد الترحيل أبداً.** في تشغيل `POSTED` تُعرض كل الحقول المالية للقراءة فقط مع `Hint` تفسيري. لا حقول تبدو معطّلة لكنها قابلة للتعديل.
4. **الاستثناءات أولاً.** مساحة عمل التشغيل تعرض لوحة الاستثناءات أعلى جدول السطور (بنك ناقص، صافي سالب، بلا عقد، استرداد قرض زائد). يرى المستخدم المشاكل قبل الإجماليات.
5. **ثنائية اللغة وRTL.** كل التسميات عبر `t()`؛ وتنسيق التاريخ/المبلغ عبر `format`/`format-preferences`؛ والتخطيطات تستخدم الخصائص المنطقية (البداية/النهاية) لتنعكس RTL بشكل صحيح. كل شاشة HR تُختبر بالاتجاهين.
6. **الجوال.** إدخال الحضور هو حالة الاستخدام الجوال الأساسية: درج سفلي → موظف واحد لكل صف، حقول رقمية كبيرة، حفظ ثابت. واعتماد الرواتب حاسوب أولاً.
7. **لا ألوان جديدة.** استخدم التوكنز الدلالية و`--tone-*`؛ ولا قيم hex داخل مكوّنات HR.
8. **إمكانية الوصول.** كل نافذة لها عنوان، ومصيدة تركيز عبر `Modal`، وإجراءات جدول متاحة بلوحة المفاتيح، و`aria-live` على نتائج الحفظ.

### 9.6 مدخلات سجل الأعمدة الواجب إعلانها

`HR_EMPLOYEES_COLUMNS`، `HR_PAYROLL_RUNS_COLUMNS`، `HR_PAYROLL_LINES_COLUMNS`، `HR_ATTENDANCE_COLUMNS`، `HR_LEAVES_COLUMNS`، `HR_LOANS_COLUMNS`، `HR_DOCUMENTS_COLUMNS`. اتبع الاصطلاح القائم: عمود التسمية وعمود الإجراءات أساسيان؛ والمعرّفات التقنية وأعمدة الرواتب تبدأ مخفية.

---

## 10. علاقات الوحدة بكل وحدات النظام

### 10.1 موقع الاعتماد (ADR-007)

```text
L0  shared-light (الوقت، الترقيم، الأخطاء)
L1  identity
L2  catalog
L3  partners
L4  inventory
L5  stock
L6  expenses
L7  sales
L8  purchasing
L9  accounting
L10 treasury
L11 milling
L12 production
L13 HR  ← جديد: يجوز له استدعاء accounting (L9) وtreasury (L10)؛ ولا يستدعيه شيء صاعداً إلا طبقة النقل والتقارير
```

يقع HR في الأعلى لأنه **يستهلك** المحاسبة والخزينة. والتقارير قد تقرأ HR؛ ويجب ألا يستورد HR التقارير. هذا يُبقي رسم الاعتماد خالياً من الدورات.

### 10.2 مصفوفة العلاقات

| الوحدة القائمة | الاتجاه | العقد | ما يتدفق |
| :--- | :--- | :--- | :--- |
| **identity** | HR → identity | `IdentityRepository.hasRole`، `ServerSession` | التخويل؛ ربط اختياري موظف↔مستخدم؛ تعطيل مستخدم عند الإنهاء (مدقّق). |
| **accounting** | HR → accounting | `AccountingService.createJournalEntryInner`، `reverseJournalEntryInner` | الاستحقاق، التسوية، المدفوعات القانونية، صرف القروض، مكافأة نهاية الخدمة. أنواع مصدر `hr_*`. |
| **treasury** | HR → treasury | سند الدفع / حل النقدية-البنك، دليل طرق الدفع | دفع الرواتب لكل صندوق/بنك/محفظة/شيك؛ لا منطق نقدية مكرر في HR. |
| **expenses** | HR ↔ expenses | `expense_cost_centers`، `expense_projects`، FK `employee_id` | إعادة استخدام بعد مركز التكلفة؛ تعويضات الموظفين تبقى في المصروفات؛ والرواتب **ليست** مستند مصروف. |
| **catalog** | HR → catalog | ترقيم المستندات، مساعدات العملة/الرمز | أرقام مستندات HR؛ لقطة العملة. |
| **inventory / warehouses** | HR → inventory | `warehouses` (الفرع) | فرع الموظف؛ توزيع الرواتب حسب الفرع. |
| **stock** | لا شيء | — | لا أثر مخزني من الرواتب. |
| **sales** | لا شيء مباشرة | — | لاحقاً اختيارياً: عمولة المبيعات كاستحقاق رواتب، مشتقة من إجماليات المبيعات. |
| **purchasing** | لا شيء | — | الموردون غير متأثرين. |
| **production** | HR → production (غير مباشر) | الحساب `5251` (عمالة الإنتاج)، مركز التكلفة | استيعاب تكلفة العمل المباشر؛ ويبقى الراتب مصروف فترة ما لم يُوزَّع. |
| **milling** | HR → milling (غير مباشر) | الحساب `5351` (عمالة الطحن)، مركز التكلفة | تقارير تكلفة عمالة الطحن. |
| **reports** | reports → HR | عقود مزوّد التقارير (`IDataProvider`) | مجموعات بيانات الرواتب/الحضور/الإجازات، تصدير CSV/PDF. |
| **printing** | HR → printing | `UnifiedDocumentData`، سجل القوالب | قسيمة الراتب، التسوية النهائية، إقرار العهدة. |
| **notifications** | HR → notifications | أنماط التنبيه القائمة | انتهاء المستندات، اعتماد رواتب معلّق، متأخرات القروض. |
| **audit_logs** | HR → audit | `insertAudit` | كل انتقال حالة وكل تغيير راتب. |
| **platform / plans** | platform → HR | `SYSTEM_MODULES`، قوائم وحدات الباقات | الاستحقاق وحجب التنقل. |
| **settings** | HR → settings | `company_settings` | العملة، الترقيم، كتلة HR JSON. |
| **backup** | backup → HR | على مستوى المخطط | جداول HR مشمولة في النسخ الاحتياطي/الاستعادة تلقائياً. |
| **statements** | statements → HR (قراءة) | محوّلات `statements/engine` | محوّلات جديدة: كشف قروض الموظف، كشف الرواتب. |

### 10.3 مخطط التفاعل

```mermaid
flowchart TB
    subgraph HR["نطاق HR (L13)"]
        EMP[الموظفون والعقود]
        TIME[الحضور / الإجازات / الورديات]
        PAY[تشغيلات الرواتب]
        LOAN[القروض والسلف]
        TERM[الإنهاء]
    end
    subgraph FIN["النواة المالية"]
        ACC[خدمة المحاسبة]
        JV[(journal_entries / journal_lines)]
        TRE[الخزينة]
    end
    subgraph BASE["البيانات الأساسية"]
        ID[الهوية والأدوار]
        EX[المصروفات: مراكز التكلفة]
        CAT[الفهرس: الترقيم]
        WH[المستودعات / الفروع]
    end
    TIME --> PAY
    EMP --> PAY
    LOAN --> PAY
    PAY --> ACC
    ACC --> JV
    PAY --> TRE
    TRE --> ACC
    TERM --> PAY
    ACC --> JV
    EMP --> ID
    EMP --> EX
    EMP --> WH
    PAY --> CAT
```

---

## 11. تكامل الرواتب مع المحاسبة

### 11.1 قواعد غير قابلة للتفاوض

1. **كل قيود اليومية تُنشأ بواسطة `AccountingService`.** لا كود HR يُدرج في `journal_entries`/`journal_lines`؛ ولا دوال ترحيل SQL جديدة (ADR-002/008).
2. **قيد استحقاق واحد لكل تشغيل مُرحَّل**، معرّف بـ `source_type = 'hr_payroll_run'`، `source_id = <run_id>`، `is_system = true`. وفهرس فريد جزئي على `(source_type, source_id)` يجعل الاستحقاق الثاني مستحيلاً.
3. **قيود التسوية منفصلة** وتشير إلى مستند الدفع (`source_type = 'hr_payroll_payment'`، `source_id = <payment_id>`)، لا إلى التشغيل أبداً.
4. **تاريخ القيد هو تاريخ المحاسبة للتشغيل** (الافتراضي: نهاية الفترة، وقابل للضبط على تاريخ الدفع)، وتُطبَّق `assertPeriodOpen`. والفترة المالية المقفلة تمنع الترحيل — والرواتب لا تحصل على استثناء.
5. **كل سطر يحمل `partner_type = 'EMPLOYEE'` و`partner_id = employee_id`** لسطور صافي الأجر والذمة والالتزامات القانونية، ليُمكن تصفية دفتر الأستاذ لكل موظف حيث يهم.
6. **كل المبالغ تُقرَّب لمنزلتين عشريتين لكل سطر** وتُعاد الإجماليات من السطور (`roundN` في مستودع المحاسبة)؛ وإجماليات رأس التشغيل يجب أن تساوي إجماليات قيد اليومية، ويُتحقق من ذلك قبل الترحيل.
7. **اللاتكرار:** `post` و`pay` و`reverse` تقبل `idempotencyKey`؛ والنداء المعاد يُرجع النتيجة القائمة بدل إنشاء قيد ثانٍ.

### 11.2 دورة الرواتب بعبارات المحاسبة

```mermaid
flowchart LR
    A[الحضور / الإجازات / التعديلات] --> B[حساب التشغيل]
    B --> C[مراجعة الاستثناءات]
    C --> D[الاعتماد]
    D --> E[ترحيل → قيد الاستحقاق]
    E --> F[دفع → قيود التسوية]
    F --> G[المدفوعات القانونية]
    E -.-> H[عكس وإعادة التشغيل عند الخطأ]
```

| الخطوة | المستند | الأثر المحاسبي |
| :--- | :--- | :--- |
| صرف قرض (قبل الدورة) | `hr_loans` | مدين ذمة الموظف · دائن نقدية/بنك |
| دفع سلفة وسط الدورة | `hr_loans` (النوع `ADVANCE`) | مدين ذمة الموظف · دائن نقدية/بنك |
| حساب الرواتب | `hr_payroll_runs` (DRAFT→CALCULATED) | لا شيء |
| ترحيل الرواتب | `hr_payroll_runs` (POSTED) | **قيد الاستحقاق** (P-01) |
| دفع الرواتب | `hr_payroll_payments` | **قيد التسوية** (P-02) |
| سداد التأمينات الاجتماعية | دفعة قانونية | **P-03** |
| سداد ضريبة الدخل | دفعة قانونية | **P-04** |
| استرداد قرض | `hr_payroll_lines` | داخل P-01 (يقيّد الذمة دائنة) |
| تسوية الإنهاء | `hr_terminations` + التشغيل النهائي | **P-05** |
| التصحيح | عكس + تشغيل جديد | **P-06** |

### 11.3 قواعد الترحيل (سلسلة P، على نمط سلسلة T في المشروع)

#### P-01 — استحقاق الرواتب (عند الترحيل)

```text
مدين
  5221  رواتب                                Σ الأساسي + البدلات الثابتة + المكافآت + الوقت الإضافي + المتأخرات
        (أو 5251 أجور عمالة الإنتاج / 5351 عمالة خدمة الطحن حين تُوزَّع الإدارة
         على الإنتاج أو الطحن — التوزيع لكل مركز تكلفة، انظر §11.5)
  5231  مكافآت وتأمينات اجتماعية             التأمينات الاجتماعية للمنشأة + مساهمات المنشأة

دائن
  2222  رواتب مستحقة الدفع                   Σ صافي الأجر لكل موظف (الطرف = الموظف)
  2223  تأمينات اجتماعية — حصة الموظف        التأمينات المستقطعة من الموظف (الطرف = الموظف)
  2225  ضريبة كسب/دخل مستحقة                 ضريبة الدخل المستقطعة (الطرف = الموظف)
  1232  سلف وقروض الموظفين                   أقساط القروض/السلف المستردة (الطرف = الموظف)
  2226  خصومات مستحقة لجهات أخرى             نقابة، أمر محكمة، استقطاعات أخرى لجهات طرف ثالث (إن استُخدمت)
  4912  إيرادات جزاءات وخصومات               الجزاءات التأديبية تُعامل كإيراد (سياسة اختيارية)
```

فحص التوازن: `Σ المدين = Σ الدائن` بحكم البناء — فصافي الأجر يُشتق كإجمالي ناقص كل دائن على سطر الموظف.

#### P-02 — دفع الرواتب (عند الدفع، لكل طريقة/حزمة)

```text
مدين   2222  رواتب مستحقة الدفع            المبلغ المدفوع
دائن   1101  النقدية بالصندوق                (نقداً)
        1111  حسابات البنوك                   (تحويل بنكي)
        1131  المحافظ الإلكترونية             (محفظة)
        1221  أوراق قبض — شيكات برسم التحصيل  (شيك)
```

قيد واحد لكل حزمة دفع (نقد + بنك + محفظة)، وكل حزمة بـ `source_type='hr_payroll_payment'`. وإذا تم الدفع عبر سندات الخزينة، يستدعي HR حالة استخدام الخزينة بحيث يُنتج السند وحركة دفتر النقدية وقيد اليومية داخل **معاملة واحدة**.

#### P-03 — تسوية التأمينات الاجتماعية

```text
مدين   2223  تأمينات اجتماعية — حصة الموظف
        2224  تأمينات اجتماعية — حصة المنشأة
دائن   1101/1111/1131  طريقة الدفع
```

#### P-04 — تسوية ضريبة الدخل

```text
مدين   2225  ضريبة كسب/دخل مستحقة
دائن   1101/1111/1131
```

#### P-05 — صرف قرض / سلفة الموظف

```text
مدين   1232  سلف وقروض الموظفين
دائن   1101/1111/1131
```

الاسترداد **ليس** قيداً منفصلاً: بل دائن داخل P-01 يخفض `1232`. وهذا مقصود — فقسط القرض **استقطاع رواتب**، لا حركة نقدية، ويجب أن يطابق قسيمة الراتب.

#### P-06 — مكافأة نهاية الخدمة (EOS)

```text
المخصص الشهري (سياسة اختيارية):
مدين   5241  مكافأة نهاية الخدمة (مصروف)
دائن   2227  مخصص مكافأة نهاية الخدمة (التزام)

عند التسوية:
مدين   2227  مخصص مكافأة نهاية الخدمة
مدين   5241  مكافأة نهاية الخدمة (أي عجز)
دائن   2229  مستحقات نهاية الخدمة (ثم تُضاء) / أو نقدية مباشرة
```

#### P-07 — العكس

`reverseJournalEntryInner` على قيد الاستحقاق (سبب مطلوب)، وحالة التشغيل → `REVERSED`، ثم يُنشأ تشغيل مصحّح. والمدفوعات التي تمت بالفعل **لا** تُعكس تلقائياً: والـ API يمنع العكس حين `total_paid > 0` ويتطلب خطوة استرداد صريحة.

### 11.4 مثال محسوب (أرقام توضيحية)

الموظف: أساسي 100,000 · سكن 20,000 · انتقال 10,000 · وقت إضافي 5,000 · تأمينات الموظف 6% · المنشأة 9% · ضريبة 2,000 · قسط قرض 8,000.

| المكوّن | المبلغ | الأثر |
| :--- | ---: | :--- |
| الأساسي | 100,000 | استحقاق |
| السكن | 20,000 | استحقاق |
| الانتقال | 10,000 | استحقاق |
| الوقت الإضافي | 5,000 | استحقاق |
| **الإجمالي** | **135,000** | |
| التأمينات الاجتماعية (الموظف) | (7,500) | دائن 2223 |
| ضريبة الدخل | (2,000) | دائن 2225 |
| قسط القرض | (8,000) | دائن 1232 |
| **صافي الأجر** | **117,500** | دائن 2222 |
| التأمينات الاجتماعية للمنشأة | 9,000 | مدين 5231 / دائن 2224 |

```text
P-01
مدين 5221 رواتب                                 135,000
مدين 5231 مكافآت وتأمينات اجتماعية                9,000
   دائن 2222 رواتب مستحقة الدفع                             117,500
   دائن 2223 تأمينات اجتماعية — حصة الموظف                    7,500
   دائن 2225 ضريبة كسب/دخل مستحقة                             2,000
   دائن 1232 سلف وقروض الموظفين                               8,000
   دائن 2224 تأمينات اجتماعية — حصة المنشأة                   9,000
```

الإجماليات: مدين 144,000 = دائن 144,000. ✓

```text
P-02
مدين 2222 رواتب مستحقة الدفع                     117,500
   دائن 1111 حسابات البنوك                                  117,500
```

### 11.5 توزيع مركز التكلفة / الإدارة

**قرار تصميم.** يحمل سطر التشغيل لقطة `cost_center_id` (من ربط إدارة الموظف أو تجاوز صريح). ويُولّد قيد الاستحقاق **لكل مجموعة مركز تكلفة**، فينتج سطر مدين واحد لكل مركز تكلفة بدل سطر مدمج واحد:

```text
مدين 5221 (مركز التكلفة = الإدارة)           80,000
مدين 5251 (مركز التكلفة = خط الإنتاج)        40,000
مدين 5351 (مركز التكلفة = المطحنة)           15,000
   دائن 2222 …                                          117,500
   دائن 2223 …                                            7,500
   …
```

وهذا يتطلب عمود `cost_center_id` على `journal_lines` (§6.5). وبدونه، لن يكون تقرير الأستاذ حسب مركز التكلفة ممكناً إلا من جداول HR، وهو ما يُفتّت النموذج المحاسبي — لذلك إضافة العمود هي **شرط مسبق P0 للمرحلة 6**، لا تحسيناً اختيارياً.

### 11.6 عقد التكامل (أشكال الباك إند)

```text
POST /hr/payroll/runs/:id/calculate  → { run, totals, exceptions[] }
POST /hr/payroll/runs/:id/approve    → { run }
POST /hr/payroll/runs/:id/post       → { run, journalEntryId, entryNumber }   (P-01)
POST /hr/payroll/runs/:id/pay        → { payments[], journalEntryIds[] }       (P-02)
POST /hr/payroll/runs/:id/reverse    → { run, reversalEntryId }                (P-07)
POST /hr/loans/:id/disburse          → { loan, journalEntryId }                (P-05)
POST /hr/statutory/:id/pay           → { journalEntryId }                      (P-03/P-04)
```

داخل الخدمة، كل واحدة من هذه تُلفّ في `withTransaction` واحدة، تُنفّذ `authorize` → تحقق المجال → كتابات المستودع → `AccountingService.createJournalEntryInner` → تدقيق → commit. وفشل أي خطوة يُرجع المستند والقيد معاً.

### 11.7 ما يجب أن **لا** يفعله HR

- ❌ إنشاء جدول `hr_journal_entries` أو دفتر موازٍ للأرصدة.
- ❌ ترحيل الرواتب عبر `INSERT` خام في `journal_lines`.
- ❌ تخزين أكواد الحسابات على كل مكوّن رواتب **و** ترميزها في المحرك — فالتخطيط يعيش في البيانات (`hr_salary_components.account_code`) ويُحلّ ويُتحقق منه مقابل `accounts.code` وقت الترحيل.
- ❌ تسجيل الرواتب كصف في `expense_entries`. فالمصروفات والرواتب **مستندان مختلفان** كلاهما يُنتج قيود يومية. ولمنع الازدواج، يجب تمييز تصنيف مصروف «رواتب» (`5221`) بأنه «غير مخصص لإدخال مصروف يدوي لفترات يغطيها تشغيل رواتب»؛ ويقوم تقرير المطابقة (§14) برصد التداخل.

---

## 12. مراجعة دليل الحسابات

### 12.1 الحسابات القائمة ذات الصلة بالرواتب (موثّقة من الدليل المزروع)

| الكود | الاسم العربي | النوع | قابل للترحيل | نظامي | الاستخدام الحالي |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `2200` | الالتزامات المستحقة والقروض قصيرة الأجل | LIABILITY | لا (تجميعي) | نعم | مجموعة الالتزامات المستحقة |
| `2221` | مصروفات مستحقة الدفع | LIABILITY | نعم | نعم | استحقاق مشترك؛ مربوط كـ `EMPLOYEE_PAYABLE` في المصروفات |
| `5200` | أجور ورواتب ومنافع العاملين | EXPENSE | لا (تجميعي) | نعم | مجموعة |
| `5211` | أجور تشغيلية عامة | EXPENSE | نعم | نعم | أجور تشغيلية عامة (غير قابلة للنسبة لوردية) |
| `5221` | رواتب | EXPENSE | نعم | نعم | الرواتب (أُعيدت تسميته من «رواتب إدارية» بالترحيل `20261207000001`) |
| `5231` | مكافآت وتأمينات اجتماعية | EXPENSE | نعم | نعم | المكافآت والتأمينات الاجتماعية |
| `5251` | أجور عمالة الإنتاج | EXPENSE | نعم | نعم | عمالة الإنتاج المباشرة (نطاق `MANUFACTURING`) |
| `5351` | عمالة خدمة الطحن | EXPENSE | نعم | نعم | عمالة خدمة الطحن (نطاق `MILLING_SERVICE`) |
| `5250`، `5350` | تكاليف التصنيع / خدمة الطحن | EXPENSE | لا (تجميعي) | نعم | رؤوس مجموعات |
| `1101` | النقدية بالصندوق | ASSET | نعم | نعم | تسوية نقدية (يتطلب مطابقة) |
| `1111` | حسابات البنوك | ASSET | نعم | نعم | تسوية بنكية (يتطلب مطابقة) |
| `1131` | المحافظ الإلكترونية | ASSET | نعم | نعم | تسوية محفظة (يتطلب مطابقة) |
| `1221` | أوراق قبض — شيكات برسم التحصيل | ASSET | نعم | نعم | تسوية الشيكات (يتطلب مطابقة) |
| `4911` | إيرادات أخرى | REVENUE | نعم | لا | إيرادات أخرى يدوية |
| `5911` | مصروفات متنوعة | EXPENSE | نعم | نعم | حساب تسوية نظامي |
| `5921` | فاقد وتلف | EXPENSE | نعم | نعم | فاقد المخزون |

### 12.2 الفجوات التي كشفتها المراجعة

| # | الفجوة | الأثر | الحل |
| :--- | :--- | :--- | :--- |
| 1 | **لا حساب مستقل لصافي الرواتب المستحق.** ستعيد الرواتب استخدام `2221` (المصروفات المستحقة المشتركة)، فتخلط الرواتب بالمرافق والاستحقاقات الأخرى. | لا يمكن مطابقة التزام الرواتب وحده؛ ضجيج في التدقيق. | **إضافة `2222` «رواتب مستحقة الدفع»** تحت `2200`، `LIABILITY`، `is_postable = true`، `is_system = true`. |
| 2 | **لا فصل لالتزام التأمينات الاجتماعية.** حصة الموظف وحصة المنشأة لها قواعد تسوية مختلفة. | لا يمكن إصدار الإقرارات القانونية لكل حصة. | **إضافة `2223`** (حصة الموظف) و**`2224`** (حصة المنشأة). |
| 3 | **لا التزام لضريبة الرواتب.** ضريبة الدخل (`كسب العمل`) غير ممثلة. | مخاطر عدم امتثال قانوني. | **إضافة `2225` «ضريبة كسب/دخل مستحقة»**. |
| 4 | **لا التزام لاستقطاعات الجهات الأخرى.** أوامر محكمة، رسوم نقابة، أقساط تأمين تستقطع من الأجر. | ستُصبّ الاستقطاعات في صافي الأجر. | **إضافة `2226` «خصومات مستحقة لجهات أخرى»** (يُستخدم عند الإعداد فقط). |
| 5 | **لا ذمة مدينة للموظف.** القروض والسلف بلا حساب أصل؛ و`1132` صراحةً لسلف *الموردين*. | ستُصرَف القروض كمصروف، فتخفي أصولاً قابلة للاسترداد. | **إضافة `1232` «سلف وقروض الموظفين»** تحت `1200` (ASSET)، `requires_reconciliation = true`. |
| 6 | **لا مخصص لمكافأة نهاية الخدمة.** مكافأة نهاية الخدمة بلا حساب مصروف أو التزام. | التزامات أقل من الواقع عند الخروج. | **إضافة `5241` «مكافأة نهاية الخدمة»** (EXPENSE) و**`2227` «مخصص مكافأة نهاية الخدمة»** (LIABILITY). |
| 7 | **الحاجة إلى `2229` «مستحقات نهاية الخدمة»** بين المخصص والدفع. | إقفال نظيف. | **إضافة `2229`** (LIABILITY) — اختياري لكن موصى به. |
| 8 | **`4912` «إيرادات جزاءات وخصومات»** للجزاءات التأديبية، إذا كانت الشركة تعامل الجزاءات كإيراد. | خيار سياسة؛ وإلا تُقيَّد `5221` دائنة (مصروف مقابل). | **إضافة `4912`** خلف مفتاح إعدادات. |
| 9 | **لا مركز تكلفة على سطور اليومية.** أهم فجوة تقارير منفردة. | لا يمكن تقرير توزيع الرواتب والمصروفات من دفتر الأستاذ. | **إضافة `cost_center_id` / `project_id` قابلَين للـ NULL إلى `journal_lines`** (§6.5). |
| 10 | **`5221` مسمّى «رواتب» فقط.** مكوّنات مثل الوقت الإضافي والبدلات كلها تجد طريقها إليه. | مقبول لملخص الأرباح والخسائر، غير كافٍ للتحليل. | إضافة **حسابات فرعية اختيارية** `5221.1`؟ — *لا*: صيغة الكود عقد من 4 أرقام. بدلاً من ذلك، التحليل يأتي من `hr_payroll_line_components`، والأرباح والخسائر تستخدم `5221`. يُوثَّق ذلك صراحةً. |

### 12.3 الإضافات المقترحة (القائمة الكاملة)

| الكود | الاسم العربي | English | النوع | الأب | قابل للترحيل | نظامي | مطابقة | ملاحظات |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `2222` | رواتب مستحقة الدفع | Net Salaries Payable | LIABILITY | `2200` | نعم | نعم | لا | دائن عند الاستحقاق، مدين عند الدفع. الطرف = الموظف. |
| `2223` | تأمينات اجتماعية — حصة الموظف | Social Insurance — Employee | LIABILITY | `2200` | نعم | نعم | لا | يُستقطع من الإجمالي. |
| `2224` | تأمينات اجتماعية — حصة المنشأة | Social Insurance — Employer | LIABILITY | `2200` | نعم | نعم | لا | مصروف مساهمة المنشأة. |
| `2225` | ضريبة كسب/دخل مستحقة | Payroll Income Tax Payable | LIABILITY | `2200` | نعم | نعم | لا | يُستقطع من الإجمالي. |
| `2226` | خصومات مستحقة لجهات أخرى | Third-party Deductions Payable | LIABILITY | `2200` | نعم | نعم | لا | عند الإعداد فقط. |
| `2227` | مخصص مكافأة نهاية الخدمة | End-of-Service Provision | LIABILITY | `2200` | نعم | نعم | لا | سياسة مخصص. |
| `2229` | مستحقات نهاية الخدمة | End-of-Service Payable | LIABILITY | `2200` | نعم | نعم | لا | عند الإنهاء. |
| `1232` | سلف وقروض الموظفين | Employee Advances & Loans | ASSET | `1200` | نعم | نعم | نعم | قابلة للاسترداد، تُطابَق لكل موظف. |
| `5241` | مكافأة نهاية الخدمة | End-of-Service Expense | EXPENSE | `5200` | نعم | نعم | لا | المخصص / التسوية. |
| `4912` | إيرادات جزاءات وخصومات | Fines & Deductions Income | REVENUE | `4900` | نعم | لا | لا | سياسة اختيارية. |

> **ثابت:** لا يُعاد تسمية أي كود قائم ولا تغيير نوعه ولا إعادة ربطه بأب آخر. والترحيل يُدرج صفوفاً جديدة فقط ويربط `parent_id` عبر البحث بالكود (النمط المتسامح نفسه `ON CONFLICT (code)` المستخدم في `03_chart_of_accounts.sql`). و`costing_scope` لكل الحسابات الجديدة `GENERAL` (موروث من الأب `2200`/`1200`/`5200`).

### 12.4 ربط المكوّن → الحساب (بيانات، لا كود)

يحمل `hr_salary_components` عمود `account_code` لكل مكوّن؛ ويتحقق المحرك من كل كود مقابل `accounts` (`is_active`، `is_postable`، والنوع `EXPENSE` للاستحقاقات) **قبل** الترحيل، ويرفض الترحيل برسالة خطأ مخصصة بدل أن يفشل القيد برسالة «account code does not exist».

| نوع المكوّن | الحساب الافتراضي | ملاحظات |
| :--- | :--- | :--- |
| الراتب الأساسي | `5221` (أو `5251`/`5351` حسب مركز التكلفة) | قد يتجاوز التوزيع لكل مركز تكلفة. |
| السكن / الانتقال / بدلات أخرى | `5221` | مصروف فترة. |
| الوقت الإضافي | `5221` (أو `5251` للوقت الإضافي الإنتاجي) | يُطبَّق المعامل قبل الربط. |
| المكافأة / الحافز | `5221` أو `5231` | سياسة الشركة؛ الافتراضي `5231`. |
| التأمينات الاجتماعية للمنشأة | `5231` | دائن `2224`. |
| التأمينات الاجتماعية للموظف | (لا مصروف) | التزام `2223`. |
| ضريبة الدخل | (لا مصروف) | التزام `2225`. |
| قسط القرض | (لا مصروف) | دائن `1232`. |
| مخصص مكافأة نهاية الخدمة | `5241` | دائن `2227`. |
| الجزاءات | دائن `4912` (أو مصروف مقابل `5221`) | يُتحكم بها بمفتاح. |

### 12.5 اتساق جدول الربط

تملك وحدة المصروفات جدول `expense_ledger_account_mappings` بالدور `EMPLOYEE_PAYABLE → 2221`. ويجب ألا يغيّر HR هذا الربط (فهو يخدم التعويضات). بدلاً من ذلك يُضاف جدول `hr_ledger_account_mappings` أو كتلة JSON `hr` في `company_settings` بالأدوار: `NET_PAY`، `SI_EMPLOYEE`، `SI_EMPLOYER`، `INCOME_TAX`، `OTHER_DEDUCTION`، `EMPLOYEE_LOAN`، `EOS_PROVISION`، `EOS_PAYABLE`، `FINES_INCOME`. هذا يحاكي النمط القائم ويُبقي اختيار الحساب قابلاً للتعديل من المالك دون المساس بالكود.

---

## 13. الأدوار والصلاحيات

### 13.1 القيد: نموذج الأدوار الحالي تعداد ثابت

`app_role = owner | manager | accountant | cashier | warehouse`، ويُستخدم في:
`ROUTE_ACCESS`، `ROUTE_REGISTRY.requiredRoles`، `hasRole()` في الباك إند، ومساعدات RLS.

وإضافة دور `hr` إلى التعداد تعني **ترحيلاً للمخطط مع تغيير سلوكي واسع** (كل فحص دور، كل باقة، كل سياسة RLS). التوصية: **لا يُضاف دور في الإصدار الأول.** بدلاً من ذلك:

1. تبقى الأدوار الخمسة كبوابة خشنة (الوصول على مستوى الصفحة).
2. يُضاف **طبقة قدرات** للسلطة الخاصة بـ HR (من يعتمد الإجازات، ومن يعتمد الرواتب، ومن يرى الرواتب) تُخزَّن في `hr_role_grants (user_id, capability, granted_by, granted_at)` ويُفرضها الباك إند عبر `authorize(session, capability, resource)`.
3. تُعرض المنح في `/settings?section=users` (شاشة المستخدمين القائمة) كلوحة HR — لا كنظام إدارة مستخدمين جديد.

> هذا يحافظ على ADR-005 (القدرات في الباك إند) دون زعزعة نموذج الأدوار العالمي، ويمنح المالك المرونة التي تحتاجها وحدة HR حقيقية (مثلاً مدير يعتمد الإجازات لكن يجب ألا يرى الرواتب).

### 13.2 دليل القدرات

| القدرة | المعنى | الحائزون افتراضياً |
| :--- | :--- | :--- |
| `hr.employee.view` | عرض دليل الموظفين (الهوية غير المالية) | owner, manager |
| `hr.employee.manage` | إنشاء/تعديل الموظفين والعقود والمستندات | owner, manager |
| `hr.salary.view` | عرض هيكل الراتب وقسائم الرواتب وسطور الرواتب | owner, manager, accountant |
| `hr.salary.manage` | تغيير مكوّنات/مبالغ الراتب | owner |
| `hr.attendance.record` | إدخال/استيراد الحضور | owner, manager, warehouse |
| `hr.attendance.approve` | اعتماد الوقت الإضافي / تصحيحات الحضور | owner, manager |
| `hr.leave.request` | تقديم إجازة نيابةً | owner, manager |
| `hr.leave.approve` | اعتماد/رفض الإجازة | owner, manager (+ منح) |
| `hr.payroll.prepare` | إنشاء/حساب/مراجعة التشغيلات | owner, accountant |
| `hr.payroll.approve` | اعتماد التشغيلات (فصل المهام) | owner (+ منح، لا المُعِد أبداً) |
| `hr.payroll.post` | الترحيل إلى المحاسبة | owner, accountant |
| `hr.payroll.pay` | تنفيذ الدفع | owner, accountant |
| `hr.payroll.reverse` | عكس تشغيل مُرحَّل | owner |
| `hr.loan.manage` | إنشاء/صرف/إعادة هيكلة القروض | owner, accountant |
| `hr.termination.manage` | الإنهاء والتسوية | owner |
| `hr.settings.manage` | إعدادات HR، المكوّنات، أنواع الإجازات | owner |
| `hr.reports.view` | تقارير ولوحة HR | owner, manager, accountant |

### 13.3 فصل المهام (مفروض في حالة الاستخدام)

| القاعدة | آلية الفرض |
| :--- | :--- |
| مُعِد التشغيل لا يعتمده. | `approve()` يرفض `session.userId === run.calculated_by` إلا إذا كان المستخدم `owner` **و** إعداد الشركة `allowOwnerSelfApproval` صحيحاً. |
| الترحيل يتطلب اعتماداً. | `post()` يرفض إلا إذا `status = APPROVED`. |
| العكس يتطلب سبباً وصلاحية منفصلة. | `reverse()` يتطلب `hr.payroll.reverse` + سبباً غير فارغ. |
| الدفع يتطلب الترحيل. | `pay()` يرفض إلا إذا `status = POSTED`. |
| لا يُرحَّل الراتب مرتين. | فهرس فريد + فحص الحالة. |
| تغييرات الراتب مدقّقة قبل/بعد. | صف `audit_logs` باسم `hr.salary.changed` مع لقطة المكوّن. |

### 13.4 سرية الرواتب (التصميم التقني)

لا يمكن لـ RLS إخفاء *الأعمدة*؛ فهو يخفي *الصفوف*. ولأن الموظفين في جدول واحد، يجب فرض سرية الراتب في موضعين:

1. **حذف الحقول على مستوى API** — `GET /hr/employees` و`/hr/employees/:id` يُرجعان حقول الراتب فقط إذا كانت الجلسة تحمل `hr.salary.view`. وإلا يحذفها الـ DTO (حذفاً لا `null`) وتتلقى الواجهة `canViewSalary: false`.
2. **نقطة راتب منفصلة** — `/hr/employees/:id/salary` و`/hr/payroll/*` تتطلب `hr.salary.view` على مستوى المتحكم/الحارس؛ فلا يمكن للعميل الحصول على بيانات الرواتب بنداء نقطة «مخفية».
3. **شبكة RLS** — `hr_payroll_lines`، `hr_payroll_line_components`، `hr_employee_components` تستخدم `is_staff()` للقراءة، **لكن** الباك إند لا يستخدم JWT المستخدم لقراءات الرواتب أبداً؛ بل يخوّل صراحةً أولاً. (وفق ADR-005، يبقى RLS كدفاع في العمق.)
4. **تدقيق القراءات** — كل عرض للراتب عبر نقطة الراتب يُسجَّل (`hr.salary.viewed`) حين يكون `company_settings.hr.auditSalaryViews` صحيحاً.

### 13.5 مصفوفة الوصول إلى المسارات

| المسار | owner | manager | accountant | cashier | warehouse |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `/hr` | ✅ | ✅ | — | — | — |
| `/hr/employees` | ✅ | ✅ | عرض فقط | — | — |
| `/hr/employees/$id` | ✅ | ✅ | بلا رواتب | — | — |
| `/hr/employees/$id/salary` | ✅ | ✅ | ✅ | — | — |
| `/hr/departments`، `/hr/positions` | ✅ | ✅ | — | — | — |
| `/hr/attendance` | ✅ | ✅ | قراءة | — | ✅ |
| `/hr/attendance/daily` | ✅ | ✅ | — | — | — |
| `/hr/shifts`، `/hr/shifts/roster` | ✅ | ✅ | — | — | قراءة |
| `/hr/overtime` | ✅ | ✅ | — | — | — |
| `/hr/leaves` | ✅ | ✅ | — | — | — |
| `/hr/leaves/balances` | ✅ | ✅ | قراءة | — | — |
| `/hr/leaves/types` | ✅ | — | — | — | — |
| `/hr/payroll` … `/hr/payroll/runs/*` | ✅ | قراءة | ✅ | — | — |
| `/hr/payroll/components` | ✅ | — | ✅ | — | — |
| `/hr/payroll/adjustments` | ✅ | — | ✅ | — | — |
| `/hr/payroll/payslips` | ✅ | ✅ | ✅ | — | — |
| `/hr/loans` | ✅ | قراءة | ✅ | — | — |
| `/hr/terminations` | ✅ | قراءة | — | — | — |
| `/hr/documents` | ✅ | ✅ | — | — | — |
| `/hr/assets` | ✅ | ✅ | — | — | ✅ |
| `/hr/performance` | ✅ | ✅ | — | — | — |
| `/hr/reports/*` | ✅ | ✅ | ✅ | — | — |
| `/hr/settings` | ✅ | — | — | — | — |

التنفيذ: تُضاف هذه إلى `ROUTE_REGISTRY` (`requiredRoles`) وتُحاكى في `ROUTE_ACCESS` كقواعد احتياطية. ثم تُدقّق فحوص القدرات داخل الصفحة (الأزرار والنقاط).

### 13.6 حراس الباك إند

```text
@UseGuards(SupabaseAuthGuard)            // المصادقة
hr.controller → this.hrAuth.assert(session, 'hr.payroll.post', { runId })
```

لا تعتمد أي نقطة على دور يرسله العميل. وكل انتقال حالة يعيد فحص القدرة **و** حالة المستند داخل المعاملة.

---

## 14. التقارير

### 14.1 دليل التقارير

| # | التقرير | الفلاتر الرئيسية | المخرجات | المصدر |
| :--- | :--- | :--- | :--- | :--- |
| R-01 | **سجل الرواتب** | التشغيل، الإدارة، مركز التكلفة | جدول، CSV، PDF | `hr_payroll_lines` + المكوّنات |
| R-02 | **قسيمة الراتب** | الموظف، التشغيل | PDF (ثنائي اللغة) | السطر + المكوّنات + العقد |
| R-03 | **ملف التحويل البنكي** | التشغيل، البنك | CSV/XLSX (الحساب، IBAN، المبلغ) | السطور + بنك الموظف |
| R-04 | **ملخص الرواتب حسب الإدارة / مركز التكلفة** | نطاق الفترة | جدول + مخطط | السطور + `cost_center_id` |
| R-05 | **اتجاه تكلفة الرواتب** | 12 شهراً | مخطط | التشغيلات |
| R-06 | **قانوني — التأمينات الاجتماعية** | الفترة، الحصة | جدول + تصدير | حركات `2223`/`2224` |
| R-07 | **قانوني — ضريبة الدخل** | الفترة | جدول + تصدير | حركات `2225` |
| R-08 | **مطابقة الأستاذ — تسوية الرواتب** | الفترة | مدين/دائن مقابل الالتزامات، الفروقات | `journal_lines` مفلترة بـ `hr_*` + الحساب |
| R-09 | **ملخص الحضور** | نطاق التواريخ، الإدارة | جدول (حاضر/غائب/متأخر/نصف) | `hr_attendance_days` |
| R-10 | **تفاصيل التأخير والغياب** | نطاق التواريخ، الموظف | جدول | `hr_attendance_days` |
| R-11 | **تقرير الوقت الإضافي** | نطاق التواريخ، الإدارة | جدول + التكلفة | `hr_overtime_requests` |
| R-12 | **أرصدة الإجازات** | السنة، النوع، الإدارة | جدول | `hr_leave_balances` |
| R-13 | **استخدام الإجازات** | نطاق التواريخ | جدول | `hr_leave_requests` |
| R-14 | **أعمار القروض والمستحق** | الحالة، الموظف | جدول | `hr_loans` + الأقساط |
| R-15 | **سجل السلف** | الفترة | جدول | القروض من نوع `ADVANCE` |
| R-16 | **عدد الموظفين** | تاريخ القطع، الإدارة، الفرع | KPI + جدول | `hr_employees` |
| R-17 | **الدوران والتسرب** | السنة | مخطط + جدول | الإنهاءات مقابل عدد الموظفين |
| R-18 | **التزام مكافأة نهاية الخدمة** | تاريخ القطع | جدول | رصيد `2227` + تقدير لكل موظف |
| R-19 | **كشف تكلفة الموظف** | الموظف، السنة | جدول | الرواتب + القانوني |
| R-20 | **انتهاء العقود** | نافذة | جدول | العقود |
| R-21 | **انتهاء المستندات** | نافذة | جدول | المستندات |
| R-22 | **عهدة الأصول** | الموظف، الحالة | جدول | `hr_employee_assets` |
| R-23 | **تداخل المصروفات مع الرواتب** | الفترة | جدول استثناءات | المصروفات على `5221` مقابل التشغيلات المُرحَّلة |

### 14.2 نمط التنفيذ

التقارير **مدعومة بمزوّدات**، لا محسوبة في الصفحة:

- الباك إند: `GET /hr/reports/<id>` بفلاتر مُتحققة بـ zod، وتجميع SQL في `hr/infrastructure/reports.repository.ts` (ملف SQL خام مُعامَل لكل ADR-004)، وترقيم keyset/limit.
- الواجهة: تسجيل مزوّد يُنفّذ `IDataProvider` (`src/lib/reports/data-providers/types.ts`)، فيعمل تصدير CSV وقواعد الأعمدة دون تغيير.
- التصديرات الثقيلة (قسائم جماعية، ملف بنكي) تعمل على الخادم وتُبثّ؛ ولا يتصفح المتصفح كل الرواتب صفحةً صفحة.

### 14.3 لوحات المتابعة

عناصر لوحة `/hr`:

| العنصر | الحساب | المخطط |
| :--- | :--- | :--- |
| عدد الموظفين | `COUNT(hr_employees) WHERE status='ACTIVE'` | KPI |
| تعيينات/خروجات (الشهر) | تاريخ بداية العقد / تاريخ الإنهاء | KPI |
| تكلفة الرواتب (الشهر) | إجماليات التشغيل المُرحَّل | KPI + خط اتجاه |
| حضور اليوم | حاضر / غائب / في إجازة | حلقي |
| دقائق التأخير (الشهر) | مجموع | أعمدة |
| الاعتمادات المعلّقة | إجازات + وقت إضافي + تشغيلات رواتب | قائمة KPI |
| القروض المستحقة | مجموع `hr_loans.outstanding` | KPI |
| انتهاء المستندات (30 يوماً) | عدد | قائمة تحذير |
| تكلفة الرواتب حسب الإدارة | التشغيل المُرحَّل مُجمَّعاً حسب مركز التكلفة | أعمدة أفقية |
| التزام التأمينات والضريبة | أرصدة `2223+2224+2225` | KPI |

كل العناصر تعيد استخدام `Card` و`StatusBadge` و`Recharts` و`EmptyState` لحالة «لا تشغيل رواتب بعد».

---

## 15. مراحل التنفيذ

كل مرحلة قابلة للتسليم مستقلاً، وتُغلق ببوابات المشروع (`npm run lint`، `tsc`/بناء الباك إند، اختبارات الوحدات، اختبار معاملات لأي عملية مالية)، وتُحدّث `docs/decisions/DECISIONS-LOG.md` لكل قرار سلوكي.

### المرحلة 0 — الأساس والضوابط (≈ دورة واحدة)

| المخرج | التفصيل |
| :--- | :--- |
| هيكل النطاق | `backend/src/modules/hr/{hr.module.ts, controllers, services, domain, infrastructure, dto}` + `MANIFEST.md` (المالك، الحدود، الجداول المملوكة، العقود) وفق ADR-008. |
| هيكل التخويل | `HrAuthService` (فحوص القدرات)، جدول `hr_role_grants` + RLS. |
| هيكل التنقل | `RouteCategory "hr"`، مدخل `SIDEBAR_SECTION_ORDER`، مسار `/hr` فارغ، `SYSTEM_MODULES.hr`، ترجمة `nav.section.hr`. |
| الإعدادات | `hr_settings` (أو JSON `company_settings.hr`) + قراءة/كتابة `/hr/settings`. |
| البوابة | lint/build أخضر؛ القائمة الجانبية تُعرض؛ مسار HR غير المعروف مرفوض؛ اختبارات القدرات. |

### المرحلة 1 — البيانات الرئيسية للتنظيم (≈ دورة واحدة)

الإدارات (شجرة)، الوظائف، ربط الفرع بـ `warehouses`، ربط مركز التكلفة الاختياري. الصفحات 2–3. بلا أثر مالي.

**البوابة:** اختبار هرمية إدارات آمنة من الدوران؛ حارس الحذف (إدارة مستخدمة)؛ اختبارات الوصول إلى المسارات.

### المرحلة 2 — الموظفون والعقود وهيكل الراتب (≈ دورتان)

سجل الموظفين + صفحة 360، العقود بسريان زمني، دليل المكوّنات وإسناداتها، البيانات الوصفية للمستندات، FK `expense_entries.employee_id`.

**البوابة:** اختبار قيد العقد النشط الواحد؛ اختبار حل السريان الزمني؛ اختبار حذف حقول الراتب (مدير بلا `hr.salary.view` لا يتلقى مبالغ)؛ صفوف تدقيق عند تغيير الراتب.

### المرحلة 3 — الوقت والحضور والورديات والعطلات (≈ دورتان)

قوالب الورديات، الجداول، شبكة الحضور اليومي، سير الوقت الإضافي، تقويم العطلات. ويصبح الحضور مدخل الرواتب.

**البوابة:** منع تكرار اليوم (`employee_id, work_date`)؛ حضور الفترة المقفلة للقراءة فقط؛ آلة حالات اعتماد الوقت الإضافي؛ اختبار معاملات الإدخال الجماعي.

### المرحلة 4 — إدارة الإجازات (≈ 1.5 دورة)

أنواع الإجازات، قواعد الاستحقاق، دفتر الأرصدة، سير الطلبات، التكامل مع أيام الأجر المستحقة.

**البوابة:** الرصيد لا يصبح سالباً إلا إذا سمحت السياسة؛ رفض التداخل؛ لاتكرار الاستحقاق (تشغيل مهمة الاستحقاق مرتين لنفس الشهر لا يُضاعف الرصيد).

### المرحلة 5 — محرك الرواتب (≈ 3 دورات)

الفترات، التشغيلات، الحساب (تناسب، مكوّنات، وقت إضافي، إجازة غير مدفوعة، أقساط قروض، قانوني)، لوحة الاستثناءات، التعديلات، المراجعة/الاعتماد، توليد قسائم الرواتب (بلا ترحيل بعد).

**البوابة:** اختبارات الملفات الذهبية — مجموعة بيانات ثابتة يجب أن تُنتج مبالغ متوقعة بدقة منزلتين؛ الصافي السالب محجوب؛ نقص بيانات البنك يُعلَّم؛ إعادة الحساب حتمية (نفس المدخلات → نفس المخرجات)؛ اختبار أداء على 1,000 موظف.

### المرحلة 6 — محاسبة الرواتب وإضافات الدليل (≈ دورتان)

`cost_center_id`/`project_id` على `journal_lines`؛ الحسابات الجديدة (`2222`–`2229`، `1232`، `5241`، `4912`)؛ `hr_ledger_account_mappings`؛ ترحيل الاستحقاق (P-01)، العكس (P-07)، صرف القرض (P-05)، التسوية القانونية (P-03/P-04)، مكافأة نهاية الخدمة (P-06)، توزيع مركز التكلفة.

**البوابة (حرجة):** التشغيل المُرحَّل يُنتج قيداً **متوازناً**؛ إجمالي المدين = إجمالي الدائن = إجمالي التشغيل + مساهمات المنشأة؛ فرادة `source_type/source_id` يُثبتها محاولة ترحيل مزدوج؛ الترحيل في فترة مالية مقفلة مرفوض بالرسالة العربية القائمة؛ العكس يعيد الحالة ويُنشئ قيداً مقابلاً؛ اختبار rollback كامل عند فشل المحاسبة في منتصف المعاملة.

### المرحلة 7 — المدفوعات وواجهة القروض والإنهاء والتقارير ولوحات المتابعة (≈ 3 دورات)

حزم الدفع عبر الخزينة (P-02)، سجل القروض/السلف وجدولتها، معالج الإنهاء والتسوية النهائية، كل التقارير R-01…R-23، لوحة HR، تنبيهات انتهاء المستندات، عهدة الأصول.

**البوابة:** الدفع لا يتجاوز صافي الأجر المستحق؛ الدفع الجزئي مدعوم والحالة تعكسه؛ الإنهاء يمنع التشغيلات التالية؛ إجماليات الملف البنكي تساوي إجماليات المدفوع؛ فرق تقرير المطابقة = 0 على مجموعة بيانات نظيفة.

### المرحلة 8 — الأداء (اختياري) والخدمة الذاتية (مستقبل)

دورات التقييم خلف مفتاح وحدة؛ والخدمة الذاتية للموظف (قسائم، طلبات إجازة، أرصدة) كإصدار منفصل محدود النطاق بمجموعة صلاحيات خاصة.

### ملخص المراحل

| المرحلة | الأسابيع (تقديرية) | الأثر المالي | يعتمد على |
| :--- | ---: | :--- | :--- |
| 0 الأساس | 2 | لا شيء | — |
| 1 التنظيم | 2 | لا شيء | 0 |
| 2 الموظفون والعقود | 4 | لا شيء | 1 |
| 3 الوقت والحضور | 4 | لا شيء | 2 |
| 4 الإجازات | 3 | لا شيء | 3 |
| 5 محرك الرواتب | 6 | حساب فقط | 2،3،4 |
| 6 محاسبة الرواتب | 4 | **الترحيل** | 5، المحاسبة |
| 7 المدفوعات والقروض والتقارير | 6 | **التسوية** | 6، الخزينة |
| 8 الأداء / ESS | 3+ | لا شيء | 7 |

---

## 16. المخاطر والحالات الحدية

### 16.1 المخاطر المعمارية

| # | الخطر | الاحتمال | الأثر | التخفيف |
| :--- | :--- | :--- | :--- | :--- |
| R1 | **`journal_lines` بلا مركز تكلفة** → توزيع الرواتب غير قابل للتقرير من الأستاذ. | مؤكد | عالٍ | إضافة مخطط في المرحلة 6؛ لا يُسلَّم ترحيل الرواتب قبلها. |
| R2 | وضع HR تحت الخزينة في سلّم الاعتماد → استيرادات صاعدة. | متوسط | عالٍ | إعلان HR كـ **L13**؛ وفرضه بـ `arch-dep-scan` القائم وحدود ESLint. |
| R3 | تسرّب منطق الرواتب إلى SQL «من أجل السرعة». | متوسط | عالٍ | بوابة مراجعة الكود: لا `INSERT INTO journal_*` خارج مستودع المحاسبة؛ وقاعدة ESLint تمنع SQL الخام خارج `infrastructure/` أصلاً. |
| R4 | ازدواج المحاسبة: تشغيل رواتب **و** مستند مصروف رواتب. | عالٍ (سلوك معتاد) | عالٍ | تقرير المطابقة R-23؛ حجب سطور `5221` اليدوية للفترات التي فيها تشغيل مُرحَّل (تحقق لا مشغّل قاعدة); سياسة موثّقة. |
| R5 | تسرّب بيانات الرواتب عبر نقطة عامة. | متوسط | حرج | حذف الحقول + نقاط مخصصة + تدقيق؛ اختبار بحساب مدير. |
| R6 | إضافة دور `hr` إلى `app_role` يكسر حراس المسارات/الباقات. | متوسط | متوسط | عدم إضافة دور في الإصدار الأول؛ استخدام القدرات (§13.1). |

### 16.2 الحالات الحدية التجارية/الحسابية

| # | الحالة الحدية | السلوك المتوقع |
| :--- | :--- | :--- |
| E1 | موظف عُيّن وسط الشهر | تناسب بأيام الأجر (السياسة: أيام تقويمية أو أيام عمل)؛ ويُخزَّن الأساس على التشغيل للتدقيق. |
| E2 | إنهاء وسط الشهر | التشغيل النهائي يناسب الراتب، ويُسيّل الإجازة المتبقية، ويسترد القروض، ويسوّي مكافأة نهاية الخدمة، ويُرجع العهد. |
| E3 | إجازة غير مدفوعة تمتد على فترتين | تُقسَّم يومياً بين التشغيلين؛ وكل تشغيل يستهلك أيامه فقط. |
| E4 | تغيير راتب بأثر رجعي | يُنشئ مكوّن متأخرات في التشغيل التالي؛ والتاريخ لا يُعاد كتابته أبداً. |
| E5 | قسط قرض > الرصيد المتبقي | يُحدّ عند الرصيد ويُغلق القرض في التشغيل نفسه. |
| E6 | قسط قرض > صافي الأجر | حجب سطر التشغيل (استثناء) أو تأجيل حسب السياسة؛ ولا صافي سالب أبداً. |
| E7 | الموظف بلا بيانات بنك | استثناء؛ ويمكن دفعه في حزمة نقدية. |
| E8 | تشغيلان لنفس الفترة | قيد فريد على `(period_id)` للتشغيلات غير الملغاة. |
| E9 | الترحيل بعد إقفال الفترة المالية | مرفوض بـ `assertPeriodOpen` بالرسالة القائمة؛ على المستخدم إعادة الفتح أو تغيير التاريخ. |
| E10 | عكس بعد دفع جزئي | محجوب؛ يتطلب خطوة استرداد وتعديلاً موثّقاً. |
| E11 | تغيير العملة وسط السنة | التشغيلات تحفظ لقطة العملة؛ والتقارير لا تخلط العملات بصمت. |
| E12 | انزلاق التقريب عبر 1,000 موظف | التقريب لكل سطر لمنزلتين؛ والإجماليات مجموع السطور المقرّبة؛ والقيد يستخدم هذه الإجماليات (ولا يعيد تقريب المجاميع). |
| E13 | استيراد حضور مكرر | Upsert على `(employee_id, work_date)` بعلم المصدر؛ والاستيراد لا-تكرارَي ببصمة الملف. |
| E14 | تداخل إجازة مع عطلة | أيام العطلات لا تُخصم من الرصيد. |
| E15 | وردية ليلية تعبر منتصف الليل | علم `cross_midnight`؛ ويُحسب الوقت العامل من طوابع زمنية مطلقة. |
| E16 | موظف مرتبط بمستخدم معطّل | الرواتب تستمر؛ والدخول محجوب؛ وسير الإنهاء يُنبّه. |
| E17 | تشغيل بتاريخ رجعي في فترة HR مقفلة | حالة فترة HR تحجب إعادة الحساب؛ والحضور للفترات المقفلة للقراءة فقط. |
| E18 | تغيير مساهمة المنشأة بحكم القانون | النسب تعيش في بيانات المكوّن بـ `effective_from`؛ بلا تغيير كود. |
| E19 | إعادة تعيين موظف | عقد جديد، ونفس سجل الموظف؛ والتاريخ محفوظ؛ وكود جديد اختياري. |
| E20 | تشغيل بمبلغ صفر (كل الإجازات غير مدفوعة) | لا يُرحَّل إلا إذا كان الإجمالي > 0؛ وإلا `CANCELLED` بسبب. |

### 16.3 مخاطر ترحيل البيانات

- قيم `expense_entries.employee_id` الحالية معرّفات UUID حرة **بلا ضمان مرجعي**. وإضافة الـ FK تتطلب فحصاً مسبقاً: الصفوف التي لا يوجد `employee_id` فيها ضمن `hr_employees` يجب إما إفراغها من القيمة (موثّقاً) أو ربطها. يُنفَّذ ذلك في المرحلة 2 بتقرير، ولا يُنفَّذ عشوائياً أبداً.
- مصروفات الرواتب القديمة المُرحَّلة بالفعل على `5221` يجب ألا «يُعاد ترحيلها» بالرواتب. يُشغَّل R-23 قبل أول تشغيل رواتب حي لتقدير التداخل.

---

## 17. ترتيب التطوير الموصى به

الترتيب أدناه مُختار بحيث **تكون كل خطوة مفيدة بذاتها، وكل خطوة مالية متوفرة لها بياناتها المسبقة مسبقاً**.

```text
1. الأساس (المرحلة 0)
      └─ هيكل النطاق، القدرات، التنقل، الإعدادات
2. التنظيم (المرحلة 1)
      └─ الإدارات → الوظائف → ربط الفرع/مركز التكلفة
3. الموظفون والعقود (المرحلة 2)
      └─ ملف الموظف 360، إصدارات العقود، هيكل الراتب، FK المصروفات
4. الوقت والحضور (المرحلة 3)
      └─ الورديات → الجداول → الحضور اليومي → الوقت الإضافي → العطلات
5. الإجازات (المرحلة 4)
      └─ الأنواع → الاستحقاق → الأرصدة → الطلبات → أيام الأجر
6. محرك الرواتب (المرحلة 5)  ← بلا ترحيل بعد
      └─ الفترات → التشغيلات → الحساب → الاستثناءات → الاعتماد → قسائم الرواتب
7. أساس المحاسبة (المرحلة 6a)
      └─ إضافات الدليل (2222…2229، 1232، 5241، 4912)
      └─ journal_lines.cost_center_id / project_id
      └─ hr_ledger_account_mappings
8. ترحيل الرواتب (المرحلة 6b)  ← أول حركة أموال
      └─ P-01 استحقاق → P-07 عكس → P-05 قروض → P-03/P-04 قانوني → P-06 مكافأة نهاية الخدمة
9. المدفوعات والخزينة (المرحلة 7a)
      └─ حزم تسوية P-02 → الملف البنكي → الدفعات الجزئية
10. القروض والإنهاء والأصول (المرحلة 7b)
      └─ دورة حياة القرض → التسوية النهائية → مخالصة العهدة
11. التقارير ولوحات المتابعة (المرحلة 7c)
      └─ R-01…R-23 → بوابة المطابقة
12. الأداء والخدمة الذاتية (المرحلة 8، اختياري)
```

### لماذا هذا الترتيب

1. **البيانات قبل المال.** لا تكون الرواتب صحيحة بلا عقود وحضور وإجازات؛ ولا يكون الترحيل صحيحاً بلا حسابات ومراكز تكلفة.
2. **المحرك قبل الترحيل.** الحساب قابل للعكس والاختبار معزولاً (الملفات الذهبية)؛ والترحيل لا. وفصل المرحلة 5 عن 6 يتيح للعمل التحقق من المبالغ قبل لمس أي دفتر.
3. **الدليل قبل الترحيل.** إضافة الحسابات بعد أول ترحيل تتطلب إعادة ربط قيود تاريخية — وهي أغلى أنواع الترحيل.
4. **الاستحقاق قبل الدفع.** يجب أن يوجد الالتزام قبل التسوية، وإلا يصبح التطبيق مستحيلاً.
5. **المطابقة قبل الإطلاق.** R-23 وR-08 هما بوابة القبول؛ ويثبتان أن الرواتب لم تُضاعف احتساب رواتب سُجلت سابقاً كمصروفات.

### تعريف الإنجاز (على مستوى الوحدة)

- [ ] كل مسارات HR مسجّلة في `ROUTE_REGISTRY` + `ROUTE_ACCESS`؛ والقائمة الجانبية/البحث الشامل/لوحة الأوامر تُظهرها بشكل صحيح لكل دور.
- [ ] كل شاشات HR مركّبة حصراً من المكوّنات المشتركة؛ بلا جدول/نافذة/لون مخصص.
- [ ] كل النصوص عربي/إنجليزي عبر `t()`؛ وكل شاشة مختبَرة في RTL وLTR، حاسوب وجوال.
- [ ] كل قيود الرواتب تُنشأ عبر `AccountingService`؛ صفر كتابات يومية خام.
- [ ] كل انتقال حالة مدقّق؛ وكل انتقال مالي له اختبار معاملات (نجاح + rollback عند فشل جزئي + إعادة محاولة لا-تكرارية).
- [ ] سرية الرواتب مختبَرة بحساب مدير بلا `hr.salary.view`.
- [ ] فرق تقرير المطابقة = 0 على مجموعة بيانات القبول.
- [ ] `npm run lint` وبناء الباك إند أخضر؛ و`DECISIONS-LOG.md` محدَّث.

---

## الملحق أ — مخطط وحدة الباك إند (HR)

```text
backend/src/modules/hr/
├── hr.module.ts
├── controllers/
│   ├── employees.controller.ts
│   ├── organisation.controller.ts
│   ├── attendance.controller.ts
│   ├── leave.controller.ts
│   ├── payroll.controller.ts
│   ├── loans.controller.ts
│   ├── termination.controller.ts
│   ├── documents.controller.ts
│   └── hr-reports.controller.ts
├── services/
│   ├── employees.service.ts
│   ├── contracts.service.ts
│   ├── attendance.service.ts
│   ├── leave.service.ts
│   ├── payroll-calculation.service.ts
│   ├── payroll-posting.service.ts     # يستدعي AccountingService
│   ├── loans.service.ts
│   ├── termination.service.ts
│   └── hr-auth.service.ts             # فحوص القدرات
├── domain/
│   ├── payroll.rules.ts               # التناسب، الإجمالي/الصافي، القانوني
│   ├── attendance.rules.ts
│   ├── leave.rules.ts
│   └── loan.rules.ts
├── infrastructure/
│   ├── employees.repository.ts
│   ├── attendance.repository.ts
│   ├── payroll.repository.ts
│   ├── loans.repository.ts
│   └── hr-reports.repository.ts
└── dto/
    ├── employee.dto.ts
    ├── payroll.dto.ts
    └── …
```

ربط الوحدة يحاكي `ExpensesModule`: `imports: [IdentityModule, AccountingModule, TreasuryModule]`، والمزوّدات مُصدَّرة للتقارير.

## الملحق ب — مخطط الواجهة

```text
src/lib/hr/
├── types.ts                 # عقود DTO محاكية للباك إند
├── query-keys.ts            # hrKeys.*
├── formatting.ts            # تسميات خاصة بالرواتب (الحالة → النغمة)
└── api.ts                   # غلاف رقيق فوق nestApi.hr.*

src/hooks/
├── use-hr-employees.ts
├── use-hr-attendance.ts
├── use-hr-leaves.ts
├── use-hr-payroll.ts
└── use-hr-loans.ts

src/components/hr/
├── employee-card.tsx
├── payroll-run-summary.tsx
├── payroll-exceptions-panel.tsx
├── payslip-print.tsx        # محوّل UnifiedDocumentData
└── attendance-grid.tsx

src/routes/_app.hr*.tsx      # الصفحات (بيانات ونصوص فقط)
```

## الملحق ج — مدخلات سجل القرارات التي تتطلبها هذه الخطة

| القرار | التبرير |
| :--- | :--- |
| نطاق HR = L13 (فوق الخزينة) | يستدعي المحاسبة والخزينة؛ ولا يستدعيه شيء صاعداً. |
| إعادة استخدام `expense_cost_centers` بدل مراكز تكلفة HR جديدة | بعد واحد للـ ERP كله؛ يتجنب تقارير مشقوقة. |
| إضافة `cost_center_id` إلى `journal_lines` | الطريقة الوحيدة لتقرير توزيع الرواتب من الأستاذ. |
| عدم إضافة `app_role` باسم `hr` | تجنب اهتزاز نموذج الأدوار العالمي؛ استخدام القدرات. |
| حسابات مستحقة جديدة `2222`–`2229`، ومدينة `1232`، ومصروف `5241` | يجب أن تكون التزامات الرواتب قابلة للمطابقة لكل طبيعة. |
| الرواتب ليس مستند مصروف | يمنع الازدواج؛ وكلاهما يُنتج قيود يومية. |
| الموظفون ≠ المستخدمون | كثير من الموظفين لا يسجّلون الدخول أبداً؛ والهوية ليست الموارد البشرية. |

---

*نهاية المستند.*
