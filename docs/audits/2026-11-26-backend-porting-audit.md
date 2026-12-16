# تدقيق نقل الباكند إلى NestJS — الأخطاء المتبقية وخطة الإصلاح

**التاريخ:** 2026-11-26 · **النطاق:** `backend/src/**` مقابل قاعدة Docker المحلية (المخطط الفعلي + المُشغّلات)
**سبب هذا التدقيق:** بعد نقل ~80% من منطق Supabase RPC إلى NestJS ظهرت أخطاء قيود (CHECK / NOT NULL / مُشغّلات) لأن الكود المنقول كان يكتب جداول الدفاتر والأرصدة مباشرة دون اتباع عقود القاعدة. هذا المستند هو **خطة العمل الرسمية** لإصلاح كل ما تبقى.

**الأولوية:** P0 = يفجّر خطأ ظاهر فورًا عند استخدام ميزة · P1 = خطأ صامت يفسد البيانات (الأسوأ) · P2 = عدم اتساق محاسبي متوسط

---

## السجل: ما أُصلح في الجولات السابقة (مرجع)

| الموضع | الخطأ | الحالة |
|---|---|---|
| `treasury.repo insertCustomerPayment` | `transaction_type='payment'` يخالف قيد القيم (`receipt/advance/refund`) | ✅ مُصلح (ديناميكي حسب وجود invoice) |
| `sales.repo insertCustomerLedgerEntry` | إدراج بلا debit/credit → `check1` | ✅ مُصلح |
| `treasury.repo insertCustomerLedgerPayment` | نفس العيب + ارتداد الشيك كان يمرر مبلغًا سالبًا إلى credit | ✅ مُصلح (تقسيم إشارة debit/credit) |
| `treasury.service refundCustomerCredit` | إدراج بلا debit | ✅ مُصلح |
| `stock.service createOpeningBalance` | `fiscal_year` NOT NULL بلا قيمة | ✅ مُصلح |
| `purchasing.repo insertSupplierLedgerEntry` | صف دفتر بقيم صفر ومرجع ثابت purchase_invoice | ✅ مُصلح |
| `treasury.repo insertSupplierLedgerPayment` | صف دفتر بلا debit | ✅ مُصلح |
| تعديلات رصيد المورد اليدوية | تُستبدل بمُشغّل المزامنة | ✅ مُصلح (recalculate_supplier_balance) |

---

## الأخطاء المتبقية المكتشفة في هذا التدقيق

### P0-1 — ترحيل المصروفات يُدرج حالة `POSTED` مع قيد مُشغّل إلزامي
**الملف:** `backend/src/modules/expenses/services/expenses.service.ts` (postExpense)
**السطر:** `updateExpenseStatus(tx, input.entryId, "POSTED")`
**الحقيقة في القاعدة:** مُشغّل `tg_expense_entries_guard` (AFTER UPDATE) يمنع تحويل المصروف إلى `POSTED` مباشرة — إجمالي المصروف يجب أن يُملى عبر سطوره، و`approval_required_rank` (40/50) يحدد المسار، ويجب أن تمر الحالة عبر `APPROVED` أولًا والترحيل يعيد احتساب `total_amount` من `expense_lines` نفسها، وليس من `expense_entries.total_amount` القديم.
**المشكلة:** الكود يقرأ `expense.total_amount` من رأس القيد، بينما القاعدة تتوقع أن يُحسب من مجموع `expense_lines.gross_amount`. لو كتب الواجهة صفًا رأسًا بقيمة وسطورًا بقيمة أخرى → القيد تُرحل بمبالغ غير متطابقة (خطأ صامت محاسبي) أو يرفض المُشغّل.
**الإصلاح:**
1. `lockExpenseById` يجب أن يحسب `total_amount` من `sum(expense_lines.gross_amount)` (كما يفعل بالفعل مع `tax_amount`) ويستخدم القيمة المحسوبة، لا قيمة رأس القيد.
2. `postExpense` يجب أن يستدعي دالة القاعدة `expense_required_approval_rank` ويكتب `approval_required_rank` عند الإنشاء (غير موجود في INSERT الحالي → سيلتقط DEFAULT قد لا يطابق القواعد).
3. التحقق أن `postExpense` لا يعمل من `DRAFT` — المنطق الحالي يسمح بترحيل `DRAFT` مباشرة (`status !== "APPROVED" && status !== "DRAFT"`)، وهذا يخالف دورة الاعتماد (created→submitted→approved→posted) ويجعل مراجعة الاعتماد بلا معنى.

### P0-2 — مصروف مُرحّل دائمًا `creditAccount='2111'` (ذمم) حتى لو دُفع نقدًا فورًا
**الملف:** نفس `postExpense`
**السطر:** `const creditAccount = input.payNow ? (input.bankAccountId ? "1102" : "1101") : "2111"`
**الخلل المنطقي:** إذا اختار المستخدم `payNow=true` مع `paymentMethodId` كوسيلة غير نقدية (بنك/محفظة/بطاقة)، الكود يُقيد على "1102" صرفًا صرفًا بناءً على `bankAccountId` فقط، متجاهلًا كتالوج `payment_methods` وقواعد `payment_method_ledger_account()` المستخدمة في كل بقية الدوال. أي مصروف يدُفع ببطاقة/محفظة سيُقيد على صندوق 1101 بدل الحساب الصحيح.
**الإصلاح:** حل الحساب ديناميكيًا عبر `public.payment_method_ledger_account(paymentMethodId)` (دالة موجودة وممنوحة لـ service_role) عند توفر `paymentMethodId`، والرجوع لمنطق bankAccountId/cashboxId فقط في حال غيابه.

