# تقرير تنفيذ المرحلة 10 — العملات المتعددة (الاستعداد لتعدد الشركات)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 10 + سيناريو §14.9)
**النطاق المنفَّذ:** ترحيل المخطط (`company_settings.fx_rate_sharing` + فهارس `company_id`)، سياق الشركة من الجلسة، سياسة مشاركة/عزل أسعار الصرف في `CurrencyService`/`CurrencyRepository`، تمرير `company_id` في الخدمات (تسعير المستندات + وسم رؤوس المستندات)، والاختبارات الشاملة لسيناريو §14.9.
**الحالة:** ✅ مكتملة — الاستعداد لتعدد الشركات جاهز على مستوى المخطط والخدمات دون أي تغيير على السلوك الأحادي الحالي.

---

## 1. المنجزات

### 1.1 المخطط — `supabase/migrations/20261231000009_multi_company_readiness.sql`

| البند | التفصيل |
|---|---|
| سياسة تشارك أسعار الصرف | `company_settings.fx_rate_sharing` نصّي `NOT NULL DEFAULT 'SHARED'` مع `CHECK (IN ('SHARED','ISOLATED'))`. |
| فهارس `company_id` | `exchange_rates (company_id, from, to, effective_date DESC)`، `fx_revaluations (company_id, revaluation_date DESC)`، وفهارس جزئية `WHERE company_id IS NOT NULL` على الرؤوس المالية (`journal_entries`, `sales_invoices`, `purchase_invoices`, `sales_returns`, `purchase_returns`, `treasury_vouchers`, `expense_entries`). |
| التوثيق | `COMMENT` على معنى `company_id`: `NULL` = المنشأة الحالية الأحادية (مشترك)، وقيمة = مستند/سعر خاص بشركة. |
| التوافق | قابل للتكرار (`IF NOT EXISTS`)، لا يعدّل/يحذف كائناً قائماً، و`NOTIFY pgrst, 'reload schema'` في النهاية. |

### 1.2 سياق الشركة من الجلسة — `core/auth/session-context.ts` + `supabase-auth.guard.ts`

- `extractCompanyId(claims)`: يقرأ `company_id` من جذر الـ JWT أو من `app_metadata`، ويقبل UUID الصالح فقط (غير ذلك = `undefined`).
- `ServerSession.companyId` و`companyScoped` تُشتقّان في `SupabaseAuthGuard` عند بناء الجلسة.
- `resolveCompanyContext(session)` → `{ companyId, scoped }`؛ بلا `company_id` = الوضع المشترك (`null`)، أي أن السلوك الأحادي الحالي لا يتغير.

### 1.3 سياسة مشاركة/عزل الأسعار — `core/company/company-policy.ts`

- `getFxRateSharingPolicy(tx)` تقرأ `company_settings.fx_rate_sharing` بالاحتياط الآمن `SHARED` (تتحمّل غياب العمود/العمود غير المُرحَّل أو مستودع اختبار جزئي).
- `isFxRateIsolated(tx)`: هل السياسة `ISOLATED`؟

### 1.4 حل السعر حسب الشركة — `CurrencyService` + `CurrencyRepository`

| الدالة | السلوك |
|---|---|
| `findDirectRate(tx, from, to, date, companyId?, isolated?)` | مع `companyId`: يُفضَّل سعر الشركة (`company_id = companyId`) ثم المشترك (`company_id IS NULL`) كاحتياط. مع `isolated = true`: أسعار الشركة فقط (لا مشترك). بلا `companyId`: السلوك القديم (كل الأسعار متساوية). |
| `listRates` | يعرض أسعار الشركة + المشتركة، أو الخاصة فقط عند `ISOLATED`. |
| `createRate` | في وضع `ISOLATED` يتطلب سياق شركة (`companyId`) وإلا يُرفض بـ `BusinessRuleError` (منعاً لإنشاء سعر «مشترك» يخلط الشركات)؛ ويُوسم السعر الجديد بـ `company_id = companyId` (أو `NULL` = مشترك). |
| `resolveRateInner(..., companyId?)` | يمرّر `companyId` لـ `findDirectRate` عبر المسارات الثلاثة (مباشر/معكوس/عابر) ويقرأ السياسة فقط عند وجود سياق شركة (كي لا يضيف استعلاماً في المسار الأحادي). |
| `resolveSessionRateInner(tx, session, from, to, date)` | ربط مباشر لـ `resolveCompanyContext(session)` بـ `resolveRateInner` (متاح لبقية الوحدات). |

