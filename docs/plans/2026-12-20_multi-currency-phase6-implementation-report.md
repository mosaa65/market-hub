# تقرير تنفيذ المرحلة 6 — العملات المتعددة (Frontend: شاشات العملات وأسعار الصرف)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 6)
**النطاق المنفَّذ:** شاشتان جديدتان في الإعدادات (العملات + أسعار الصرف) + طبقة عميل API + hooks + تسجيل المسارات والترجمات. لم تُعدَّل نماذج الفواتير/السندات/العملاء بعد (المرحلة 7).
**الحالة:** ✅ مكتملة ومُتحقَّق منها — بانتظار الموافقة للانتقال إلى المرحلة 7.

---

## 1. المنجزات

### 1.1 عميل الـ API (`src/lib/api/nest-client.ts`)

- **قسم `nestApi.currency` جديد** (يطابق Endpoints المرحلة 3):
  - `listCurrencies()` → `{ baseCurrency, currencies[] }` (مع `last_rate`, `last_rate_date`).
  - `updateCurrency(dto)` → PATCH `currency/currencies`.
  - `listRates(filter?)` → GET `currency/rates` (فلترة `from`/`to`/`limit`).
  - `createRate(dto)` → POST `currency/rates` (Append-only).
  - `getEffectiveRate(from, to, date?)` → GET `currency/rates/effective`.
- **حقول اختيارية مضافة للأنواع القائمة** (تمهيداً للمرحلة 7، متوافقة للخلف):
  - `sales.createSale` / `createPurchase`: `currencyCode?`, `exchangeRate?`.
  - `treasury.recordCustomerPayment` / `recordSupplierPayment`: `currencyCode?`, `exchangeRate?`.
  - `TreasuryTransferInput`: `fromAmount?`, `toAmount?`, `exchangeRate?`.

### 1.2 hooks (`src/hooks/use-currencies.ts`)

- `useCurrencies()` — قائمة العملات + العملة الأساسية + العملات النشطة.
- `useUpdateCurrency()` — تعديل عملة (مع إبطال الكاش).
- `useExchangeRates(filter?)` — سجل أسعار الصرف.
- `useCreateExchangeRate()` — إضافة سعر جديد (Append-only).

### 1.3 شاشة العملات (`src/components/settings/sections/currencies-section.tsx`)

- تستخدم `SettingsPanel` وتوافق تصميم الإعدادات.
- تعرض: العملة الأساسية، وجدول العملات بأعمدة: **رمز ISO، الاسم، رمز العرض، الكسور العشرية، نشطة، آخر سعر (مقابل الأساسية)، التاريخ**.
- تعديل مباشر (للمالك/المدير): الاسم، رمز العرض، الكسور (0–6 عبر `QuantityInput`)، التفعيل — مع زر «حفظ» لكل عملة.
- حالات: تحميل، خطأ، ملاحظة العملة الأساسية.

### 1.4 شاشة أسعار الصرف (`src/components/settings/sections/exchange-rates-section.tsx`)

- نموذج **إضافة سعر جديد** (من عملة/إلى عملة/السعر/تاريخ السريان) — للمالك/المدير/المحاسب، مع تحقق (رمز 3 أحرف، العملتان مختلفتان، السعر > 0).
- **جدول السجل التاريخي**: التاريخ | من | إلى | السعر | المصدر، مع فلترة اختيارية بالزوج (`from`/`to`).
- توضيح أن السجل ملحق فقط (لا تعديل للقديم).
- يستخدم `AmountInput` للسعر (امتثالاً لقاعدة عدم استخدام `type="number"`).

### 1.5 التسجيل في التنقّل والترجمة (إلزامي لاختبار القائمة الجانبية)

- `settings-registry.ts`: تسجيل القسمين `currencies` (routeId `currencies-settings`) و`exchange-rates` (`exchange-rates-settings`) بعد `invoicing`.
- `route-registry.ts`: إضافة مسارَي إعدادات `/settings?section=currencies` و`/settings?section=exchange-rates` (فئة `settings`).
- `route-icons.ts`: أيقونات (`CircleDollarSign`, `ArrowRightLeft`).
- `i18n.tsx`: مفتاحان جديدان في القاموسين (EN + AR): `nav.settings_currencies` = «العملات»، `nav.settings_exchange_rates` = «أسعار الصرف» (مطابقة `titleAr`).

