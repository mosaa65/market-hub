# تقرير تنفيذ المرحلة 4 — العملات المتعددة (Backend: المبيعات والمشتريات)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 4)
**النطاق المنفَّذ:** المرحلة 4 — استقبال العملة والسعر في المبيعات والمشتريات، تحويل القيم للأساسي وحفظ الأصل، تمرير العملة للقيود. لم تُلمس الواجهة ولا الخزينة/التحويل.
**الحالة:** ✅ مكتملة ومُتحقَّق منها — بانتظار الموافقة للانتقال إلى المرحلة 5.

---

## 1. المنجزات

### 1.1 مساعد ربط العملة بالمستندات (جديد)

**الملف:** `backend/src/modules/currency/services/currency-wiring.ts`

| الدالة | الدور |
|---|---|
| `resolveDocumentCurrency` | يحل عملة المستند وسعر الصرف: طلب صريح → عملة الطرف الافتراضية → العملة الأساسية؛ إن كانت = الأساسية فالسعر 1؛ وإلا يستخدم السعر المُرسل أو يحلّه من `exchange_rates`. |
| `convertLineAmounts` | تحويل قائمة مبالغ أصلية إلى الأساسي بسعر مجمّد. |
| `findPartyDefaultCurrency` | قراءة `default_currency_code` للعميل/المورد (باحتياط إذا كان `tx` بلا `query` في اختبارات). |

### 1.2 المبيعات (Sales)

- **DTO (`sales.dto.ts`)**: إضافة `currencyCode?` و`exchangeRate?` (اختياريتان، متوافقتان للخلف).
- **Repository (`sales.repository.ts`)**:
  - `getBaseCurrency(tx)` جديد.
  - `insertSalesInvoice`: يكتب `currency_code`, `exchange_rate`, `base_currency_code`.
  - `insertSalesInvoiceItem`: يكتب `currency_code`, `exchange_rate`, `original_unit_price`, `original_total`.
- **Service (`sales.service.ts`)** — حقن `CurrencyService` (وسيط اختياري):
  - حل العملة/السعر (افتراضي: عملة العميل ثم الأساسية).
  - **`unitPrice` المُدخل بعملة الفاتورة** → يُحوَّل للأساسي (`original × rate`) لجميع الحسابات (الإجماليات، الذمم، الإيراد)، ويُحفظ الأصل في `originalUnitPrice`/`originalLineSubtotal`.
  - تمرير العملة والسعر للرأس والسطور.
  - **القيد**: عملة القيد = عملة الفاتورة وسعرها؛ سطور المنشأ (نقد/ذمم/إيراد/ضريبة) موسومة بعملة الفاتورة وسعرها، وسطور **COGS** تبقى بالأساسي (عملة الأساس، سعر 1) صراحةً.
  - احتياط توافق: إن غاب `getBaseCurrency` (mock اختبار جزئي) → عملة الأساس `YER` وسعر 1.
- **الموديول (`sales.module.ts`)**: استيراد `CurrencyModule`.

### 1.3 المشتريات (Purchasing)

- **DTO (`purchasing.dto.ts`)**: إضافة `currencyCode?` و`exchangeRate?`.
- **Repository (`purchasing.repository.ts`)**:
  - `getBaseCurrency(tx)` جديد.
  - `insertPurchaseInvoice`: يكتب `currency_code`, `exchange_rate`, `base_currency_code` (بجانب `tax_recoverable`).
  - `insertPurchaseInvoiceItem`: يكتب `currency_code`, `exchange_rate`, `original_unit_cost`, `original_total`.
- **Service (`purchasing.service.ts`)** — حقن `CurrencyService`:
  - حل العملة/السعر (افتراضي: عملة المورد ثم الأساسية).
  - **`unitCost` المُدخل بعملة الفاتورة** → يُحوَّل للأساسي (`original × rate`)؛ وبذلك يبقى **تقييم المخزون (المتوسط المرجح) والعملية كلها بالأساسي** دون تغيير محرك التكلفة، مع حفظ الأصل على السطر.
  - تمرير العملة والسعر للرأس والسطور والقيد.
  - نفس احتياط التوافق مع اختبارات المستودع الجزئي.
- **الموديول (`purchasing.module.ts`)**: استيراد `CurrencyModule`.

### 1.4 اختبارات جديدة

| الملف | المحتوى |
|---|---|
| `currency-wiring.test.ts` (8) | حل العملة الافتراضية/عملة الطرف/السعر الصريح/خطأ رمز/فشل الحل، التحويل، قراءة عملة الطرف. |
| `sales-currency.test.ts` (2) | فاتورة USD: تحويل الإجماليات للأساسي، حفظ الأصل، وسوم القيد؛ وفاتورة عملة الأساس تبقى كما هي. |
| `purchasing-currency.test.ts` (1) | فاتورة شراء USD: تحويل تكلفة الوحدة للأساسي، حفظ الأصل، عملة القيد. |

---

## 2. التحقق (Verification)

