# خطة تدقيق وإصلاح الباكند بعد النقل إلى NestJS — 2026-11-26

> **السياق:** الباكند نُقل من دوال SQL (Supabase RPC) إلى NestJS/Fastify بـ pool مباشر على
> `public.*`. النقل لم يكن ترجمة حرفية للمنطق، فظهرت أخطاء في القيود وفي منطق الأرصدة.
> هذا المستند يوثّق **نتائج التدقيق الفعلي** (مقارنة كود الباكند ↔ مخطط القاعدة المطبق) والخطة.

## لماذا الأخطاء الصامتة أخطر؟
الأخطاء التي تظهر (قيود CHECK) تُكشف فورًا. الأخطاء التي **لا تُظهر خطأ** (صفوف دفتر بقيمة
صفر، أرصدة تُعاد كتابتها يدويًا ثم يُتجاهل التعديل، تواريخ قيود تنحرف عن تاريخ المستند)
تتجمع كضجيج محاسبي لا يكتشفه أحد إلا عند تسوية سنوية. هذه أولوية الخطة.

---

## 1) ما أُصلح بالفعل (جولة 1 + جولة 2)

| # | الموضع | الإصلاح | الحالة |
|---|---|---|---|
| 1 | `treasury.repository.ts` — `customer_payments.transaction_type` | `'advance'` إن لا فاتورة، `'receipt'` إن وُجدت | ✅ منشور |
| 2 | `treasury.repository.ts` — دفتر العميل (تحصيل/دفعة) | إضافة `credit` | ✅ منشور |
| 3 | `sales.repository.ts` — دفتر العميل (فاتورة/مرتجع دائن) | `debit`/`credit` حسب النوع | ✅ منشور |
| 4 | `treasury.service.ts` — استرداد رصيد عميل | إضافة `debit` | ✅ منشور |
| 5 | `stock.service.ts` — أرصدة افتتاحية | `fiscal_year` من التاريخ | ✅ منشور |
| 6 | `treasury.repository.ts` — ارتداد شيك | مبلغ سالب → `entry_type='adjustment'` + `debit` | ✅ منشور |
| 7 | `purchasing.repository.ts` — دفتر المورد (فاتورة/مرتجع) | `credit`/`debit` + `reference_type='purchase_return'` للمرتجع | ✅ منشور |
| 8 | `treasury.repository.ts` — سند صرف مورد | إضافة `debit` | ✅ منشور |
| 9 | كلا المستودعين — تحديثات رصيد يدوية | استبدالها بـ `recalculate_supplier_balance` | ✅ منشور |

## 2) أخطاء اكتُشفت في التدقيق الأخير ولم تُصلح بعد (خطة المرحلة 1)

### عالي الخطورة — تنكسر عند أول استخدام