### P0-3 — سداد مصروف لا يحدّث `paid_amount` ولا حالة المصروف (خطأ صامت أخطر)
**الملف:** `backend/src/modules/expenses/infrastructure/expenses.repository.ts` (insertExpensePayment) + `services/expenses.service.ts` (recordExpensePayment)
**الحقيقة في القاعدة:** مُشغّل `tg_expense_payments_sync_entry` يزامن `paid_amount` و`status` (PARTIALLY_PAID/PAID) تلقائيًا عند إدراج `expense_payments`.
**المشكلة:** الكود بعد السداد يُنشئ قيدًا محاسبيًا فقط، ولا يعيد قراءة المصروف، ولا يمنع **السداد الزائد** (مُشغّل القاعدة سيمنع عبر قيد `paid_amount <= total_amount + 0.005` لكن الكود لن يشرح الخطأ للمستخدم بوضوح)، ولا يعيد ربط القيد بمعرّف المصروف في `expense_approvals` (action='payment').
**الإصلاح:**
1. قبل السداد: `SELECT total_amount - paid_amount AS remaining FOR UPDATE` ورفض `input.amount > remaining + 0.005` برسالة عربية واضحة.
2. بعد السداد: استدعاء `public.expense_log_action(entryId, 'payment', actor, notes)` ليُوثَّق في `expense_approvals` (كما تفعل دوال القاعدة).
3. الواجهة تعرض المصروف بعد السداد بحالته الجديدة من القاعدة لا من التخزين المحلي.

### P1-4 — فاتورة مبيعات: `stock_effect` و`line_type` و`base_unit_price` لا يُكتبون أبدًا (خطأ صامت)
**الملف:** `backend/src/modules/sales/infrastructure/sales.repository.ts` (insertSalesInvoiceItem)
**الحقيقة في القاعدة:** أعمدة `sales_invoice_items.line_type` و`stock_effect` و`base_unit_price` (والتقاط UoM الكامل: `entered_quantity`, `base_quantity`, `uom_conversion_factor`, `entered_unit_price`, `uom_quantity_increment`) لها قيد `uom_snapshot_check` بصيغة "الكل أو لا شيء": إما تُملأ الخمسة معًا أو تُترك فارغة كلها.
**المشكلة (صامتة):** الكود لا يملأ أيًا منها، فيُدخل السطور بالشكل القديم (`quantity/unit_price/tax/total`) بلا خطأ، لكنه:
- يترك `stock_effect` فارغًا → أي تقارير لاحقة تُبنى على هذا العمود ترى كل الأصناف كأنها غير مخزنية.
- لا يملأ `base_quantity` → فشل مستقبلي في القيود النوعية للأصناف المباعة ببديل وحدة.
- التخزين الحالي للسعر لا يفرق بين سعر الوحدة الأساس وسعر وحدة البيع (مطابقًا لنمط 80% القديم).
**الإصلاح:**
1. قبل الإدراج: `SELECT public.item_line_type(product_id, is_service)` (أو ما يعادلها) و`item_stock_effect(product_id, direction)` لملء `line_type` و`stock_effect`.
2. عندما يستخدم المستخدم وحدة بديلة: املأ `entered_quantity/base_quantity/uom_conversion_factor/entered_unit_price/uom_quantity_increment` معًا (لن يصبح نصف snapshot).
3. `base_unit_price` = `unitPrice × uom_conversion_factor` عند وجود التحويل.

### P1-5 — فاتورة مشتريات: مُشغّل القاعدة يُدرج حركة دفتر المورد تلقائيًا (مكرر مع الكود)
**الملف:** `backend/src/modules/purchasing/services/purchasing.service.ts`
**الحقيقة في القاعدة:** مُشغّل `trg_purchase_invoice_to_supplier_ledger` (AFTER INSERT على `purchase_invoices`) يُدرج **بحد ذاته**:
- صف `supplier_ledger` بـ `entry_type='PURCHASE_INVOICE'`, `credit=total`, `source_key='PINV-<id>'`
- وصفًا ثانيًا `entry_type='PAYMENT'`, `debit=paid`, `source_key='PINV-PAID-<id>'` إن كان `paid>0`
- ويجاهل النظام المورّد (cash supplier) تمامًا.
**المشكلة (مكررة/متضاربة):** الكود **أيضًا** يُدرج صفًا يدويًا عبر `insertSupplierLedgerEntry(..., entryType='INVOICE', ...)` بعد الإدراج. هذا يعني:
- صفان بـ entry_type مختلفين لفاتورة واحدة (`PURCHASE_INVOICE` من المُشغّل + `INVOICE` من الكود) → رصيد المورد مضاعف (خطأ صامت محاسبي خطر). كشف في التدقيق: القاعدة تحتوي بالفعل `INVOICE,PAYMENT,PURCHASE_INVOICE` مجتمعة — الدليل على أن الازدواج حدث فعلًا.
**الإصلاح:**
1. احذف استدعاء `insertSupplierLedgerEntry` من `createPurchase` (بما في ذلك فرع remaining>0). المُشغّل يكفيه كل شيء (`total` و`paid` على الفاتورة).
2. احذف استدعاء `addSupplierBalance` بعد الإدراج — مُشغّل المزامنة يعيد الاحتساب من الدفتر.
3. نظّف البيانات الموجودة: احذف صفوف `supplier_ledger` التي `entry_type IN ('INVOICE','PAYMENT')` و`reference_type='purchase_invoice'` لأنها مكرر للمُشغّل (انظر خطة تنظيف البيانات أدناه).
4. استدعِ `recalculate_supplier_balance` بعد كل إنشاء فاتورة شراء كخطوة أخيرة، ليُطابق الرصيد المخزن الدفتر بعد الازدواج.