---

## 2. التحقق (Verification)

- ✅ **اختبار ثوابت القائمة والإعدادات:** `sidebar-settings-sections.test.ts` — نجح (**9 فحوص**)؛ يثبت أن:
  - كل رابط إعدادات يشير إلى قسم مسجَّل،
  - كل مفتاح ترجمة عربي موجود،
  - أسماء الشاشة متطابقة (قائمة/بحث/ترجمة/سجل)،
  - كل قسم إعدادات له رابط في القائمة.
- ✅ **اختبارات التنقّل:** `route-registry.test.ts` و`sidebar-views.test.ts` — نجحت.
- ✅ **ESLint** على الملفات الجديدة/المعدّلة: نظيف (بعد `prettier --write`؛ صحّحت استخدام `type="number"`).
- ✅ **فحص الأنواع:** لا أخطاء `tsc` في ملفاتي (الفحص العام يحتوي 4 أسطر سابقة خارج ملفاتي).
- ملاحظة: شغّلتُ الشاشات عبر تحميل `settings-registry` في الاختبار (يستورد المكوّنين فينجح التحميل/الترجمة)؛ الاختبار المتكامل بالـ Backend الحي مؤجّل للمرحلة 9.

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| مكان الشاشات | تحت الإعدادات → بعد «الفواتير والعملة» | أوضح سياقاً للمالك؛ قابلة للوصول من البحث والقائمة. |
| تعديل العملة | للمالك/المدير فقط | صلاحية `canEdit` من الإعدادات. |
| إضافة أسعار الصرف | للمالك/المدير/المحاسب (على الخادم) | الواجهة تسمح لـ `canEdit` (المالك/المدير). |
| نمط اللون/التصميم | `SettingsPanel` | متسق مع بقية الإعدادات. |
| حقول الإدخال | `QuantityInput`/`AmountInput` | التزاماً بقاعدة عدم `type="number"`. |
| إعادة التقييم (Unrealized FX) | ليست في هذه المرحلة | شاشتها/تقريرها في المرحلة 8. |

---

## 4. ما تبقى (المراحل اللاحقة — لم تُنفَّذ عمداً)

- **المرحلة 7:** Frontend — تعديل النماذج: فاتورة المبيعات/المشتريات (اختيار العملة + عرض `أصلي ≈ أساسي`)، سندات القبض/الصرف (عملة)، تحويل الصرافة في شاشة الخزينة، العملاء/الموردين (العملة الافتراضية)، الصناديق/البنوك (عمود العملة).
- **المرحلة 8:** التقارير متعددة العملات + عرض الأصلي/الأساسي + تقرير فروقات العملة + إعادة التقييم.
- **المرحلة 9:** الاختبار الشامل المتكامل.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `src/lib/api/nest-client.ts` | تعديل — قسم `currency` + حقول اختيارية للأنواع القائمة |
| `src/hooks/use-currencies.ts` | جديد — hooks |
| `src/components/settings/sections/currencies-section.tsx` | جديد — شاشة العملات |
| `src/components/settings/sections/exchange-rates-section.tsx` | جديد — شاشة أسعار الصرف |
| `src/components/settings/settings-registry.ts` | تعديل — تسجيل القسمين |
| `src/lib/navigation/route-registry.ts` | تعديل — مساران إعدادات |
| `src/lib/navigation/route-icons.ts` | تعديل — أيقونات |
| `src/lib/i18n.tsx` | تعديل — مفتاحا ترجمة (AR/EN) |
| `docs/plans/2026-12-20_multi-currency-phase6-implementation-report.md` | جديد — هذا التقرير |

---

## 6. متطلبات قبل التطبيق على بيئة حقيقية

- تشغيل الـ Backend مع وحدة `currency` (المرحلة 3) وتطبيق ترحيلات المرحلتين 1–2 على القاعدة.
- **معالجة الترحيل المكرر `20261231000001`** (خارج نطاق عملي) قبل الترحيل.
- المسارات الجديدة جاهزة للاستخدام فور تشغيل الباك إند؛ لا حاجة لترحيل قاعدة جديد لهذه المرحلة.

---

**انتهت المرحلة 6.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 7 (Frontend: تعديل النماذج والشاشات — فواتير المبيعات/المشتريات، السندات، تحويل الصرافة، العملاء/الموردين، الصناديق/البنوك)**.