| # | الموضع | المشكلة | التصحيح المطلوب |
|---|---|---|---|
| H1 | `stock.service.ts` — تسويات مخزنية/مطحنة/إنتاج: `movementTypeLegacy: "adjustment"` | قيد `stock_movements_adjustment_reason_required` (NOT VALID لكن مُفعّل) يوجب `adjustment_reason` غير فارغ — الناقل يمرر الملاحظة أحيانًا `null` مع `sourceType` فارغ | تمرير `adjustmentReason` صريح دائمًا (سبب التسوية أو رقم المستند) |
| H2 | `milling.repository.ts` — `insertCustodyMovement` | `entryType` يحسب `MILLING_INPUT → 'MILLING'` و `OUTPUT → 'OUTPUT'`؛ النوع `custody_entry_type` يقبل فقط `INTAKE/MILLING/DELIVERY/ADJUSTMENT` (+ `OPENING` من 019) → **`OUTPUT` غير موجود** = فشل دائم في خطوة "دخول الناتج" للطحن | استخدام `'INTAKE'` لدخول الناتج (أو إضافة قيمة enum بترحيل معتمد) |
| H3 | `production.service.ts` — أمر إنتاج | حالة الأمر تُكتب `'COMPLETED'` بينما قيد الجدول يقبل `DRAFT/POSTED/CANCELLED/REVERSED` فقط، وقيد `production_orders_posted_has_completion` يطالب بـ `completed_at`، و`lockProductionOrder` يقارن بـ `status !== "COMPLETED"` قبل العكس → **إنشاء أمر إنتاج يفشل، والعكس يرفض دائمًا** | `'POSTED'` + `completed_at = now()`، ومطابقة فحص العكس |
| H4 | `production.repository.ts` — `insertProductionOrder` | يُدرج `cost_center_id` في عمود؟ (تحقق أن العمود موجود) + لا يمرر `production_date` إلى عمود التاريخ الصحيح إن اختلف الاسم | مطابقة أعمدة الجدول الفعلي |
| H5 | `production_order_materials/outputs` | لا تُملأ أعمدة `base_quantity/uom_conversion_factor/entered_unit_cost` (القيد `uom_snapshot_check` يسمح بأن تكون كلها NULL معًا، لكن الأسعار بلا UoM تكسر التقارير) | تمرير الكمية الأساسية بمعامل 1 على الأقل |
| H6 | `expenses.service.ts` — `postExpense` قيد اليومية | ضريبة المدخلات تُقيَّد `1316` (المعتمد لفواتير الشراء). دليل الحسابات للمصروفات يوجّه الضريبة عبر `expense_posting_account_code` — تقييد 1316 هنا يجعل المصروفات غير قابلة للتفريق ضريبيًا | استدعاء `public.expense_posting_account_code(category_id, 'INPUT_TAX')` لاختيار الحساب |
| H7 | `expenses.service.ts` — `recordExpensePayment` | يُدرج `expense_payments` لكن **لا يحدّث** `expense_entries.paid_amount` ولا الحالة `PARTIALLY_PAID/PAID/CLOSED` (مُشغّل المزامنة موجود في القاعدة — تحقق أن يُستدعى أو يُحدّث يدويًا)؛ النتيجة: مصروف مسدد بالكامل يبقى `POSTED` | تحديث `paid_amount` وجمع سداد جديد ضمن السقف (قيد `paid_amount <= total + 0.005`) |
| H8 | `expenses.service.ts` — `postExpense` | لا يستدعي `expense_write_supplier_ledger` عندما `payee_type='SUPPLIER'` → دفتر المورد يبقى فارغًا رغم استحقاق المصروف له | استدعاء الدالة عند الترحيل والسداد والعكس |
| H9 | `sales.service.ts` — `createSale` للعميل النقدي النظامي | `is_system_customer` guard: العميل النقدي لا يُسمح له بأي دفتر برصيد غير صفري؛ الفاتورة الآجلة له يجب أن ترفض مبكرًا برسالة واضحة بدل انفجار المُشغّل | فحص صريح قبل الإدراج |
| H10 | `sales.service.ts` — `createSale` مع `paymentSplits` | يُدرج `customer_payment_splits` فقط؛ لا ينشئ `customer_payments` (سند قبض) ولا حركة دفتر/قيد لكل قسط → النقدية الفعلية لا تظهر في الخزينة ولا في دفتر العميل | معاملة سند قبض مجزأ موحّد (`recordCustomerPaymentSplits` موجودة بالفعل في الخزينة — إعادة الاستخدام بدل الشق المزدوج) |
| H11 | `treasury.service.ts` — `refundCustomerCredit` | يُدرج سندًا في `supplier_payments` بـ `supplier_id = customerId` (يعمل فقط إن تزامن UUID العميل في جدول الموردين — صامت إن نجح بالصدفة) + يرقّم السند بمحرك `supplier_voucher` | إنشاء نوع سند مستقل أو استخدام `customer_payments.transaction_type='refund'` كما صممت الترحيلات |
| H12 | `accounting.service.ts` — `reverseJournalEntryInner` من الخزينة | يمرر `isSystem:false` ويدخل فرع "manual" في القيد الداخلي؟ (يُستدعى الداخلي مباشرة فلا فحص صلاحية) — لكن الفحص يتخطى `assertPeriodOpen` لوضع `isReversal` فقط؛ **تاريخ العكس = تاريخ القيد الأصلي** قد يكون في فترة مقفلة | فحص فترة العكس حتى في العكس، أو فترة اليوم |
| H13 | `purchasing.service.ts` — قيد فاتورة الشراء | `entryDate` غير مُمرر → القيد يُرحّل **بتاريخ اليوم** دائمًا حتى لو تاريخ الفاتورة قديم/مخصص (أخطر صامت في إغلاق سنوي) | تمرير تاريخ الفاتورة صراحةً في المبيعات والمشتريات |
| H14 | `treasury.service.ts` — `saveTreasuryVoucherDraft` | رقم السند العام يُولد بمحرك `next_treasury_voucher_number` (عدّ + فحص تكرار، ليس sequence) — **تحت التزامن يفشل بنفس الرقم** | sequence أو فريد إجباري مع إعادة المحاولة |
| H15 | `purchasing.service.ts` — `createLandedCostVoucher` رقمه | `count(*)+1` على تاريخ اليوم — نفس مشكلة التزامن | sequence |
| H16 | `purchasing.service.ts` — `postLandedCostVoucher` | يغيّر الحالة فقط — لا توزيع تكلفة على بنود الفاتورة ولا حركة تكلفة مخزنية → التكلفة تظل وهمية | توزيع فعلي عبر `item_cost_layers` (MOVING_AVERAGE) + أثر محاسبي |