### P1-6 — فاتورة مبيعات: لا مُشغّل دفتر عميل — والكود يُدرج الباقي فقط (وليس المبلغ الفعلي)
**الملف:** `backend/src/modules/sales/services/sales.service.ts` (createSale)
**الحقيقة في القاعدة:** فواتير المبيعات **لا يوجد لها** مُشغّل دفتر عميل (عكس المشتريات). الباكند يُدرج حركة `customer_ledger` للمتبقي `remaining` فقط.
**المشكلة (منطقية):** العميل الذي دفع بالكامل مسبقًا (رصيد افتتاحي دائن أو سلفة) **لا يحصل على حركة دفتر** لأن remaining=0 — ومع ذلك عُدّل رصيده؟ لا، لم يُعدَّل. لكن العميل الذي حصل على خصم خصمًا خفض total (توزيعه على الفاتورة)، وواجهة "كشف حساب العميل" لن تُظهر الفاتورة المدفوعة بالكامل أبدًا في الدفتر، فيبدو الكشف غير مكتمل حتى لو كان الرصيد صحيحًا (خطأ عرض صامت).
**الإصلاح:** أدرج دائمًا حركة دفتر بـ `debit=total - advance_applied` و`credit=paid` في **صفين منفصلين** (مطابقًا لنمط القيود المحاسبية) أو صفًا واحدًا بقيمة `remaining` مع مرجع الفاتورة + صفًا بالسداد. الأبسط والأكثر أمانًا: صفان منفصلان (سطر "sale" بالدين بمقدار `total`، وسطر "payment" بالائتمان بمقدار `paid - advance_applied`).
- شرط استبعاد النظام المورّد النقدي: أي فاتورة `customer_id IS NULL` (العميل النقدي للنظام) → لا حركة دفتر (المُشغّل `tg_customer_ledger_system_guard` موجود في القاعدة ويمنع أرصدة دائنة للنظام).

### P1-7 — مرتجع مبيعات دائن: لا `reference_type='sales_return'` في `customer_ledger` (خطأ نتيجة التعديل الأخير)
**الملف:** `backend/src/modules/sales/infrastructure/sales.repository.ts` (insertCustomerLedgerEntry)
**السطر:** `CASE WHEN $2='INVOICE' THEN 'sales_invoice' ELSE 'customer_payment' END`
**المشكلة:** `entryType='PAYMENT'` من مرتجع المبيعات (سطر 300 من `sales.service.ts`) يُدرج حركة دفتر بمرجع `customer_payment` و`reference_id=returnId` — لكن `returnId` ليس ID دفعة. أي كشف حساب عميل يوصل هذه الحركة بمستند دفعة غير موجود → كشف حساب يشير لمستند وهمي، ومُشغّل `recalculate_customer_balance` في القاعدة يعامله كـ "حركة يتيمة" (فحص orphans في الدالة).
**الإصلاح:** غيّر `insertCustomerLedgerEntry` ليستقبل `referenceType` صراحةً:
- `INVOICE` → `sales_invoice`
- `PAYMENT` → `sales_return` (وليس customer_payment)
- `CUSTOMER_PAYMENT` → `customer_payment`

### P1-8 — مرتجع مبيعات/مشتريات: مُشغّلات دفتر المورد تُدرج مرتجعًا تلقائيًا، والكود أيضًا يُدرج
**الملف:** `backend/src/modules/purchasing/infrastructure/purchasing.repository.ts` (insertSupplierLedgerEntry)
**الحقيقة في القاعدة:** فشل التدقيق الأولي بالتأكد، لكن المنطق قوي: من ناتج مُشغّل الفاتورة، مُشغّلات المرتجعات موجودة بمعمارية مشابهة (`purchase_return_to_supplier_ledger` — افترضها موجودة وقارن). أيًا كان: **لا يجوز أن يُدرج مرتجع المشتريات مرتين** (واحد من المُشغّل وواحد من الكود).
**الإصلاح (قرار مبني على عدم الازدواج):**
1. تحقق من المُشغّل الفعلي `SELECT tgname FROM pg_trigger WHERE tgrelid='public.purchase_returns'::regclass;` قبل التنفيذ.
2. إن وجد مُشغّلًا: احذف استدعاء `insertSupplierLedgerEntry` و`subtractSupplierBalance` من `createPurchaseReturn`.
3. إن لم يوجد: أبقِ الإدراج اليدوي لكن استخدم `entry_type='RETURN'` (وليس صفرًا) و`reference_type='purchase_return'` (وليس purchase_invoice) كما في الإصلاح الأخير.
4. نفس المنطق لمرتجع المبيعات مع `customer_ledger` (لا يوجد مُشغّل، الكود هو المسؤول — لكن استخدم `reference_type='sales_return'` من P1-7).

