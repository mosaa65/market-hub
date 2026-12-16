# تدقيق شامل لأخطاء الباكند بعد نقل إطار NestJS — 2026-11-26

> **المصدر**: مقارنة سطرية بين كود الباكند (`backend/src/**`) وبين العقد الفعلي للقاعدة
> (قيود CHECK/NOT NULL/ENUM + مُشغّلات TRIGGER) التي فُحصت حيًّا عبر `psql` ضد
> قاعدة الإنتاج المحلية. كل بند أدناه **مؤكد بأدلة** وليس تخمينًا.

## الخلفية: لماذا حدثت هذه الأخطاء أصلًا؟

عند نقل الـ 80% من منطق RPC القديم إلى NestJS، ظل نمط الكتابة المباشر كما كان،
لكن **عقد القاعدة تغيّر** في الترحيلات اللاحقة (017–022 وترحيلات 202611xx):
قيود CHECK جديدة، أعمدة إلزامية جديدة (debit/credit، line_no، to_status…)،
ومُشغّلات تكتب الدفاتر تلقائيًا. الكود القديم لم يُحدَّث ليلبي العقود الجديدة،
فنتج نوعان من الأخطاء: **صاخبة** (تظهر للمستخدم فورًا) و**صامتة** (تُفسد البيانات
دون أي رسالة — وهي الأخطر).

---

## القسم أ: أخطاء مُصلحة (منجزة في هذه الجولة)

| # | الخطأ | السبب | الإصلاح المنفذ |
|---|---|---|---|
| A1 | تحصيل عميل: `transaction_type_check` | قيمة نصية ثابتة `'payment'` خارج القائمة `receipt/advance/refund` | قيمة ديناميكية: `advance` بلا فاتورة، `receipt` معها |
| A2 | دفتر العميل: `check1` | إدراج بلا `debit/credit` (صفران) | تعبئة القيم في 3 مسارات: تحصيل/بيع آجل/استرداد |
| A3 | رصيد افتتاحي: `fiscal_year NOT NULL` | عمود إلزامي لم يُرسل | مشتق من `effective_date` |
| A4 | ارتداد شيك: `credit >= 0` | تمرير مبلغ سالب كـ credit | تقسيم إشارة: سالب → `adjustment` + `debit` |
| A5 | فاتورة/مرتجع شراء آجل | إدراج يدوي في `supplier_ledger` **يكرر** مُشغّلَي القاعدة `trg_purchase_invoice/return_supplier_ledger` (رصيد المورد = ضعف المتبقي!) | حذف الإدراج اليدوي + الاستغناء عن تعديل الرصيد اليدوي (المُشغّل مصدر الحقيقة) |
| A6 | سند صرف مورد بلا أثر | إدراج في `supplier_ledger` بدون `debit` | تعبئة `debit` |
| A7 | سند استرداد رصيد عميل | كتابة في `supplier_payments` بمعرّف عميل → **كسر FK** | إعادة كتابته كـ `customer_payments` من نوع `refund` |
| A8 | أوامر الإنتاج: `COMPLETED` | قيمة خارج `status_check` + `POSTED` يتطلب `completed_at` | `POSTED` + `completed_at`؛ والعكس من `POSTED` فقط مع حقول التدقيق |
| A9 | سطور المصروفات | غياب `line_no` (NOT NULL) و`net_amount` → فشل `amounts_add_up` عند أي إجمالي > 0 | تعبئة `line_no` و`net_amount` |
| A10 | اعتماد المصروف | غياب `to_status` و`sequence` (NOT NULL) | تعبئتهما (sequence = max+1) |
| A11 | استلام/إصدار أمانات العميل | `movement_type: 'in'/'out'` غير موجودين في الـ enum | `adjustment` |

---

## القسم ب: أخطاء مكتشفة لم تُصلح بعد (مطلوبة في الخطة)

### B1 — 🔴 حرج: عمليات طاحنة «صامتة النجاح» (بيانات وهمية)
الملف `src/functions/milling/custody.ts` فيه دوال نقل «واجهة → باكند» هي
**جسور وهمية تعيد `{ok: true}` دون أي عمل**:

- `createMillingServiceDocumentFn` — شاشة «فاتورة خدمة مطحنة» تعرض النجاح
  لكن **لا تُنشئ فاتورة ولا حركة أمانة ولا قيدًا** (فقدان مالي صامت كامل).
- `custodyIntakeMultiFn`، `custodyAdjustmentFn`، `custodyLinkInvoiceFn`،
  `millingDocumentProcessFn`، `millingDocumentDeliveryFn` — كلها تنجح دائمًا
  بلا أثر في القاعدة.

**الخطة**: استبدال كل جسر بنداء `nestApi.*` حقيقي، وإضافة نقاط نهاية ناقصة في
`MillingController` (خدمة مطحنة متعددة الحبوب، تعديل أمانة، ربط فاتورة،
معالجة/تسليم مستند طحن). **إجراء وقائي فوري**: إخفاء أزرار هذه العمليات من
الواجهة حتى اكتمال الجسور.

### B2 — 🔴 حرج: التصنيع الذكي وتحويل المخزون يستدعيان RPC محذوف
`smartManufactureFn`/`convertStockFn` يناديان `supabase.rpc('smart_manufacture'/
'convert_stock')` — الدالتان **غير موجودتين في القاعدة** (نقلتا للباكند مرحلة 11
ثم أزيلتا). الشاشة ستفشل برسالة PostgREST غامضة.
**الخطة**: نقاط نهاية `production/smart-manufacture` و`stock/convert` في الباكند
(المنطق الموثق في المرحلة 11: تحويل وحدات، كتل، فاقد، جسور تكلفة)، وتحويل
الجسور إلى `nestApi`.

### B3 — 🟠 عالي: عمليات مرتجع بلا مرجع صحيح — ✅ منفذة
- `insertCustomerLedgerEntry` للمرتجعات يكتب `reference_type='customer_payment'`
  رغم أن الحركة من `sales_returns` — يفسد كشوف الحساب والربط العكسي.
- `movementTypeLegacy: "adjustment"` لمرتجعات البيع/الشراء والإنتاج — الـ enum
  فيه `sale_return` و`purchase_return` و`production_in/out` و`opening` ولم تُستخدم
  قط، فتُظهر تقارير الحركات المرتجعات/الإنتاج كـ«تسويات».
- **الخطة**: تمرير `referenceType` صريح، وخريطة `legacyMovementType` من `sourceType`
  بدل تمرير `movementTypeLegacy` يدويًا في كل نداء.

### B4 — 🟠: دفع مجزأ للعملاء بطرق غير معتمدة — ✅ منفذة
`guard_split_tender_approved` يقبل فقط `cash/bank_transfer/mobile_money` —
الواجهة قد ترسل `card` فيُفشل الإدراج برسالة غامضة.
**الخطة**: تحقق مبكر في `createSale` برسالة واضحة (مثل A8 في الشراء).

### B5 — 🟠: تسوية مصروف «السداد الفوري» لا تُحدّث `paid_amount` — ✅ منفذة
`postExpense(payNow=true)` ينشئ قيدًا لكن لا يُدرج `expense_payments`،
فبقى `paid_amount=0` والسداد مخفي محاسبيًا فقط.
**الخطة**: عند `payNow` إدراج صف `expense_payments` (المُشغّل `tg_expense_payments_sync_entry` يكمل الحالة تلقائيًا).

### B6 — 🟡 متوسط: دفتر الأمانات يجاهل الأكياس في قفل الرصيد — ✅ منفذة (معلقة النشر حتى عودة Docker)`lockCustodyBalance` يجمع `kg` فقط؛ عملية بأكياس بلا وزن تمر بلا حاجب كافٍ.
**الخطة**: مقارنة بـ`bags` أيضًا أو تعريب الكتلة من الوحدة.

