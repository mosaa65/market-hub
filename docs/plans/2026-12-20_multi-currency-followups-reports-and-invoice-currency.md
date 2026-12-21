# تقرير إتمام بنود المتابعة — العملات المتعددة (14.6 + اختيار عملة الفاتورة)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §14.6 + §12.2)
**النطاق المنفَّذ:** سدّ البندين المتبقّيين من خطة العملات المتعددة:
1. بند المتابعة الصغير **14.6** — عمود «العملة الأصلية» (`أصلي ≈ أساسي`) في تقارير المستندات وكشوف الحساب.
2. البند المؤجّل من المرحلة 7 — **اختيار العملة داخل محرّر الفاتورة** (مبيعات/مشتريات) مع سعر الصرف والتحويل للأساسي.
**الحالة:** ✅ مكتملة — أصبحت خطة العملات المتعددة مغلقة بالكامل (المراحل 1–10 + بندَا المتابعة).

---

## 1. بند 14.6 — «العملة الأصلية» في تقارير المستندات وكشوف الحساب

### 1.1 ترحيل جديد — `supabase/migrations/20261231000010_report_views_original_currency.sql`

أُضيفت أعمدة العملة الأصلية في عرضي التسجيل `sales_register` و `purchase_register` (في نهاية قائمة الأعمدة حتى يبقى `CREATE OR REPLACE VIEW` صالحاً):

| العرض | الأعمدة المضافة |
|---|---|
| `sales_register` | `currency_code`, `exchange_rate`, `original_unit_price`, `original_total` |
| `purchase_register` | `currency_code`, `exchange_rate`, `original_unit_cost`, `original_total` |

- المبالغ الأساسية (`unit_price`, `unit_cost`, `total`) **لا تتغير** — تبقى بالأساسي.
- `security_invoker = true` مُحافظ عليه، وقيم افتراضية آمنة للصفوف القديمة (العملة الأساسية، سعر 1، الأصل = الأساسي).
- لا تعديل على البيانات؛ العروض فقط، وقابل للتكرار.

### 1.2 تقارير المستندات — عرض «أصلي ≈ أساسي»

- **نوع عمود جديد `money_pair`** في `src/lib/reports/types.ts` مع حقول `originalKey` / `currencyKey` / `rateKey`.
- **`report-data-table.tsx`** يعرض القيمة الأصلية بعملة المستند، وإذا كانت العملة أجنبية (تختلف عن العملة الأساسية) يعرض بجانبها `≈` والمبلغ الأساسي المشتق (`أصلي × سعر الصرف`) — مثال: `100 USD ≈ 265,000 ر.ي`.
- **أعمدة `original_total`** أُضيفت إلى:
  - `rep-purchases-register` (سجل المشتريات) — بندياً.
  - `rep-suppliers-payables` (مستحقات الموردين).
  - `rep-sales-daily-summary` (الملخص اليومي للمبيعات).
  - `rep-operations-daily-audit` (التدقيق اليومي للعمليات).
- **أنواع صفوف المزوّدات** (`SalesRegisterRow`, `PurchaseRegisterRow`) أُضيفت لها حقول العملة الأصلية.

### 1.3 كشوف الحساب (العميل/المورد) — الأصلية بجانب الأساسي

- `LedgerEntry` (في `src/lib/statements/types.ts`) صار يحمل `currencyCode` و`exchangeRate` و`originalAmount`.
- **محوِّلا القراءة** (`adapters/customer.ts` و`adapters/supplier.ts`) يقرآن `currency_code`, `exchange_rate`, `original_amount` من دفتر العميل/المورد ويمرّرانهما للحركة.
- **شاشة الكشف** (`_app.statements.$entityType.tsx`) تعرض تحت خلية المدين/الدائن سطراً صغيراً `أصلي ≈` بعملة المستند والأصل المحفوظ عندما تختلف العملة عن العملة الأساسية فقط (العملة الأساسية لا تتغير).

---

## 2. اختيار العملة داخل محرّر الفاتورة (مبيعات/مشتريات)

### 2.1 خطّاف سعر الصرف `src/hooks/use-effective-rate.ts` (جديد)

- `useEffectiveRate(from, to, date, enabled)` يجلب السعر الفعّال من الخادم (`GET /currency/rates/effective`)، ويعيد `1` بلا طلب إذا تساوت العملتان، مع `rateReady` / `isLoading` / `error`.

### 2.2 لوحتا الملخص (المبيعات/المشتريات)

- `InvoiceSummaryPanel` و`PurchaseSummaryPanel` صار لديهما فتحة اختيار العملة `currencySlot` في الترويسة، وتلميح `baseEquivalentHint` تحت الإجمالي.

### 2.3 محرّر فاتورة المبيعات (`sales-invoice-composer.tsx`)

- حالة عملة الفاتورة (`currencyCode`) + `CurrencySelect` في لوحة الملخص مع عرض السعر الفعّال `1 USD = 2,650 YER`.
- تلميح الإجمالي بالأساسي `≈ بالأساسي: 265,000 YER` عند اختيار عملة أجنبية.
- عند الإرسال:
  - الأسعار (`lines.unit_price`) تبقى **بعملة الفاتورة** والخادم يحوّلها للأساسي بسعر الصرف.
  - المبالغ النقدية (المدفوع/الخصم/التوزيع المجزأ) تُحوَّل إلى الأساسي قبل الإرسال (السيرفر يعاملها بالأساسي).
  - تُرسل `currencyCode` الفعلية (ولو كانت الأساسية) و`exchangeRate` حتى لا يستبدلها الخادم بعملة العميل الافتراضية.