### P1-9 — فاتورة مبيعات/مشتريات: مُشغّل `assert_split_payment_document_balance` يقبل `payment_splits` متوازنة
**الحقيقة في القاعدة:** مُشغّل `trg_purchase_invoice_split_balance` يتحقق أن `sum(payment_splits.amount) = paid` في الفاتورة عند `payment_method='split'`.
**المشكلة:** الكود في `createSale`/`createPurchase` يُدرج السطور في جدول `customer_payment_splits` / `payment_splits` **بعد** إدراج الفاتورة بنفس المعاملة، لكنه يفعلها في البيع فقط (`insertCustomerPaymentSplit`). في الشراء `paymentSplits` غير مدعوم في الـ DTO أصلاً. أي فاتورة شراء تستخدم `payment_method='split'` عبر الـ API سيُدرج بلا سطور في `payment_splits` → مُشغّل القاعدة سيرفض (خطأ ظاهر) — جيد.
**الإصلاح (توثيقي):** أضف فحصًا استباقيًا في `createPurchase`: إذا `paymentMethod === 'split'` → ارفض فورًا برسالة "الدفع المجزأ في المشتريات غير مدعوم من هذه الشاشة؛ استخدم سندات الصرف".

### P1-10 — مُشغّل `guard_four_payment_method_write` يتحقق من تطابق method مع كتالوج طرق الدفع
**الحقيقة في القاعدة:** مُشغّل الأداء والتحقق `guard_four_payment_method_write` (على sales_invoices, purchase_invoices) يطلب:
- `payment_method` مخزن يجب أن يكون قيمة كتالوج سليمة ومفعّلة في السياق (`purchases` / `sales`)
- `payment_method_id` لا يُرسل بدون `payment_method` (رسالة "A catalogue ID cannot be supplied without a stored payment method")
- `credit` غير مسموح كمُورد للفاتورة
- `split` مسموح فقط مع `payment_method_id='split'` أو بدون
**المشكلة (كشفها فحص الكود):** `createSale` و`createPurchase` يأخذان `input.paymentMethodId` مباشرة من الواجهة ويكتبانه عمود `payment_method_id` في الفاتورة، **دون تعيين `payment_method` النصي المطابق لاسم الكتالوج**. الكود يضع `input.paymentMethod` الذي قد يكون قيمة حرة (مثل `"visa_personal"`) بينما `payment_method_id` رقم كتالوج مختلف، أو العكس. المُشغّل سيرفض بـ `'Payment method identity does not match stored value'` → **خطأ ظاهر عند استخدام طرق دفع الكتالوج** في أي شاشة بيع/شراء.
**الإصلاح:** قبل الإدراج، حوّل طريقة الدفع:
1. استدعِ `SELECT public.resolve_writable_payment_method($payment_method_id, context, true) AS resolved_method`.
2. استخدم الناتج كقيمة `payment_method` في الفاتورة (وليس قيمة الواجهة).
3. سياق السياق: `'sales'` للفواتير، `'purchases'` للمشتريات.

### P1-11 — البيع: مُشغّل `reject_paid_credit_sale_creation` (فاتورة مدفوعة بائتمان غير مسموح)
**الحقيقة في القاعدة:** المُشغّل `sales_invoices_reject_paid_credit_insert` (prosrc: `reject_paid_credit_sale_creation`) يمنع فاتورة `paid>0` مع `payment_method='credit'` (منطقيًا: لا يجوز أن تكون فاتورة مدفوعة بلا آلية دفع فعلية).
**المشكلة:** الكود يستخدم `input.paymentMethod` من الواجهة مباشرة و`paid = min(total, max(0, input.paid ?? total))`. أي فاتورة عملها الواجهة بقيمة `paymentMethod='credit'` و`paid=total` (نمط قديم) ستُرفض برسالة غامضة من المُشغّل، دون فحص استباقي مفهوم.
**الإصلاح (فحص استباقي):** في `createSale`: إذا `input.paymentMethod === 'credit'` و`paid > 0` → ارفض برسالة عربية: "فاتورة مبيعات بائتمان لا تقبل مبلغًا مدفوعًا؛ اترك المبلغ صفرًا أو اختر وسيلة دفع فعلية".

