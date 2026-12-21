# تقرير تنفيذ المرحلة 3 — العملات المتعددة (Backend: Currency Module + Journal Support + FxService)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 3)
**النطاق المنفَّذ:** المرحلة 3 فقط — وحدة `currency` في الـ Backend + دعم القيود بالعملة + خدمة `FxService`. لم تُلمس وحدات المبيعات/المشتريات/الخزينة ولا الواجهة.
**الحالة:** ✅ مكتملة ومُتحقَّق منها — بانتظار الموافقة للانتقال إلى المرحلة 4.

---

## 1. المنجزات

### 1.1 وحدة `currency` جديدة (NestJS)

**المكان:** `backend/src/modules/currency/`

| الملف | الدور |
|---|---|
| `dto/currency.dto.ts` | مخططات Zod: `updateCurrencySchema`, `createExchangeRateSchema`, `effectiveRateQuerySchema` (تحقق رمز ISO 3 أحرف كبير، سعر > 0، تاريخ YYYY-MM-DD). |
| `infrastructure/currency.repository.ts` | `getBaseCurrency(tx)` (من `company_settings.currency`)، `listCurrencies(tx, base)` (مع آخر سعر لكل عملة عبر LATERAL)، `findCurrency`، `updateCurrency`، `listRates`، `findDirectRate`، `insertRate` (Append-only)، `insertAudit`. |
| `services/fx-calculator.ts` | دوال نقية: `toBase`, `computeRealizedFx`, `computeUnrealizedFx`, `crossRate`, `normalizeRate`, `round2`. |
| `services/currency.service.ts` | إدارة العملات + أسعار الصرف + **`resolveRateInner(tx, from, to, date)`** (مباشر → معكوس → عابر عبر العملة الأساسية) + `getEffectiveRate`. |
| `services/fx.service.ts` | `FxService`: `computeRealized`، `buildRealizedFxLine` (سطر قيد فرق العملة: ربح دائن `4913` / خسارة مدين `5711`)، `resolveRateInner`، و**`postRevaluation`** (إعادة تقييم: رأس + سطور + قيد متوازن). |
| `controllers/currency.controller.ts` | Endpoints تحت `/api/currency`: |
| `currency.module.ts` | تسجيل الوحدة (يستورد `IdentityModule` و`AccountingModule`). |

**الـ Endpoints الجديدة (كلها محمية بـ `SupabaseAuthGuard`):**

| الطريقة | المسار | الوصف |
|---|---|---|
| GET | `/api/currency/currencies` | قائمة العملات + العملة الأساسية + آخر سعر صرف لكل عملة. |
| PATCH | `/api/currency/currencies` | تعديل بيانات عملة (المالك/المدير). |
| GET | `/api/currency/rates` | سجل أسعار الصرف التاريخي (فلترة `from`, `to`, `limit`). |
| POST | `/api/currency/rates` | إضافة سعر جديد — **Append-only**؛ تكرار (الزوج+التاريخ) يُرفض بـ `ConflictError`. |
| GET | `/api/currency/rates/effective` | السعر الفعّال لزوج بتاريخ (مباشر/معكوس/عابر). |

**الصلاحيات:** إدارة العملات (المالك/المدير)، إضافة أسعار الصرف (المالك/المدير/المحاسب).

### 1.2 دعم القيود بالعملة (Accounting)

**المكان:** `backend/src/modules/accounting/`

- **`journal-entry.dto.ts`**: أُضيفت حقول اختيارية متوافقة للخلف:
  - على السطر: `currency_code`, `exchange_rate`, `original_debit`, `original_credit`.
  - على القيد: `currencyCode`, `exchangeRate`.
  - `CreateJournalEntryInnerInput`: `currencyCode?`, `exchangeRate?`.
- **`accounting.repository.ts`**:
  - `JournalLineInput`: أُضيفت `currency_code`, `exchange_rate`, `original_debit`, `original_credit` (اختيارية).
  - `insertJournalEntry`: يكتب الآن `currency_code`, `exchange_rate`, `base_currency_code` للرأس.
  - `insertJournalLines`: يكتب أعمدة العملة/السعر/الأصل للسطر (مع `coalesce` آمن للتوافق).
  - `entryLines` (للعكس): يعيد الحقول الجديدة.
  - دالة جديدة `getBaseCurrency(tx)`.
- **`accounting.service.ts`**:
  - `createJournalEntryInner` يحل العملة الأساسية، يطبّق عملة القيد وسعره، يشتق `original_*` من `debit/credit ÷ rate` إن لم تُرسل (أو يحفظها كما أُرسلت)، ويتحقق من صلاحية العملة والسعر.
  - `createJournalEntry` (المسار اليدوي) يمرّر `currencyCode`/`exchangeRate`.
  - **العكس (Reversal)**: ينقل عملة وسعر وأصل كل سطر (مع قلب مدين/دائن) — لا يفقد الأصل.
  - حماية توافق: إن كان مستودع الاختبار جزئياً بلا `getBaseCurrency` يستخدم `YER` (لم يتغيّر سلوك الإنتاج).

### 1.3 التسجيل في التطبيق

- `app.module.ts`: استيراد وتسجيل `CurrencyModule`.
- `main.ts`: إضافة وسم Swagger `Currency`.

---

## 2. التحقق (Verification)