### متوسطة — تظهر في سيناريوهات محددة

| # | الموضع | المشكلة |
|---|---|---|
| M1 | `stock-engine.ts` — `postStockDelta` | التحقق من `nature/policy` يمنع CUSTOMER_OWNED وUNTRACKED — لكن الاستدعاء في المبيعات/المشتريات يُحدد من الواجهة `line.isService` فقط؛ صنف UNTRACKED غير خدمي (غير مخزني) سيرفض الفاتورة كاملة | تعرّف `stockEffect` عبر `item_stock_effect` كمرجع وحيد |
| M2 | `stock-engine.ts` | `app.stock_engine` flag يُضبط ثم يُسقط في `finally` — صحيح، لكن إن أُسقط فشل أي INSERT حركة لاحق في نفس الـ tx بصمت من غير محرك | OK، فقط لاحظ الاعتماد المتبادل |
| M3 | `sales.service.ts` — مرتجع مبيعات | حركة مخزون بـ `movementTypeLegacy:'adjustment'` + `unitCost = item.unitPrice` (سعر بيع) → **تعديل تكلفة الطبقات بسعر بيع خاطئ** | استخراج التكلفة من الطبقة عند الخروج الأصلي أو متوسط حالي، لا سعر البيع |
| M4 | `purchasing.service.ts` — مرتجع مشتريات | نفس م3: تمرير `unitPrice` كتكلفة خروج | نفس الإصلاح |
| M5 | `expenses.service.ts` — `postExpense` من `APPROVED` أو `DRAFT` | المسموح من القاعدة `expense_entries_paid_requires_post` يوجب POSTED+؛ لكن من DRAFT يعني تجاوز الاعتماد (حالة APPROVED هي البوابة) | سقف الحالة إلى APPROVED فقط |
| M6 | `sales.service.ts` — فاتورة مع خصم | الإجمالي `max(0, subtotal + tax - discount)` لكن القيد اللاحق يجمع `subtotal` كإيراد + `paid + remaining` كطرف مدين؛ الخصم يختفي من القيد (Dr أدنى من الإيراد) → قيد غير متوازن عندما `discount > 0` | سطر خصم دائن (4119 حساب خصومات) أو ضم الخصم للطرف |
| M7 | `purchasing.service.ts` | نفس منطق الخصم في فاتورة الشراء | نفس الإصلاح |
| M8 | `milling.service.ts` — `custodyMilling` | فحص الرصيد بـ `lockCustodyBalance` ثم إدراج — لا قفل تزامن (advisory lock) → سباق | `pg_advisory_xact_lock(hashtextextended('custody:'||customer||':'||item))` |
| M9 | `custody.repository.ts` | لا يُدرج `service_invoice_id/unit_price/amount` رغم قيد `custody_ledger_invoice_only_money_check` (سليم لأن القيد يتطلب NULL، لكن عند بيع خدمة عبر العهدة لاحقًا سيكسر) | تمريرها عند الحاجة |
| M10 | `treasury.service.ts` — `recordCustomerPaymentSplits` | ينشئ سند قبض لكل قسط (سندات متعددة برقم واحد) + قيد موحّد؛ التسلسل `nextCustomerReceiptNumber` لكل قسط يستهلك أرقامًا | سند واحد برقم واحد وصفوف أقساط |