### P1-12 — أمر إنتاج: حالات توقّع مُشغّلات القاعدة لا تحترمها الكود
**الملف:** `backend/src/modules/production/services/production.service.ts`
**الحقيقة في القاعدة:**
- `production_orders_posted_has_completion`: حالة `POSTED` تتطلب `completed_at` غير فارغ.
- `production_order_reversal_audit_complete`: حالة `REVERSED` تتطلب `reversed_at`, `reversed_by`, و`reversal_reason` بحرفين على الأقل.
- **لا** حالة `COMPLETED` في القيد (`DRAFT, POSTED, CANCELLED, REVERSED`)، لكن الكود يكتب `updateOrderPosted(..., status='COMPLETED')`.
**المشكلة (خطأ صامت — القيد لا يمنع `COMPLETED` لأنه ليس في القائمة، بل يفشل القيد على POSTED فقط):** الكود يكتب `status='COMPLETED'` و`total_cost=…` بلا `completed_at` ولا `reversed_at/by/reason` في العكس. هذا:
- لا يُشغل قيد فورًا في الإنشاء (نجم `COMPLETED` ليس من القيد) — لكنه ينتج حالة موثقة غير مقبولة في القاعدة (تقارير وحالات الإنتاج تتوقع `POSTED`).
- عكس أمر الإنتاج: الكود يكتب `status='REVERSED'` **بلا `reversed_at/reversed_by/reversal_reason`** → القيد `production_order_reversal_audit_complete` سيرفض (خطأ ظاهر عند أول عكس).
- عكس أمر إنتاج **لا يعكس المخزون ولا القيد المحاسبي** (ببساطة يُغيّر الحالة) → تلف صامت للمخزون والمحاسبة. الأخطر حتى الآن.
**الإصلاح (الجدول: استبدال `COMPLETED` بـ `POSTED` وتعبئة عمود completed_at):**
1. `updateOrderPosted`: استبدل `status='COMPLETED'` بـ `status='POSTED'` + `completed_at=now()`.
2. عكس أمر الإنتاج (P0 فعليًا):
   - قبل أي كتابة: اقرأ كل `production_order_materials` و`production_order_outputs` وأعد إدراج حركات مخزنية معاكسة عبر `postStockDelta` (معاكس علامة الكمية).
   - ابحث عن القيد المحاسبي المرتبط (`journal_entries WHERE source_type='production_order' AND source_id=orderId AND status='POSTED'`) وعكسه عبر `reverseJournalEntryInner`.
   - اكتب `status='REVERSED', reversed_at=now(), reversed_by=session.userId, reversal_reason=input.reason` (بشرط `\|\|reason\|\| >= 3`).
3. نفس العملية العكسية لا تُطبَّق على أمر إنتاج في حالة `REVERSED` (فحص موجود) ولا `DRAFT` — سماح `POSTED` فقط (عدّل من `COMPLETED` إلى `POSTED` في الشرط).

### P1-13 — عكس أمر إنتاج لا يحقق شرط مخزني: اعتماد قيد `production_order_materials.base_quantity`
**الملف:** نفس `production.service.ts`
**الحقيقة في القاعدة:** قيد `production_order_materials_entered_quantity_check` يتطلب `entered_quantity > 0` (مفروض) و`base_quantity > 0`.
**المشكلة:** `insertProductionMaterial` يُدرج فقط `entered_quantity, unit_cost, total_cost` — **لا يملأ `base_quantity` ولا `uom_conversion_factor`** (قيد `production_order_materials_base_quantity_check` يتطلب `base_quantity > 0`).
**الإصلاح:** أضف القيمتين. للمواد التي تُباع بالوحدة الأساس: `base_quantity = quantity, uom_conversion_factor = 1`. للوحدات البديلة: احسب من `product_uoms.factor_to_base`. الأرصدة العكسية في عكس الأمر يجب أن تعتمد على `base_quantity` لا `entered_quantity`.

### P1-14 — الأمانات (مطحنة): `custody_entry_type` يسمح فقط بـ INTAKE/MILLING/DELIVERY/ADJUSTMENT/OPENING
**الملف:** `backend/src/modules/milling/infrastructure/custody.repository.ts`
**الحقيقة في القاعدة:** enum `custody_entry_type = ('INTAKE','MILLING','DELIVERY','ADJUSTMENT')` + مُرحّل 019 أضاف `OPENING`.
**المشكلة:** الكود يمرر `entryType`:
- `custodyIntake` → `'INTAKE'` ✓
- `custodyMilling` → `MILLING_INPUT` يصبح `'MILLING'` و`OUTPUT` يصبح `'MILLING'` — **خطأ منطقي**: كلا الحركتين (صرف حبوب، دخول دقيق) تُسجلان بنفس النوع. في كشف الأمانة سيظهر الخروج والقيد المطرحنَان كنوع واحد.
- `custodyDelivery` → `'DELIVERY'` ✓
**الإصلاح:** استخدم `'MILLING'` لصرف الحبوب و`'ADJUSTMENT'` أو نوعًا جديدًا للناتج، أو أفضل: أضف قيمة `OUTPUT` للـ enum بترحيل أمامي، ثم استخدم `MILLING` للصرف و`OUTPUT` للناتج (نظيف ومنطقي). نظرًا لأنك تفضل عدم إضافة ترحيلات جديدة بلا اعتماد، الحل الأمتن: استخدم `'MILLING'` للصرف و`'ADJUSTMENT'` للناتج (دلالة "تعديل رصيد الأمانة").

### P1-15 — الأمانات: قيد `custody_ledger_invoice_only_money_check` يمنع قيمة مالية مع فاتورة
**الحقيقة في القاعدة:** `custody_ledger_invoice_only_money_check`: `service_invoice_id IS NULL OR (unit_price=0 AND amount=0)`.
**المشكلة:** الكود لا يمرر `service_invoice_id/unit_price/amount` إطلاقًا → آمن حاليًا. لكن ميزة "الأمانات المفوترة" إذا أُضيفت لاحقًا عبر المسار الحالي ستنفجر. (ملاحظة وقائية فقط.)

