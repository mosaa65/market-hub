# تقرير تنفيذ المرحلة 8 — العملات المتعددة (Backend: التقارير + فروقات العملة + إعادة التقييم)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 8)
**النطاق المنفَّذ:** تقرير فروقات العملة (Backend + صفحة)، نقطة إعادة التقييم (Backend)، أداة تحويل عرض العملة (Frontend نقية + اختبارات)، وتوسيع عميل API. **مبدّل العرض في صفحات القوائم المالية مؤجّل** (موضّح أدناه).
**الحالة:** ✅ مكتملة (مع بند مؤجّل موثّق) — بانتظار الموافقة للانتقال إلى المرحلة 9.

---

## 1. المنجزات

### 1.1 Backend — تقرير فروقات العملة

- **DTO** (`reports.dto.ts`): `fxGainLossQuerySchema` (`from?`, `to?`).
- **Repository** (`reports.repository.ts`): `getFxGainLoss(from, to)` — يستعلم سطور `journal_lines` على حسابي **4913 (أرباح)** و**5711 (خسائر)** ضمن القيود `POSTED/REVERSED` ومدى تاريخي اختياري، ويعيد السطور + الإجماليات (`totalGain`, `totalLoss`, `net`).
- **Service** (`reports.service.ts`): `getFxGainLoss(session, query)` مع تحقق صلاحية (مالك/مدير/محاسب عبر `canViewFinancialReconciliation`).
- **Controller** (`reports.controller.ts`): `GET /api/reports/fx-gain-loss?from&to`.

### 1.2 Backend — إعادة التقييم (Unrealized FX)

- **DTO** (`currency.dto.ts`): `fxRevaluationItemSchema` + `postRevaluationSchema` (`revaluationDate?`, `notes?`, `items[]`).
- **Controller** (`currency.controller.ts`): `POST /api/currency/revaluation` يستدعي `FxService.postRevaluation` (المبني في المرحلة 3) الذي ينشئ رأس `fx_revaluations` وسطور `fx_revaluation_lines` وقيداً متوازناً (مدين/دائن الحساب الأصلي مقابل `4913`/`5711`).
  - تم حقن `FxService` في `CurrencyController` (وسيط ثانٍ).

### 1.3 Frontend — أداة تحويل عرض العملة (نقية)

**الملف:** `src/lib/currency/display-currency.ts`

- `convertBaseToDisplay(baseAmount, rate, isSameCurrency)` — تحويل مبلغ بالأساسي إلى عملة العرض.
- `convertForeignToBase(foreignAmount, rate)`.
- `formatCurrencyPair(...)` — نص `100 USD ≈ 265,000 YER`.
- `round2`.
- **اختبارات** (`src/lib/currency/__tests__/display-currency.test.ts`): 7 اختبارات ناجحة.

### 1.4 Frontend — صفحة تقرير فروقات العملة

**الملف:** `src/routes/_app.fx-gain-loss.tsx`

- صفحة `/fx-gain-loss` (تحت `advanced_accounting`): فلترة بالتاريخ (من/إلى)، بطاقات إجماليات (أرباح/خسائر/صافي)، جدول السطور (التاريخ، رقم القيد، الحساب، البيان، مدين، دائن).
- **التسجيل:** `route-registry.ts` (مسار `fx-gain-loss` فئة finance) + `route-icons.ts` (`ArrowRightLeft`) + مفاتيح ترجمة `nav.fx_gain_loss` (AR «فروقات العملة» / EN «FX Gain & Loss»).
- **إعادة توليد شجرة المسارات:** `src/routeTree.gen.ts` حُدِّثت عبر مولّد TanStack (`@tanstack/router-generator`) بإضافة المسار الجديد فقط (مع الحفاظ على إضافة تسجيل `@tanstack/react-start` في الآخر).

### 1.5 عميل API (Frontend)

- `nestApi.reports.getFxGainLoss({from, to})`.
- `nestApi.currency.postRevaluation(dto)`.

---

## 2. التحقق (Verification)

- ✅ **بناء الباك إند:** `npm run build` نجح.
- ✅ **اختبارات الباك إند الكاملة:** `npm test` — **103 ناجح، 0 فاشل**.
  - ملاحظة: أُصلحت تعارضات مع **تغييرات متزامنة خارج نطاقي** في `SalesService`/`PurchasingService` (أُضيف حديثاً `accountingService.assertPeriodOpen` و`salesRepo.findZeroCostProducts`) بإضافة هذه الدوال إلى مستودعات الاختبار الوهمية في اختبارات العملة (المرحلة 4) دون تغيير سلوك الإنتاج.
- ✅ **اختبارات الواجهة الجديدة:** `display-currency.test.ts` — 7 ناجحة.
- ✅ **اختبارات التنقّل:** `route-registry.test.ts` — 80 ناجح؛ `sidebar-settings-sections.test.ts` — 9 ناجح.
- ✅ **ESLint** على ملفاتي: نظيف؛ **Prettier** مطبّق.
- ✅ **فحص الأنواع:** لا أخطاء `tsc` في ملفاتي (4 أسطر سابقة خارج نطاقي).

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| مصدر تقرير فروقات العملة | `journal_lines` على 4913/5711 (POSTED/REVERSED) | الفروق المحققة تظهر فعلياً من قيود السداد (المرحلة 5). |
| إعادة التقييم | نقطة `POST /api/currency/revaluation` | تُنشئ قيداً متوازناً عبر `FxService.postRevaluation`. |
| صفحة التقرير | مسار مخصّص `/fx-gain-loss` تحت `advanced_accounting` | بدل تعقيد سجل التقارير العام. |
| معنى التحويل للعرض | `base / rate` للأجنبي، `foreign × rate` للأساسي | مطابق لمعنى rate (USD→YER = 2650). |
| **مبدّل العرض في القوائم المالية** | **مؤجّل** (راجع §4) | الأداة جاهزة ومُختبرة. |