### منخفضة — تنظيف وتوثيق

| # | الموضع | المشكلة |
|---|---|---|
| L1 | `sales.repository.ts` — `insertSalesInvoiceItem` | لا يعبّئ `line_type/stock_effect` (يسمح NULL لكنه يفقد دلالة الأصناف غير المخزنية) |
| L2 | `purchasing.repository.ts` — `insertPurchaseInvoiceItem` | نفس السبب للعمود `line_type` |
| L3 | `stock.service.ts` — `createOpeningBalance`/`updateOpeningBalance`/`postOpeningBalance` | تحديث الحالة إلى POSTED بلا تحقق سابق من DRAFT، ولا استدعاء `post_opening_stock`/قيد يومية رأس مال — الأرصدة الافتتاحية للنقد والذمم تُسجّل كوثيقة فقط بلا أثر مالي |
| L4 | `stock.service.ts` — `updateOpeningBalance` | يحدّث `effective_date` بلا تحديث `fiscal_year` (خلافاً لـ create) → تناقض سنة مالية بعد التعديل |
| L5 | `production.service.ts` — `reverseProductionOrder` | لا يعكس المخزون ولا القيد المحاسبي — إلغاء حركتين ماليتين بلا أثر عكسي |
| L6 | `expenses.service.ts` — `decideExpense` | لا يُدرج صف في `expense_approvals` للحالة `created`/`submitted` (لكن ليس خطأ، فقط سجل ناقص) |
| L7 | `treasury.service.ts` — `refundCustomerCredit` + `bounceCheque` | لا تُنشئ سند قبض/صرف على `treasury_vouchers` ولا أثر خزينة فعلي |
| L8 | `stock-engine.ts` — `postStockDelta` | عند `sourceType='sales_invoice'` يمنع السالب فقط عندما تسمح الإعدادات؛ لكن لا يعالج انزلاق الطبقة السالبة (القيمة تُخفّض بـ negative → val1 < 0) |
| L9 | `accounting.service.ts` — `insertJournalLines` | `account_code` نصي حر؛ الحساب غير الموجود يُحذف صامتًا في SQL (`WHERE l.debit IS DISTINCT FROM 0`) ثم يفشل عداد الإدراج — رسالة عامة بلا اسم الحساب الفاشل |
| L10 | `expenses.service.ts` — `createExpense` | لا يعبّئ `payee_type/approval_required_rank` (NULL من القاعدة؟ تحقق) — إن أجبرت القيد عليه لاحقًا، تكسر المصروفات |
| L11 | `treasury.service.ts` — `nextTreasuryVoucherNumber`/`refundCustomerCredit` | استدعاء `nextSupplierVoucherNumber` لسند استرداد عميل → الرقم ضمن سلسلة SVV (خلط سلسلة الموردين بسند العميل) |

## 3) منطق راجعه ووجدته سليمًا (لا إجراء)

- `stock-engine.applyCostMovement` — متوسط متحرك سليم، يتكامل مع `item_cost_layers` و`item_cost_transactions`، يصفر القيمة عند qty=0، يحول val عند العبور من سالب لموجب. ✅
- `accounting.createJournalEntryInner` — توازن مدين/دائن + فترة مالية + رموز حسابات مُتحقق منها (عداد الإدراج). ✅
- `treasury.recordCustomerAdvancePayment` — قيد الدفعة المقدمة صحيح (Dr وعاء / Cr 1211). ✅
- `treasury.recordCustomerPaymentSplits` — تطابق مجموع الأقساط مع المبلغ. ✅ (باستثناء M10)
- `treasury.postTreasuryVoucher` — توجيه الحسابات حسب `vessel_type` + عكس القيد عند الإلغاء. ✅
- `purchasing.postLandedCostVoucher` — الحالة فقط (المشكلة ليست خطأ، بل نقص تطبيق — H16).
- `stock.postStockAdjustment` — منطق زيادة/عجز + قيد 1311/5911 متوازن. ✅