### 1.5 تمرير سياق الشركة في الخدمات

- **المبيعات** (`SalesService`): تمرير `companyId` من الجلسة إلى حل سعر الصرف (`resolveRateInner`)، ووسم رأس الفاتورة (`insertSalesInvoice`) ورأس المرتجع (`insertSalesReturn`) بـ `company_id`.
- **المشتريات** (`PurchasingService`): نفس التمرير لحل السعر + وسم رأس الفاتورة (`insertPurchaseInvoice`) ورأس المرتجع (`insertPurchaseReturn`) بـ `company_id`.
- **المحاسبة** (`AccountingService`): `companyId` حقل جديد في `CreateJournalEntryInnerInput`؛ إن غاب يُشتقّ من الجلسة (`resolveCompanyContext(session).companyId`)، فيوسم `journal_entries.company_id` في كل قيد (يدوي ونظامي) — NULL في الوضع الأحادي.
- **الخزينة** (`TreasuryService`): `getBaseCurrency`/`getVesselCurrency` وحل السعر حسب الشركة، ووسم سندات الخزينة (`treasury_vouchers.company_id`) عند الإدراج.
- **إعادة التقييم** (`FxService.postRevaluation`): يُوسم رأس `fx_revaluations` بمعرّف شركة الجلسة.
- **المصروفات** (`ExpensesService`): وسم رأس `expense_entries.company_id` عند الإنشاء.

### 1.6 الاختبارات — `backend/src/modules/currency/services/multi-company.test.ts` (8 اختبارات)

| الاختبار | ما يغطيه |
|---|---|
| `extractCompanyId …` | قبول UUID من الجذر أو `app_metadata` ورفض غير الصالح. |
| `sessionFromContext …` | `resolveCompanyContext` يُحدّد `scoped`؛ بلا شركة = مشترك. |
| `fx rate sharing policy …` | `SHARED` افتراضي وقراءة `ISOLATED` من `company_settings`. |
| `fx rate sharing policy tolerates …` | الاحتياط الآمن عند غياب الاستعلام. |
| `SHARED policy: company-specific preferred` | تفضيل سعر الشركة على المشترك + الشركة الأخرى ترى المشترك (سيناريو §14.9). |
| `SHARED policy: without a company scope` | السلوك الأحادي (مشترك) دون تغيير. |
| `ISOLATED policy: only own rate` | كل شركة ترى سعرها فقط؛ بلا سعر خاص لا تُرى الأسعار المشتركة. |
| `ISOLATED policy: adding without scope rejected` | رفض إضافة سعر مشترك في وضع العزل (لا كتابة في `exchange_rates`). |
| `AccountingService stamps journal entries …` | القيد يأخذ `companyId` من الجلسة، و`null` في الوضع الأحادي. |
| `SalesRepository.insertSalesInvoice writes company_id` | نص SQL يحوي `company_id` والمعامل مربوط بالقيمة. |

> ملاحظة: الاختبارات تُنفَّذ كوحدة/تكامل بمعاملات وهمية (Mock/AST-less) لأن بيئة التنفيذ لا تمتلك قاعدة مُرحَّلة؛ الترحيل نفسه قابل للتكرار ومحمي بـ `IF NOT EXISTS`.

---

## 2. التحقق (Verification)