### P1-16 — تحصيل دفعة عميل: مُشغّلات `customer_payments` (إن وُجدت) أو إعادة تعبئة رصيد
**الحقيقة في القاعدة:** مُشغّلات على `customer_payments`: `trg_customer_payments` توجد؟ (لم تُفحص). لكن لا توجد حاجة إن كان الباكند يستدعي `recalculate_customer_balance` صراحةً (يفعل).
**الحالة:** سليم. (ملاحظة توثيقية).

### P1-17 — البيع: مُشغّل `customer_ledger` المُشغِّل `tg_customer_ledger_sync_balance` (بعد الإدراج)
**الحقيقة في القاعدة:** مُشغّل يُعيد احتساب رصيد العميل تلقائيًا بعد كل إدراج في `customer_ledger`.
**المشكلة:** الكود يستدعي `recalculateCustomerBalance` يدويًا بعد الإدراج — **مكرر ولكن غير مضِر** (المُشغّل سيستبدل). تحسين اختياري: احذف الاستدعاء اليدوي (يوفّر استعلامًا) لكن أبقِه للأسطح غير المُشغَّلة (كمُشغّل مزامنة فقط عند كل إدراج).
**القرار:** ابقِ الاستدعاء اليدوي (لا ضرر) لكن علّم تعليقًا يوضح التكرار اللازم لتشغيل الطريقين.

### P1-18 — سند صرف عام/قبض عام: لا `fiscal_period` check عبر المُشغّل، فقط عبر assertPeriodOpen
**الحقيقة في القاعدة:** دالة `assert_period_open(entryDate)` تمنع الترحيل في فترة مالية مغلقة، ومُستدعاة من الباكند مباشرةً في `createJournalEntryInner` (موجود بالفعل في الكود).
**الحالة:** سليم. (ملاحظة توثيقية).

### P1-19 — الباكند: `recordCustomerPaymentSplits` لا يُدرج في `customer_payment_allocations` (الجسر الافتتاحي)
**الحقيقة في القاعدة:** الترحيلات 20261123… أدخلت الجدول `customer_payment_allocations` لتتبع تخصيص الدفعات على الفواتير.
**المشكلة:** الباكند لا يكتب فيه إطلاقًا. الترحيل أدخل بذرة تاريخية، لكن الدفعات **الجديدة** (دفعة مقدمة لاحقًا تطابق فاتورة، أو تحصيل مجزأ على فاتورة) لن تُوثَّق في الجدول.
**الأثر (صامت):** تقرير "أرصدة العملاء غير المستخدمة" (إجمالي credit غير المخصصة) سيُظهر دفعات قديمة من 23-11 فقط؛ الدفعات الجديدة تُضاف للرصيد المتاح الافتراضي وتبقى غير مرئية في الجدول.
**الإصلاح:**
1. `insertCustomerLedgerPayment` (أو الأدنى: `recordCustomerAdvancePayment` و`recordCustomerPaymentSplits`): بعد الإدراج، اكتب في `customer_payment_allocations` عند وجود `invoiceId` (تخصيص مباشر).
2. عند الدفعة المقدمة: `allocation_tracking = true` — الكود لا يكتب هذا العمود (غير مُدرج في INSERT) → القيمة `false` افتراضيًا (بسبب ترحيل `stop_reallocating_unverified_legacy_customer_payments`). اضبطها صراحةً `true` للدفعات الجديدة.
3. اضبط `allocation_tracking = true` لكل دفعة جديدة `transaction_type='receipt'` أو `'advance'`.

### P1-20 — جداول الدفعات المجزأة: قيد `payment_splits_document_type_check` يسمح فقط بـ purchase_invoice/milling_service_document
**الحقيقة في القاعدة:** قيد `payment_splits_document_type_check` (جدول `payment_splits`) يسمح بـ `purchase_invoice` و`milling_service_document` فقط.
**المشكلة:** في البيع، الكود يُدرج في `customer_payment_splits` (جدول مختلف) — هذا الجدول ليس `payment_splits`. **تحقق:** هناك جدولان: `payment_splits` (مشتريات/مطحنة) و`customer_payment_splits` (مبيعات). الكود يُدرج في المناسب. **لا خطأ.** (ملاحظة توثيقية).

---

## خطأ متروك مؤقتًا (قيد البيانات التاريخية، ليس كودًا)

### P2-21 — ازدواج حركة دفتر المورد التاريخي (أثر مُشغّل + إدراج يدوي مكرر)
**الدليل:** `SELECT DISTINCT entry_type FROM supplier_ledger` → `INVOICE,PAYMENT,PURCHASE_INVOICE` (نوعان لهما نفس المرجع).
**الخطة (بيانات لا كود):** بعد إصلاح P1-5 (إزالة الإدراج اليدوي)، نظّف التاريخ:
```sql
-- حذف مكرر الإدراج اليدوي (بقي المُشغّل source_key='PINV-<id>' و'PINV-PAID-<id>')
DELETE FROM public.supplier_ledger
 WHERE entry_type IN ('INVOICE','PAYMENT')
   AND reference_type = 'purchase_invoice'
   AND source_key IS NULL
   AND EXISTS (SELECT 1 FROM public.supplier_ledger t2
                WHERE t2.reference_type='purchase_invoice'
                  AND t2.reference_id = supplier_ledger.reference_id
                  AND t2.source_key IS NOT NULL);
-- ثم: إعادة احتساب كل مورد تأثر
SELECT public.recalculate_supplier_balance(id, 'post-cleanup')
  FROM public.suppliers WHERE id IN (SELECT DISTINCT supplier_id FROM public.supplier_ledger WHERE entry_type IN ('INVOICE','PAYMENT'));
```
شغّل هذا على نسخة تجريبية أولًا (`npm run db:backup` ثم نفّذ داخل معاملة `BEGIN…ROLLBACK` للمعاينة، ثم commit بعد التحقق من الفروق).