- ✅ **بناء الباك إند:** `npm run build` نجح.
- ✅ **اختبارات جديدة:** 11 اختباراً ناجحاً.
- ✅ **المجموعة الكاملة للباك إند:** `npm test` — **77 اختباراً ناجحاً، 0 فاشل** (كان 66 قبل هذه المرحلة).
- ✅ **ESLint** على ملفات currency/sales/purchasing: نظيف (بعد `prettier --write`).
- ✅ **فحص ترتيب الترحيلات:** سليم (116 ملفاً؛ لا ترحيلات جديدة في هذه المرحلة).

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| العملة الافتراضية للفاتورة | طلب صريح → عملة الطرف (`default_currency_code`) → العملة الأساسية | عند عدم التحديد يبقى السلوك القديم (الأساسية). |
| معنى `unitPrice`/`unitCost` المُدخل | بعملة الفاتورة | يُحوَّل للأساسي للقياس/المخزون، ويُحفظ الأصل. |
| اتساق المخزون | التقييم والـ COGS بالأساسي دائماً | لا تغيير في محرك التكلفة `StockEngine`. |
| وسوم القيد (مبيعات) | سطور المنشأ بعملة الفاتورة؛ سطور COGS بعملة الأساس | لتفادي نسبة تكلفة بأساسي إلى عملة أجنبية. |
| وسوم القيد (مشتريات) | كل السطور بعملة الفاتورة وسعرها | لأن كل السطور محوّلة للأساسي، والأصل يُشتق تلقائياً. |
| توافق الاختبارات | احتياط `hasCurrencySupport` | المستودع الجزئي في الاختبارات لا يفشل. |
| فواتير التعديل (update) | لم تُضف عملة جديدة | `UpdatePurchaseDto`/`UpdateSaleDto` يرثان الحقول لكن مسار التعديل الحالي يبقى على عملة الفاتورة القائمة (تحديث كامل للعملة مؤجل). |

> **ملاحظة على تحديث الفواتير:** مسار `updateSale`/`updatePurchase` لم يُعدَّل لتحويل عملة جديدة؛ الفواتير المُنشأة حديثاً تحمل عملتها وعملية التعديل تعيد حساب القيم بالأساسي. دعم تغيير العملة عند التعديل يمكن إضافته لاحقاً إن لزم.

---

## 4. ما تبقى (المراحل اللاحقة — لم تُنفَّذ عمداً)

- **المرحلة 5:** Backend — الخزينة والتحويل: سندات قبض/صرف بعملة أجنبية + **سند تحويل صرافة `EXCHANGE`** + احتساب/ترحيل فرق العملة المحقق عند السداد (`FxService.buildRealizedFxLine`).
- **المرحلة 6–7:** Frontend — شاشات العملات/أسعار الصرف/تحويل الصرافة + تعديل نماذج الفواتير/العملاء/الموردين.
- **المرحلة 8:** التقارير متعددة العملات + تفعيل إعادة التقييم.
- **المرحلة 9:** الاختبار الشامل.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

> **ملاحظة توافق:** حتى إنجاز المرحلة 5، السداد لا يزال يُقيّد بالأساسي فقط (لا فرق عملة محقق بعد)؛ الفواتير الأجنبية تُرحَّل عملتها وسعرها وأصلها بشكل صحيح، وتظهر بالعملة الأساسية في التقارير القائمة.

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `backend/src/modules/currency/services/currency-wiring.ts` | جديد |
| `backend/src/modules/currency/services/currency-wiring.test.ts` | جديد — اختبارات |
| `backend/src/modules/sales/dto/sales.dto.ts` | تعديل — حقول العملة |
| `backend/src/modules/sales/infrastructure/sales.repository.ts` | تعديل — عملة الرأس/السطر + getBaseCurrency |
| `backend/src/modules/sales/services/sales.service.ts` | تعديل — حل العملة + التحويل + وسوم القيد |
| `backend/src/modules/sales/sales.module.ts` | تعديل — استيراد CurrencyModule |
| `backend/src/modules/sales/services/sales-currency.test.ts` | جديد — اختبارات |
| `backend/src/modules/purchasing/dto/purchasing.dto.ts` | تعديل — حقول العملة |
| `backend/src/modules/purchasing/infrastructure/purchasing.repository.ts` | تعديل — عملة الرأس/السطر + getBaseCurrency |
| `backend/src/modules/purchasing/services/purchasing.service.ts` | تعديل — حل العملة + التحويل + القيد |
| `backend/src/modules/purchasing/purchasing.module.ts` | تعديل — استيراد CurrencyModule |
| `backend/src/modules/purchasing/services/purchasing-currency.test.ts` | جديد — اختبارات |
| `docs/plans/2026-12-20_multi-currency-phase4-implementation-report.md` | جديد — هذا التقرير |

---

## 6. متطلبات قبل التطبيق على بيئة حقيقية

- تطبيق ترحيلات المراحل 1–2 على القاعدة المستهدفة أولاً (الأعمدة الجديدة تعتمد عليها).
- تحديث الواجهة لاحقاً (المرحلة 6–7) لإرسال `currencyCode`/`exchangeRate`؛ الواجهة الحالية التي لا ترسلها تعمل كالسابق (عملة الأساس).
- تحديث `npm run db:types` بعد الترحيلات إن استُخدمت الأنواع المولّدة.

---

**انتهت المرحلة 4.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 5 (Backend: الخزينة والتحويل — سندات بعملة أجنبية + تحويل صرافة + فرق العملة المحقق)**.