### B7 — 🟡: رسائل أخطاء القيود خام — ✅ منفذة (معلقة النشر حتى عودة Docker)
قيود مثل `sales_invoice_item_batch_allocations` تظهر للمستخدم كرسائل إنجليزية
تقنية. **الخطة**: خريطة ترجمة موحدة (ERSCODE/CONNAME → رسالة عربية) في
فلتر الأخطاء العام للباكند.

---

## القسم ج: أخطاء قديمة أُصلحت في جولات سابقة (سجل تاريخي)
- بناء الصور بلا تنزيل من النت (كاش npm في Dockerfile الباكند)، ترحيل القاعدة
  (لا شيء جديد؛ repair لإدخالَي 9901/9902)، سند قبض عام/صرف عام يعمل مع `022`.

---

## خطة الإصلاح (مراحل)

### المرحلة 0 — اليوم (فوري، منخفض المخاطرة)
1. ✅ ما في القسم أ (منجز ومُنشر في الصورة).
2. إخفاء أزرار العمليات الوهمية (B1) من شاشات الطاحنة حتى جاهزية الجسور.
3. فرض `npm run lint` + بناء في CI قبل أي نشر.

### المرحلة 1 — هذا الأسبوع (سد الفجوات الوظيفية)
4. جسور حقيقية للطاحنة (B1) + نقاط نهاية الباكند الغائبة.
5. التصنيع الذكي/تحويل المخزون (B2) عبر نقاط نهاية باكند.
6. سداد فوري للمصروف يكتب `expense_payments` (B5).

### المرحلة 2 — تصنيف الحركات (جودة بيانات)
7. خريطة `movementTypeLegacy` من `sourceType` (B3) + `referenceType` صحيح.
8. تحقق مبكر لطرق الدفع المجزأة في البيع (B4).
9. قفل رصيد الأمانات بالأكياس والوزن معًا (B6).

### المرحلة 3 — تراخي النظام (اختبارات)
10. اختبارات تكامل (integration tests) للمسارات الحرجة الست: تحصيل، بيع آجل،
    شراء آجل مجزأ، سند صرف مورد، مصروف (إنشاء→اعتماد→ترحيل→سداد)، إنتاج.
11. فحص تناسق ذاتي مجدول: `balance = Σ(ledger)` للعملاء والموردين
    (سكربت cron صباحي يتنبيه عند أي انحراف — كاشف التكرارات الصامتة).

### المرحلة 4 — حوكمة (منع التكرار)
12. قاعدة إجرائية: **أي `INSERT/UPDATE` في الباكند على جدول فيه مُشغّل يجب أن
    يُراجع مقابل المُشغّل** (قائمة المُشغّلات أدناه) — هذه كانت مصدر A5 وA6.
13. توثيق «عقد القاعدة» لكل جدول مالي (قيوده ومشغلاته) في `docs/db-contract.md`.

---

## قائمة مُشغّلات القاعدة ذات الأثر على الدفاتر (مرجع مراجعة إلزامي)

| الجدول | المُشغّل | ماذا يفعل |
|---|---|---|
| `purchase_invoices` | `trg_purchase_invoice_supplier_ledger` | يكتب credit إجمالي + debit مسدد في `supplier_ledger` (source_key معرِّف) |
| `purchase_returns` | `trg_purchase_return_supplier_ledger` | يكتب debit للمرتجع |
| `supplier_ledger` | `tg_supplier_ledger_sync_balance` | يعيد احتساب `suppliers.balance` من الدفتر |
| `customer_ledger` | `tg_customer_ledger_sync_balance` | يعيد احتساب `customers.balance` |
| `expense_lines` | `tg_expense_lines_sync_total` | يزامن `total_amount/line_count` للرأس |
| `expense_payments` | `tg_expense_payments_sync_entry` | يزامن `paid_amount/status` |
| `expense_entries` | `tg_expense_entries_guard` | تجميد الحقول المالية بعد الترحيل |
| `sales_invoices`/`purchase_invoices` | `trg_*_split_balance` | يتطلب صفين+ في `payment_splits` عند الدفع المجزأ |
| `sales_invoice_items` | `allocate_sales_invoice_item_batches` | FEFO/FIFO للدفعات + منع منتهي الصلاحية |
| `customer_payments`/`supplier_payments`/فواتير | `trg_four_payment_methods_*` | تحقق طرق الدفع الأربع وحظر `split` كوسيلة حقيقية |