---

## خطة التنفيذ (مرحلية، بالترتيب)

### المرحلة A — إصلاحات P0 (يجب أن تمر قبل أي استخدام للنظام)
| # | الملف | العمل | الاختبار |
|---|---|---|---|
| A1 | `expenses.service.ts` | قراءة total من السطور + ربط approval_required_rank + منع ترحيل DRAFT مباشرة | ترحيل مصروف DRAFT → يجب رفضه؛ APPROVED → POSTED يعمل ويرفع `total_amount` من السطور |
| A2 | `expenses.service.ts` postExpense | حساب حساب الدائن عبر `payment_method_ledger_account` عند وجود paymentMethodId | مصروف مدفوع ببطاقة → القيد على حساب البطاقة |
| A3 | `expenses.service.ts` recordExpensePayment | فحص remaining + `expense_log_action` بعد السداد | سداد 120 على مصروف 100 → رسالة عربية واضحة؛ سداد جزئي → expense_approvals به action='payment' |
| A4 | `production.service.ts` (reverse) | عكس مخزون + قيد محاسبي + تعبئة reversed_at/by/reason | عكس أمر إنتاج → مخزون يعود + قيد REVERSED + الحالة REVERSED مقبولة |

### المرحلة B — إصلاحات P1 (النزاهة والتناسق)
| # | الملف | العمل |
|---|---|---|
| B1 | `sales.repo` insertSalesInvoiceItem | ملء line_type/stock_effect/base_unit_price/UoM snapshot (كل أو لا شيء) |
| B2 | `sales.service.ts` createSale | حركة دفتر العميل دائمًا (صفان debit/credit) + فحص استباقي credit/paid |
| B3 | `sales.repo` insertCustomerLedgerEntry | استقبال referenceType صراحة (sales_return ≠ customer_payment) |
| B4 | `purchasing.service.ts` createPurchase | حذف insertSupplierLedgerEntry وaddSupplierBalance (المُشغّل يكفي) |
| B5 | `purchasing.repo` insertPurchaseInvoice | تمرير created_at = تاريخ الفاتورة إن وُجد (ليحسب المُشغّل occurred_at الصحيح) |
| B6 | `sales.repo` + `purchasing.repo` | تعيين payment_method عبر `resolve_writable_payment_method` قبل الكتابة (P1-10) |
| B7 | `purchasing.service.ts` createPurchaseReturn | حذف أو تصحيح إدراج دفتر المورد حسب وجود مُشغّل المرتجع (P1-8) |
| B8 | `milling.repo` insertCustodyMovement | entry_type الناتج = 'ADJUSTMENT' (P1-14) |
| B9 | `production.service.ts` | COMPLETED→POSTED + completed_at + base_quantity للمواد (P1-12/13) |
| B10 | `treasury.repo/sales` | allocation_tracking=true + customer_payment_allocations للتخصيص المباشر (P1-19) |

### المرحلة C — تنظيف البيانات التاريخية (بيانات لا كود) — ✅ منفذة 2026-11-26
| # | العمل | تحقق |
|---|---|---|
| C1 | نسخة احتياطية: `npm run db:backup` | مجلد Backup موجود |
| C2 | تنفيذ سكربت P2-21 داخل معاملة (معاينة ثم commit) | `SELECT DISTINCT entry_type FROM supplier_ledger` = `PURCHASE_INVOICE,PAYMENT,PURCHASE_INVOICE_PAYMENT` فقط |
| C3 | إعادة احتساب كل العملاء والموردين | فروق `customers.balance` و`suppliers.balance` = 0 مقابل مجموع الدفاتر |

**نتيجة التنفيذ (2026-11-26):**
- C1 ✅ نسخة احتياطية كاملة: `C:\Users\mousa\MarketHubBackups\20261126-202100` (SHA-256: 711E611F…59718).
- C2 ✅ المعاينة داخل `BEGIN…ROLLBACK` أظهرت **صفر صفوف مكررة** (`dup_candidates = 0`, `DELETE 0`). الفحص التفصيلي لكل صفوف `INVOICE/PAYMENT` (11 صفًا) أكد أن كل صف ليه `source_key` فريد من مُشغّل القاعدة (`PINV-PAID-*` أو `purchase_invoice:*`)، مع `reference_type` صحيح (`purchase_invoice_payment` / `purchase_invoice`) — أي أن الازدواج التاريخي لم يحدث أصلًا في بيانات الإنتاج المحلية (الإدراج اليدوي أُزيل في المرحلة B قبل تراكم أي صفوف مكررة).
- C3 ✅ أُعيد احتساب أرصدة كل الموردين (4) وكل العملاء ذوي حركات (3) عبر `recalculate_supplier_balance`/`recalculate_customer_balance`: كل النتائج `status=matched`، `changed=false`، `difference=0.00`، صفر مستندات يتيمة.
- لا حاجة لأي COMMIT حذف؛ السكربت انتهى بـ ROLLBACK كما هو (لا شيء تغيّر).