## 4) خطة التنفيذ — الترتيب والأولوية

### المرحلة 1 — إيقاف النزيف (يوم 1–2)
هدف: إصلاح كل ما يمنع عمليات تشغيلية أساسية من النجاح (H1–H5, H9, H10, H11, H13).
1. H2 — إصلاح نوع حركة الطحن (تصحيح نصي واحد).
2. H3/H4/H5 — أعمدة أوامر الإنتاج وحالاتها (تغيير `COMPLETED`→`POSTED` + `completed_at`).
3. H13 — تمرير تاريخ الفاتورة/المستند إلى القيد المحاسبي في المبيعات والمشتريات (حقل `entryDate` في كل استدعاء).
4. H9 — فحص صريح للعميل النقدي النظامي قبل الفاتورة الآجلة.
5. H10/H11 — توحيد مسار التحصيل المجزأ والاسترداد على مسارات الخزينة القائمة.
6. اختبار سريع لكل مسار (فواتير، مرتجعات، تحصيل، سندات).

### المرحلة 2 — سلامة المال والأرصدة (يوم 3–5)
هدف: كل حركة مالية تترك أثرًا صحيحًا في دفترها.
1. H7/H8 — سداد المصروفات: تحديث `paid_amount` + الحالة + دفتر المورد للمصروفات المستحقة.
2. H6 — حساب ضريبة المدخلات للمصروفات عبر دالة `expense_posting_account_code`.
3. M3/M4 — تكلفة المرتجعات من الطبقة لا من سعر البيع.
4. H1 — `adjustment_reason` صريح في كل حركة مخزنية بمصدر تسوية/إنتاج.
5. M8 — قفل تزامن العهدة (advisory lock).
6. L4 — مزامنة `fiscal_year` عند تعديل الأرصدة الافتتاحية.

### المرحلة 3 — التزامن والترقيم (يوم 5–7)
1. H14/H15 — sequences بدل عدّ للسندات العامة والـ LCV.
2. M10 — سند قبض موحّد للأقساط.
3. H12 — فحص فترة العكس.
4. L9 — رسالة خطأ تُذكر فيها حسابية فاشلة.

### المرحلة 4 — إكمال الوظائف الناقصة (يوم 7–10)
1. H16 — توزيع التكاليف الإضافية فعليًا على الطبقات + قيد.
2. L3 — ترحيل الأرصدة الافتتاحية مع قيد رأس المال.
3. L5 — عكس أوامر الإنتاج (حركات + قيد معاكس).
4. L1/L2 — تعبئة `line_type/stock_effect`.
5. L7 — إظهار استرداد/ارتداد في سندات الخزينة العامة.
6. L10 — تعبئة `payee_type` للمصروفات.

### المرحلة 5 — اختبارات المنطق (يوم 10–12)
- سيناريو أعمى لكل مسار (فاتورة آجلة → تحصيل جزئي → ارتداد شيك → تسوية → إقفال فترة) والتحقق أن **كل دفتر وأرصدة متسقة** عبر استعلامات تسوية مالية (خصوصًا مجموع الدفاتر = الأرصدة المخزنة).
- اختبار تزامن موازٍ (نفس العميل/المورد) للتأكد من الأقفال.
- إضافة `npm run test:accounting-reconciliation` كيُدار قبل أي نشر.

## 5) قاعدة حاكمة للكود القادم
> أي INSERT/UPDATE على جداول الدفاتر (`customer_ledger`, `supplier_ledger`, `custody_ledger`,
> `journal_lines`, `stock_movements`, `item_cost_layers`) يجب أن يمرّ عبر دالة مستودع واحدة
> لكل جدول (وليس SQL مباشر من service)، وتملأ **كل الأعمدة الإلزامية** صراحةً، ويعاد حساب
> الرصيد المخزن **حصرًا** عبر دوال `recalculate_*` — يُمنع أي UPDATE يدوي على `balance`.