- ✅ **بناء الباك إند:** `npm run build` نجح.
- ✅ **اختبارات الباك إند الكاملة:** `npm test` — **117 ناجح، 0 فاشل** (كان 115؛ +2 اختبارات جديدة).
- ✅ **ESLint + Prettier** على ملفات وحدات `currency`, `sales`, `purchasing`, `accounting`, `treasury`, `expenses`, `core/auth`, `core/company`: نظيف؛ تنسيق Prettier مطبّق. (ملاحظة: `npm run lint` على مستوى الجذر يُبلغ عن 130 خطأ تنسيق قديماً في ملفات واجهة لم نمسّها، لا صلة لها بهذه المرحلة.)
- ✅ **فحص ترتيب الترحيلات:** `node scripts/checks/check-migrations-order.mjs` — سليم، والترحيل `20261231000009` مُدرج في `supabase/migrations/README.md`.

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| الافتراضي لسياسة التشارك | `SHARED` | الأسعار `company_id = NULL` مشتركة؛ الأسعار الخاصة بالشركة تُفضَّل عليها. |
| وضع العزل | `ISOLATED` | تُخفى الأسعار المشتركة عن الشركات؛ إضافة سعر بلا سياق شركة مرفوضة. |
| الطبيعة الأمامية للتغيير | متسامح مع غياب العمود | `to_jsonb(company_settings)->>'fx_rate_sharing'` يعيد `SHARED` دون كسر أي مسار قديم. |
| التوافق الخلفي | NULL = المنشأة الحالية الأحادية | لا تغيير على نتائج أي استعلام/قيد قائم؛ الأعمدة الجديدة اختيارية. |

---

## 4. ما تبقى (خارج نطاق المرحلة 10)

- ✅ **بند متابعة صغير (14.6 من المرحلة 9):** عمود «الأصلية» (`أصلي ≈ أساسي`) في تقارير المستندات (المبيعات/المشتريات/العملاء/الموردين) — **أُنجز** في `2026-12-20_multi-currency-followups-reports-and-invoice-currency.md`.
- ✅ **بند مؤجّل (من المرحلة 7):** اختيار العملة داخل محرّر الفاتورة (مبيعات/مشتريات) — **أُنجز** في نفس التقرير.
- **تعدد شركات مُفعّل فعلياً:** يتطلب إدارة كيانات الشركات ومستخدميها + عزل RLS متعدد الشركات (خارج نطاق العملات؛ المرحلة 10 هنا «الاستعداد» فقط).

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `supabase/migrations/20261231000009_multi_company_readiness.sql` | جديد — سياسة التشارك + فهارس `company_id` + التوثيق |
| `supabase/migrations/README.md` | تعديل — إدراج الترحيل `20261231000009` |
| `backend/src/core/auth/session-context.ts` | جديد — `CompanyContext`/`extractCompanyId`/`resolveCompanyContext` |
| `backend/src/core/auth/guards/supabase-auth.guard.ts` | تعديل — قراءة `company_id` من JWT وتعبئته في الجلسة |
| `backend/src/core/company/company-policy.ts` | جديد — قراءة سياسة `fx_rate_sharing` |
| `backend/src/modules/currency/infrastructure/currency.repository.ts` | تعديل — `listRates`/`findDirectRate`/`insertRate` بهترير الشركة |
| `backend/src/modules/currency/services/currency.service.ts` | تعديل — تمرير `companyId` وسياسة العزل في حل السعر والإضافة |
| `backend/src/modules/currency/services/fx.service.ts` | تعديل — وسم رأس إعادة التقييم بـ `company_id` |
| `backend/src/modules/sales/services/sales.service.ts` + `sales.repository.ts` | تعديل — حل السعر حسب الشركة + وسم الفاتورة والمرتجع |
| `backend/src/modules/purchasing/services/purchasing.service.ts` + `purchasing.repository.ts` | تعديل — حل السعر حسب الشركة + وسم الفاتورة والمرتجع |
| `backend/src/modules/accounting/services/accounting.service.ts` + `accounting.repository.ts` + `dto/journal-entry.dto.ts` | تعديل — `companyId` للقيد |
| `backend/src/modules/treasury/services/treasury.service.ts` | تعديل — حل السعر حسب الشركة + وسم سندات الخزينة |
| `backend/src/modules/expenses/services/expenses.service.ts` + `expenses.repository.ts` | تعديل — وسم رأس المصروف |
| `backend/src/modules/currency/services/multi-company.test.ts` | جديد — 8 اختبارات (سياق الشركة + سياسة التشارك + حل السعر + الوسم) |
| `docs/plans/2026-12-20_multi-currency-phase10-implementation-report.md` | جديد — هذا التقرير |

---

**انتهت المرحلة 10.** ✅ اكتملت خطة العملات المتعددة (المراحل 1–10). البنود المتبقية أعلاه اختيارية/متابعة صغيرة.