- ✅ **بناء الباك إند:** `npm run build` (nest build) — نجح.
- ✅ **اختبارات الوحدة الجديدة (15 اختباراً):**
  - `fx-calculator.test.ts` (8): `toBase`, `computeRealizedFx` (ربح/خسارة/صفر), `computeUnrealizedFx`, `crossRate`, `normalizeRate`, `round2`.
  - `fx.service.test.ts` (7): `buildRealizedFxLine` (دائن 4913 للربح / مدين 5711 للخسارة / null عند الصفر), `resolveRateInner` (نفس العملة = 1، مباشر، معكوس، عابر عبر الأساسية).
- ✅ **مجموعة اختبارات الباك إند الكاملة:** `npm test` — **66 اختباراً ناجحاً، 0 فاشل** (بعد إصلاح توافق mock قديم في اختبارات الحماية المحاسبية).
- ✅ **ESLint** على الملفات المعدّلة/الجديدة: نظيف (بعد `prettier --write`).
- ✅ **فحص ترتيب الترحيلات:** سليم (لا ترحيلات جديدة في هذه المرحلة).
- ملاحظة: `npm run lint` على مستوى المستودع يحتوي أخطاء سابقة في ملفات `src/` (الواجهة) لم ألمسها في هذه المرحلة.

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| معنى `rate` | 1 وحدة من العملة الأجنبية = `rate` من العملة الأساسية | يطابق `exchange_rates (from=الأجنبية, to=الأساسية)`. |
| حل السعر الفعّال | مباشر → معكوس (1/rate) → عابر عبر العملة الأساسية | `resolveRateInner` يرمي `BusinessRuleError` إن لا مسار. |
| تكرار سعر الصرف | يُرفض (UNIQUE على الزوج+التاريخ) | يُعاد `ConflictError` برسالة واضحة. |
| الأرقام الأساسية | `debit/credit` تبقى بالأساسي | `original_*` موازية للعملة الأصلية. |
| اشتقاق الأصل | إن لم يُرسل: `round2(debit / rate)` | عند rate=1 → الأصل = الأساسي. |
| حسابا الفروقات | ربح `4913` (دائن)، خسارة `5711` (مدين) | مطابق لبذرة المرحلة 1. |
| الاعتماد بين الوحدات | `CurrencyModule` يستورد `AccountingModule` | لا دورة (Accounting لا يستورد Currency). |
| `FxService.postRevaluation` | يُنشئ رأساً + سطوراً + قيداً متوازناً | جاهزة للاستخدام في المرحلة 8 (نهاية الفترة). |

---

## 4. ما تبقى (المراحل اللاحقة — لم تُنفَّذ عمداً)

- **المرحلة 4:** Backend — المبيعات والمشتريات (استقبال العملة والسعر، حفظ الأصل، تغذية المخزون بالأساسي، ربط `FxService` عند السداد).
- **المرحلة 5:** Backend — الخزينة والتحويل (سند تحويل صرافة `EXCHANGE` + فرق العملة).
- **المرحلة 6–7:** Frontend — شاشات العملات/أسعار الصرف/تحويل الصرافة + تعديل النماذج.
- **المرحلة 8:** التقارير متعددة العملات + تفعيل إعادة التقييم فعلياً.
- **المرحلة 9:** الاختبار الشامل.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `backend/src/modules/currency/dto/currency.dto.ts` | جديد |
| `backend/src/modules/currency/infrastructure/currency.repository.ts` | جديد |
| `backend/src/modules/currency/services/fx-calculator.ts` | جديد |
| `backend/src/modules/currency/services/currency.service.ts` | جديد |
| `backend/src/modules/currency/services/fx.service.ts` | جديد |
| `backend/src/modules/currency/controllers/currency.controller.ts` | جديد |
| `backend/src/modules/currency/currency.module.ts` | جديد |
| `backend/src/modules/currency/services/fx-calculator.test.ts` | جديد — اختبارات |
| `backend/src/modules/currency/services/fx.service.test.ts` | جديد — اختبارات |
| `backend/src/modules/accounting/dto/journal-entry.dto.ts` | تعديل — حقول العملة |
| `backend/src/modules/accounting/infrastructure/accounting.repository.ts` | تعديل — إدراج/قراءة العملة |
| `backend/src/modules/accounting/services/accounting.service.ts` | تعديل — حل العملة/السعر + العكس |
| `backend/src/app.module.ts` | تعديل — تسجيل `CurrencyModule` |
| `backend/src/main.ts` | تعديل — وسم Swagger |
| `docs/plans/2026-12-20_multi-currency-phase3-implementation-report.md` | جديد — هذا التقرير |

---

## 6. متطلبات قبل التطبيق على بيئة حقيقية

- تطبيق ترحيلات المرحلتين 1 و2 (`...0002`, `...0003`) على القاعدة المستهدفة أولاً (الأعمدة الجديدة تعتمد عليها).
- تحديث `npm run db:types` بعد الترحيلات إن استُخدمت الأنواع المولّدة في الواجهة.
- Endpoints `/api/currency/*` جاهزة للاختبار التكاملي؛ لا تحتاج جدولاً إضافياً فوق ما أُنشئ في المرحلتين 1 و2.

---

**انتهت المرحلة 3.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 4 (Backend: المبيعات والمشتريات)**.