## ملاحظة أخيرة (درس التدقيق)
الأخطاء الصامتة (B1، A5 سابقًا) لم تكن لتظهر في أي اختبار يدوي عادي لأن
الواجهة تعرض «نجاح». **القاعدة الذهبية**: كل عملية «نجحت» يجب أن تُتحقق
بقراءة أثرها الفعلي في القاعدة (قيد دفتر، صف مستند، حركة مخزون) — لا بمجرد
عدم ظهور رسالة خطأ.

---

## سجل تنفيذ الحزمة الأولى (B3 + B4 + H13 + M6/M7) — 2026-11-26 ✅

| البند | الإصلاح المنفذ | الموضع |
|---|---|---|
| B3 | خريطة `legacyMovementTypeFromSource()` تحسم التصنيف من `sourceType`: `sales_return→sale_return`، `purchase_return→purchase_return`، `production_order` يُمرر صراحة `production_in/out`، `opening_balance→opening`. المرتجعات لم تعد تظهر ك«تسويات». المراجعات (`production_reversal`) والتسويات اليدوية تبقى `adjustment` بشكل صحيح | `stock-engine.ts` + إزالة التمرير اليدوي `"adjustment"` من مرتجعي البيع/الشراء |
| B4 | فحص مبكر في `createSale`: صفان+، مجموع الأقساط = المدفوع، ورفض `credit/split` كقسط برسالة عربية (مطابق لـ `guard_split_tender_approved` و `trg_split_balance`) | `sales.service.ts` |
| H13 | قيد البيع يمرر `entryDate: input.saleDate` وقيد الشراء `entryDate: input.invoiceDate` — القيد بتاريخ الفاتورة لا تاريخ اليوم | `sales.service.ts` + `purchasing.service.ts` |
| M6/M7 | توازن قيد الخصم: **لا يوجد حساب خصم في دليل الحسابات (4119 غير موجود)** — الخصم يُضم للطرف: المبيعات تُقيّد الإيراد الصافي (4111 بخصم المذكرة)، والمشتريات تُقيّد المخزون الصافي (1311). القيد متوازن الآن مع أي خصم | `sales.service.ts` + `purchasing.service.ts` |

**التحقق**: `nest build` ✅ · `prettier` ✅ · صورة `vortex-erp-backend:production` أعيد بناؤها ونُشرت · `/api/health` = `200 {"status":"healthy","database":{"connected":true}}` ✅

**المتبقي في هذا التوثيق**: B1 (7 جسور وهمية بالمطحنة)، B2 (RPC محذوف للتصنيع الذكي)، B6 (قفل الأمانات بالأكياس)، B7 (تعريب رسائل القيود)، المرحلة 3 (اختبارات تكامل + سكربت تناسق مجدول)، المرحلة 4 (docs/db-contract.md).

---

## سجل تنفيذ الحزمة الثانية (B6 + B7) — 2026-11-26 ✅

| البند | الإصلاح المنفذ | الموضع |
|---|---|---|
| B6 | `lockCustodyBalance` يعيد الآن `{ kg, bags }` مع `FOR UPDATE OF custody_ledger` (قفل صفوف)، وفحص الطحن والتسليم يحاجب بالوزن **والأكياس** معًا — عملية بأكياس بلا وزن أو وزن بلا رصيد كافٍ تُرفض برسالة عربية تفصيلية تظهر المتاح والمطلوب كلاهما | `custody.repository.ts` + `milling.service.ts` (طحن + تسليم) |
| B7 | خريطة تعريب شاملة `CONSTRAINT_MESSAGES_AR` (~40 قيدًا ماليًا) + أنماط احتواء عامة (`unique`, `_fkey`, `_check`, `amount`, `credit_limit`…) مدمجة في مسارات `23505/23514/23503/23502/23508/23P01` من `mapPgError` — المستخدم يرى رسالة عربية واضحة بدل النص الخام، والتفاصيل التقنية تبقى في `details` للسجل | `pg-error-mapper.ts` |