---

## 4. بند مؤجّل موثّق — مبدّل عرض العملة في صفحات التقارير

صفحات **ميزان المراجعة / الميزانية / قائمة الدخل** تقرأ القيم حالياً من العروض (`trial_balance` وغيرها) **بالعملة الأساسية** مباشرة. المرحلة المطلوبة لتوفير «العرض بالعملة الأصلية أو الأساسية» كما في §10 من الخطة تشمل:
1. إضافة مبدّل عملة العرض في هذه الصفحات (اختيار عملة من الكتالوج).
2. جلب السعر الفعّال (`useCurrencies`/`getEffectiveRate`) وتحويل القيم باستخدام `display-currency.ts`.
3. إظهار `أصلي ≈ أساسي` في تقارير المستندات (المبيعات/المشتريات) بعمود الأصل المحفوظ (`original_*`).

**القرار:** أُنجزت النواة (الأداة النقية + الاختبارات + نقطة API للفعّال)، وتأجيل ربط المبدّل داخل صفحات القوائم المالية إلى متابعة مخصّصة/المرحلة 9، لأن هذه الصفحات كبيرة وتحتاج اختبار واجهة متكامل. **السلوك الحالي سليم** (تُعرض بالعملة الأساسية).

---

## 5. ما تبقى (المراحل اللاحقة)

- **المرحلة 9:** الاختبار الشامل المتكامل (سيناريوهات §14) — ويُستحسن ضمّ بند §4 وبند محرّر الفاتورة (§7) إن اعتُمدا.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

---

## 6. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `backend/src/modules/reports/dto/reports.dto.ts` | تعديل — DTO فلترة فروقات العملة |
| `backend/src/modules/reports/infrastructure/reports.repository.ts` | تعديل — `getFxGainLoss` |
| `backend/src/modules/reports/services/reports.service.ts` | تعديل — `getFxGainLoss` + صلاحيات |
| `backend/src/modules/reports/controllers/reports.controller.ts` | تعديل — `GET fx-gain-loss` |
| `backend/src/modules/currency/dto/currency.dto.ts` | تعديل — DTO إعادة التقييم |
| `backend/src/modules/currency/controllers/currency.controller.ts` | تعديل — `POST revaluation` + حقن FxService |
| `src/lib/currency/display-currency.ts` | جديد — أداة تحويل العرض |
| `src/lib/currency/__tests__/display-currency.test.ts` | جديد — اختبارات |
| `src/routes/_app.fx-gain-loss.tsx` | جديد — صفحة تقرير فروقات العملة |
| `src/routeTree.gen.ts` | تعديل (مولّد) — تسجيل المسار |
| `src/lib/navigation/route-registry.ts` | تعديل — مسار `fx-gain-loss` |
| `src/lib/navigation/route-icons.ts` | تعديل — أيقونة |
| `src/lib/i18n.tsx` | تعديل — مفتاح `nav.fx_gain_loss` |
| `src/lib/api/nest-client.ts` | تعديل — `reports.getFxGainLoss` + `currency.postRevaluation` |
| `backend/src/modules/sales/services/sales-currency.test.ts` | تعديل — مواءمة mock مع تغييرات متزامنة |
| `backend/src/modules/purchasing/services/purchasing-currency.test.ts` | تعديل — مواءمة mock |
| `docs/plans/2026-12-20_multi-currency-phase8-implementation-report.md` | جديد — هذا التقرير |

---

## 7. متطلبات قبل التطبيق على بيئة حقيقية

- تطبيق ترحيلات المراحل 1–2 (جداول `fx_revaluations*`، الحساب `4913`).
- **معالجة الترحيل المكرر `20261231000001`** (خارج نطاق عملي) قبل الترحيل.
- تشغيل الباك إند بوحدات currency/reports (المراحل 3 و8).

---

---

## 8. تحديث لاحق (Addendum) — ربط مبدّل العرض في صفحات القوائم المالية

بعد هذا التقرير، أُنجز **ربط مبدّل عرض العملة فعليًا** في صفحات القوائم المالية الثلاث (ميزان المراجعة / الميزانية / قائمة الدخل)، فأُغلقت بذلك التوصية في §4:

| الملف | الدور |
|---|---|
| `src/hooks/use-display-currency.ts` | hook موحّد لعملة العرض: العملة المختارة + السعر الفعّال + الدوال المساعدة. |
| `src/components/currency/display-currency-toggle.tsx` | مبدّل العرض في رأس الصفحة (أساسية / عملة أخرى). |
| `src/routes/_app.trial-balance.tsx`, `_app.balance-sheet.tsx`, `_app.income-statement.tsx` | دمج المبدّل وتحويل قيم الجداول والبطاقات لعرضها بعملة العرض. |

بذلك تُعرض القوائم المالية إمّا **بالعملة الأساسية** (المجمّعة فعلياً) وإمّا **بعملة عرض أخرى** بتحويل عرض فقط دون المساس بالبيانات المخزّنة.

**التحقق بعد الإضافة:** بناء الباك إند نجح، `npm test` = 103/103، اختبارات `display-currency` = 7/7، واختبار أقسام الإعدادات = 9/9.

> لا يزال **عمود الأصل في تقارير المستندات** (`أصلي ≈ أساسي` في تقرير المبيعات/المشتريات) بنداً مفتوحاً من §4-3 يُنصح بإنجازه ضمن المرحلة 9.

---

**انتهت المرحلة 8.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 9 (الاختبار الشامل المتكامل)**.