- **وضع التعديل**: تُعبّأ عملة الفاتورة الأصلية وسعرها، وتُحوَّل المبالغ المخزنة بالأساسي (الخصم/المدفوع/أسعار البنود) إلى عملة الفاتورة عند التحميل.
- توافق خلفي: العملة الافتراضية = العملة الأساسية للفاتورة القديمة (لا تغيير على السلوك القديم).

### 2.4 محرّر فاتورة المشتريات (`purchase-invoice-composer.tsx`)

- نفس الآلية: اختيار العملة + السعر الفعّال + التلميح بالأساسي + تحويل المبالغ النقدية للأساسي عند الإرسال + تعبئة العملة في وضع التعديل.

### 2.5 الخادم — سياق التعديل

- أُضيف `currency_code` و`exchange_rate` إلى رأس لقطة التعديل في:
  - `sales.repository.ts` (`lockSalesInvoiceForEdit`)
  - `purchasing.repository.ts` (`lockPurchaseInvoiceForEdit`)
- وحُدِّثت أنواع العميل (`nest-client.ts`) بحقلَي العملة الاختياريين.

---

## 3. التحقق (Verification)

- ✅ **بناء الباك إند:** `npm run build` نجح.
- ✅ **اختبارات الباك إند الكاملة:** `npm test` — **117 ناجح، 0 فاشل**.
- ✅ **اختبار اختبارات التقارير:** `tsx src/lib/reports/__tests__/data-providers-registry.test.ts` — نجح، شاملاً فحص أعمدة 14.6 الجديدة (نوع `money_pair` + `currency_key` + `rate_key`).
- ✅ **اختبارات كشوف الحساب:** `engine.test.ts` (81/81)، `format.test.ts` (3/3)، واختبارات محوّل المورد (4/4) شاملاً اختبارَي العملة الأصلية الجديدين.
- ✅ **ESLint + Prettier** على كل الملفات المعدّلة: نظيف (ملاحظة قديمة عن exhaustive-deps في `nest-client.ts` غير متعلقة).
- ✅ **فحص ترتيب الترحيلات:** سليم، والترحيل `20261231000010` مُدرج في `supabase/migrations/README.md`.
- ⚠️ **`tsc --noEmit`:** لا أخطاء جديدة؛ تبقى أخطاء قديمة مستقلة (وحدة `modern-screenshot` غير مثبّتة).

---

## 4. الملفات المتأثرة

| الملف | النوع |
|---|---|
| `supabase/migrations/20261231000010_report_views_original_currency.sql` | جديد — أعمدة العملة الأصلية في عرضي التسجيل |
| `supabase/migrations/README.md` | تعديل — إدراج الترحيل |
| `src/lib/reports/types.ts` | تعديل — نوع العمود `money_pair` |
| `src/components/reports/shared/report-data-table.tsx` | تعديل — عرض «أصلي ≈ أساسي» |
| `src/lib/reports/registry/index.ts` | تعديل — أعمدة `original_total` في 4 تقارير |
| `src/lib/reports/data-providers/sales-register.ts` | تعديل — نوع الصف بحقول العملة |
| `src/lib/reports/data-providers/purchase-register.ts` | تعديل — نوع الصف بحقول العملة |
| `src/lib/reports/__tests__/data-providers-registry.test.ts` | تعديل — اختبار أعمدة 14.6 |
| `src/lib/statements/types.ts` | تعديل — `currencyCode`/`exchangeRate`/`originalAmount` في `LedgerEntry` |
| `src/lib/statements/adapters/customer.ts` | تعديل — قراءة حقول العملة من الدفتر |
| `src/lib/statements/adapters/supplier.ts` | تعديل — قراءة حقول العملة من الدفتر |
| `src/lib/statements/adapters/supplier.test.ts` | تعديل — اختبارا العملة الأصلية |
| `src/routes/_app.statements.$entityType.tsx` | تعديل — عرض «أصلي ≈» تحت المدين/الدائن |
| `src/hooks/use-effective-rate.ts` | جديد — جلب سعر الصرف الفعّال |
| `src/components/sales/invoice-summary-panel.tsx` | تعديل — `currencySlot` + `baseEquivalentHint` |
| `src/components/sales/sales-invoice-composer.tsx` | تعديل — اختيار العملة + التحويل + وضع التعديل |
| `src/components/purchases/purchase-summary-panel.tsx` | تعديل — نفس الحقول |
| `src/components/purchases/purchase-invoice-composer.tsx` | تعديل — اختيار العملة + التحويل + وضع التعديل |
| `src/lib/api/nest-client.ts` | تعديل — حقول العملة في نوعي سياق التعديل |
| `backend/src/modules/sales/infrastructure/sales.repository.ts` | تعديل — `currency_code`/`exchange_rate` في لقطة التعديل |
| `backend/src/modules/purchasing/infrastructure/purchasing.repository.ts` | تعديل — نفسه |
| `docs/plans/2026-12-20_multi-currency-followups-reports-and-invoice-currency.md` | جديد — هذا التقرير |

---

**انتهت البنود المتبقية.** ✅ خطة العملات المتعددة الآن مغلقة بالكامل (المراحل 1–10 + بند 14.6 + اختيار عملة الفاتورة).