**التحقق**: `nest build` ✅ · `prettier` ✅ — **النشر معلق**: Docker daemon غير متاح وقت التنفيذ. عند عودته: `docker build -t vortex-erp-backend:production backend/` ثم إعادة إنشاء الحاوية بنفس إعدادات الجولات السابقة.

**المتبقي في هذا التوثيق**: B1 (جسور وهمية بالمطحنة)، B2 (RPC محذوف للتصنيع الذكي)، المرحلة 3 (اختبارات تكامل + سكربت تناسق مجدول)، المرحلة 4 (docs/db-contract.md).

---

## سجل تنفيذ الحزمة الثالثة (B1 + B2) — 2026-11-26 ✅

### B1 — الجسور السبعة الوهمية صارت حقيقية
**نقاط نهاية جديدة في `MillingController` + `MillingService` (معاملة واحدة لكل عملية):**

| النقطة | ما تفعله |
|---|---|
| `POST milling/custody/intake-multi` | استلام أمانة متعدد الأصناف بسند واحد |
| `POST milling/custody/milling-multi` | طحن متعدد: حاجب رصيد لكل صنف قبل أي إدراج، ثم صرف حبوب + دخول نواتج |
| `POST milling/documents/delivery` | تسليم متعدد الأصناف من مستند معتمد + إغلاقه `DELIVERED` |
| `POST milling/custody/adjustment` | تعديل أمانة بإشارة صريحة (موجب=دخول/سالب=خروج) وسبب إلزامي، مع حاجب للخصم السالب |
| `POST milling/documents/link-invoice` | ربط مستند بفاتورة (يرفض الربط المزدوج) |
| `POST milling/documents/process` | معالجة مستند `RECEIVED`: صرف حبوب + دخول نواتج → `PROCESSED` |
| `POST milling/documents/service` | فاتورة خدمة مطحنة كاملة: فاتورة مبيعات (الحارس الموحد) + مستند (`sales_invoice_id` NOT NULL) + سطور استلام مرتبطة + دفتر العميل + قيد متوازن + أقساط دفع |

**اكتشافات من مخطط القاعدة الحيّ** (صحّحت التصميم بناء عليها):
- `sales_invoice_id` في `milling_service_documents` **NOT NULL** → الفاتورة تُنشأ أولاً ثم المستند.
- لا أعمدة مالية على المستند (المال على الفاتورة) → الإدراج يستخدم الأعمدة الفعلية فقط.
- قيد `custody_ledger_invoice_only_money_check` يشترط `unit_price=0, amount=0` عند الربط بالفاتورة (لا تعبئة مال كما اعتقد التوثيق).

**الواجهة**: الجسور السبعة في `src/functions/milling/custody.ts` صارت نداءات `nestApi.*` حقيقية — صفر نجاح زائف.

### B2 — الاستدعاء للـ RPC المحذوف انتهى
- `POST production/smart-manufacture` (`SmartManufactureService`): تحويل الوحدات عبر `product_uoms.factor_to_base`، صرف قمح `production_out`، توزيع تكلفة نسبي على النواتج `production_in`، وقيد 1315/1312 متوازن.
- `POST stock/convert` (`StockConversionService`): تحويل بعدّ المنتجات (V1): صرف مصدر + فاقد تسوية + توريد نواتج، مع فحص توازن (نواتج+فاقد=مصدر) وقفل تكلفة المصدر.
- جسرا `smartManufactureFn`/`convertStockFn` صارا نداءات باكند — صفر RPC محذوف.

**التحقق**: `nest build` ✅ · `vite build` ✅ · صورة أُعيد بناؤها (طبقات CACHED) · الحاوية Healthy + DB connected ✅ · prettier ✅

**المتبقي في هذا التوثيق**: المرحلة 3 (اختبارات تكامل + سكربت تناسق مجدول)، المرحلة 4 (`docs/db-contract.md`).