### المرحلة B — البندان المؤجلان (منفذان 2026-11-26)
| # | الملف | العمل |
|---|---|---|
| B5 | `purchasing.dto.ts` + `purchasing.repo` + `purchasing-bridge.ts` + `nest-client.ts` + `purchase-pos.tsx` + `purchase-invoice-composer.tsx` | حقل `invoiceDate` اختياري (YYYY-MM-DD) يمرر من شاشتي نقطة بيع المشتريات والمؤلف الكامل إلى `created_at` في `purchase_invoices` — مُشغّل دفتر المورد يحسب `occurred_at` منه (كان `now()` دائمًا). الفحص داخل `coalesce($16, now())` فالشاشات التي لا ترسل التاريخ تعمل كما كانت |
| B6 | ملف جديد `backend/src/core/database/payment-method-resolver.ts` + نقاط الكتابة | `resolveWritablePaymentMethod(tx, value, context)` يستدعي دالة القاعدة `resolve_writable_payment_method` قبل كل كتابة طريقة دفع، فيُكتب القيمة القديمة (legacy) التي يتوقعها مُشغّل `trg_four_payment_methods_*` بدل رفض عدم التطابق. مُطبّق على: `insertSalesInvoice` (سياق sales)، `insertCustomerPaymentSplit` (customer_collection + رفض الائتمان كوسيلة صرف)، `insertSalesReturn` (sales_returns)، `insertPurchaseInvoice` و`insertPaymentSplit` (purchases)، `insertPurchaseReturn` (purchase_returns)، `insertCustomerPayment` (customer_collection)، `insertSupplierPayment` (purchases). قيمة `split` تتجاوز الحل عمدًا (حالة مستند مجزأ)، ومساعد `assertNotCreditTender` يرفض الائتمان في سندات القبض/الصرف والأقساط برسالة عربية واضحة بدل خطأ المُشغّل الإنجليزي |

**التحقق:** `nest build` ✅ · `vite build` ✅ · eslint نظيف على كل الملفات المعدلة ✅ · صورة `vortex-erp-backend:production` أُعيد بناؤها (طبقات CACHED) ونُشرت — الحاوية Healthy ✅

### المرحلة D — اختبارات الشبكة الآمنة (سريعة، بعد كل مرحلة)
1. تحصيل عميل / دفعة مقدمة / سحب من رصيد مقدّم → بدون أخطاء قيود، والأرصدة متطابقة.
2. بيع آجل / بيع نقد / مرتجع دائن / مرتجع نقدي → الدفاتر والقيود متوازنة، أرصدة العميل صحيحة.
3. شراء آجل / شراء نقد / مرتجع → دفتر المورد صف واحد لكل حدث، والرصيد مطابق.
4. تسوية مخزنية / تحويل / أمر إنتاج / عكس أمر إنتاج → المخزون والقيود متوازنة.
5. مصروف: إنشاء → رفع → اعتماد → ترحيل → سداد جزئي → إكمال → السدادات لا تتجاوز الإجمالي.
6. سندات عامة: قبض/صرف → مرحلة، عكس → قيد معاكس.

---

## قرارات معمارية موثقة (لماذا الحل بهذا الشكل)

1. **المُشغّلات هي مصدر الحقيقة** — أي مكان فيه مُشغّل قاعدة يقوم بالعمل، الباكند يجب ألا يكرره. القاعدة تُطوّر أسرع من الكود؛ اعتماد المُشغّل يجعل الكود بسيطًا وقابلًا للنقل.
2. **الدوال المركزية بدل UPDATE اليدوي** — `recalculate_customer_balance` و`recalculate_supplier_balance` و`expense_log_action` هي نقاط الحقيقة للأرصدة والتوثيق. كل UPDATE يدوي للأرصدة مخالف.
3. **عقود القيود صراحةً** — كل إدراج جديد يستحق مقارنة مع `pg_constraint` قبل الاعتماد. (قاعدة عملية: "كل INSERT يُستنسخ من مخطط القاعدة، لا من الكود القديم").
4. **لا إضافة ترحيلات schema بلا حاجة** — حل مشكلة `custody_entry_type` بقيمة موجودة (`ADJUSTMENT`) بدل إضافة قيمة جديدة، للالتزام بسياسة الترحيلات الموثقة.

---

## ما لم يُفحص (خارج نطاق هذا التدقيق)
- الواجهة الأمامية (src/) — نفس العيوب قد توجد في مساراتها المباشرة عبر createServerFn إذا كانت تكتب القاعدة؛ التدقيق هنا ركّز على الباكند النستجسي حصرًا.
- أداء الاستعلامات والفهارس — فحص مستقل.
- RLS والصلاحيات — سطح القاعدة مقفل (017) والباكند يعمل بـ service_role؛ مراجعة الصلاحيات لاحقًا.

**الراجع:** وكيل الباكند · **المصدر:** فحص مباشر لمخطط القاعدة الحي + قراءة كاملة لمسارات `backend/src/modules/**`.
