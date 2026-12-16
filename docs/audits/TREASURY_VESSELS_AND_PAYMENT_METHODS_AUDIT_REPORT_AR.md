# تقرير مراجعة وتوحيد الأوعية المالية وطرق الدفع ودليل الحسابات

**النظام:** Market Hub / Vortex ERP  
**الفرع:** `fix/treasury-vessels-unification`  
**الحالة:** المرحلة 1 ✅ مُنجزة | المرحلة 2 ✅ مُنجزة | المرحلة 3 ✅ مُنجزة

---

## 1. الملخص التنفيذي (نتيجة المراجعة الشاملة)

بناءً على الفحص المعماري الكامل لقواعد البيانات، وطبقة الخدمات الخلفية، ودليل الحسابات، وواجهات الإعدادات والعمليات والسجلات، تبيّن أن جوهر الاختلال لم يكن في **ترحيل دفتر الأستاذ العام** بقدر ما كان في **عدم تناظر الأوعية المالية الافتراضية (Treasury Vessels)** وطريقة تمريرها وعرضها عبر النظام:

1. **النقدي (`cash`) يمتلك وعاءً افتراضياً واضحاً منذ البذور الأولية:** الصندوق الرئيسي في جدول `cashboxes` (مرتبط بالحساب `1101` — النقدية بالصندوق)، ويُحلّ آلياً على مستوى الجداول والخدمات والواجهات.
2. **التحويل البنكي (`bank_transfer`) والمحفظة الإلكترونية (`mobile_money`) لم يكونا يملكان وعاءً افتراضياً محايداً:** جدول `company_bank_accounts` لم يكن يزرع صفاً افتراضياً عاماً لكل من `BANK` (حساب `1111`) و`WALLET` (حساب `1131`) بصورة محايدة (بعيداً عن التسميات المحلية المحددة كـ "بنك الكريمي" أو "جيب").
3. **نتيجة ذلك في الواقع العملي:** عند الدفع عبر تحويل بنكي أو محفظة إلكترونية، يترحّل القيد المحاسبي غالباً إلى حساب الدليل العام (`1111` أو `1131`) عبر دوال السقوط الافتراضي، لكن أعمدة `bank_account_id` في الفواتير وسجلات الدفع والمصروفات تبقى فارغة (`NULL`) أو بدون اسم وعاء رسمي موحّد في السجلات والفواتير وكشوفات الخزينة.

---

## 2. مقارنة الفروقات والنواقص المكتشفة (من مستوى الدليل حتى التسمية)

| المحور | الوضع عند الدفع نقداً (`cash`) | الوضع عند التحويل البنكي (`bank_transfer`) والمحفظة (`mobile_money`) | النقص والخلل المرصود |
|---|---|---|---|
| **جدول الأوعية المالية** | جدول مستقل `cashboxes` مع بذرة «الصندوق الرئيسي» (`CASH-MAIN`, `is_default = true`) | جدول موحّد `company_bank_accounts` يميز بين `BANK` و`WALLET` عبر `kind` | غياب بذرة افتراضية محايدة لكل من «الحساب البنكي الرئيسي» (`BANK`) و«المحفظة الإلكترونية الرئيسية» (`WALLET`) |
| **قيود سلامة الافتراضي** | `cashboxes` يحتوي فهرساً فريداً لصف افتراضي واحد | `company_bank_accounts` لم يكن يفرض فهرساً فريداً جزئياً لكل `kind` | إمكانية تعدد الصفوف الافتراضية أو غيابها دون ضمان على مستوى القاعدة |
| **دليل الحسابات (COA)** | `1101` (النقدية بالصندوق) و`1100` (النقدية وما في حكمها) | `1111` (حسابات البنوك) و`1131` (المحافظ الإلكترونية) | الحساب `1101` كان يفتقر أحياناً لربط `parent_id` بالحساب الأب `1100` في البذور؛ كما يجب السماح بالترحيل للحسابات الفرعية (`1111.*` / `1131.*` / `1221.*`) |
| **طبقة الخادم والترحيل** | تُسند `cashbox_id` افتراضياً عند غيابه في بعض المسارات | بعض المسارات تترك `bank_account_id = NULL` عند استخدام القيم الافتراضية | غياب دالة موحدة لإرجاع الوعاء الافتراضي وحساب التسوية (`resolve_default_settlement_vessel` / `resolve_document_settlement_account`)؛ بالإضافة لخلل مطابقة صارمة (`=== "1111"`) في ترحيل المبيعات وملاحظات UUID في دفعات الموردين |
| **السجلات والكشوفات (`/treasury`)** | الحركات النقدية غير المسندة تظهر في الكشف العام | الحركات غير المسندة لطرق `bank_transfer` / `mobile_money` / `card` / `cheque` / `split` كانت تُستبعد صراحةً من الكشف العام في `cash.ts` | إخفاء الحركات البنكية والمحفظية التاريخية عند غياب `settlementId`، وعدم تحميل أسماء الأوعية المتوقفة تاريخياً |
| **الواجهات والفواتير والسندات** | يظهر «الصندوق الرئيسي» بوضوح في السندات | نصوص متضاربة مثل «الخزينة الرئيسية» أو «حساب بنكي» للمحافظ، أو نصوص طرق دفع مكتوبة يدوياً، أو غياب مبدّل الوعاء عند تعدد الأوعية | خلط في أسماء التبويبات بالإعدادات («الحسابات الافتراضية»)، أخطاء نسخ/لصق في سندات صرف الموردين، وأسبقية خاطئة داخل `PaymentMethodSelect` |

---

## 3. خطة المعالجة المكونة من 3 مراحل وما تم إنجازه

### المرحلة 1: توحيد قاعدة البيانات والبذور وقيود الدليل ✅ (مُنجزة ومرفوعة — Commit `dbeb3bf`)

1. **توحيد بنية دليل الحسابات والترحيل في التهجير الجديد `supabase/migrations/20261221000000_treasury_vessels_unification.sql` والبذور `03_chart_of_accounts_and_defaults.sql`:**
   - ربط الحساب `1101` (النقدية بالصندوق) بالحساب الأب `1100` (النقدية وما في حكمها).
   - ضمان وجود وتفعيل الحسابين `1111` (حسابات البنوك) و`1131` (المحافظ الإلكترونية) كبنود قابلة للترحيل (`is_postable = true`).
   - زرع الوعاءين الافتراضيين المحايدين عند عدم وجود صف افتراضي حالي:
     - **الحساب البنكي الرئيسي** (`kind = 'BANK'`, `is_default = true`, مرتبط بـ `1111`).
     - **المحفظة الإلكترونية الرئيسية** (`kind = 'WALLET'`, `is_default = true`, مرتبط بـ `1131`).
   - فرض فهرس فريد جزئي (`partial unique index`) لضمان وجود افتراضي واحد فقط لكل من `cashboxes`، و`company_bank_accounts(kind = 'BANK')`، و`company_bank_accounts(kind = 'WALLET')`.
2. **دوال قاعدة البيانات الموحدة:**
   - إنشاء دالة `public.resolve_default_settlement_vessel(p_payment_method, p_payment_method_id)` لإرجاع `(ledger_kind, cashbox_id, bank_account_id, account_id, account_code, vessel_name_ar, vessel_name_en)` بشكل متناظر تماماً.
   - إنشاء/تحديث دالة `public.resolve_document_settlement_account(...)` بحيث تعطي الأولوية للوعاء المحدد صراحةً (`cashbox_id` أو `bank_account_id`) ثم تبحث عن الوعاء الافتراضي قبل السقوط لخريطة طرق الدفع.
   - تحديث قيود وتريجر `supplier_payments_guard_and_link` و`create_pos_sale` و`create_purchase_invoice` و`record_collection_payment` لاستخدام الدوال الموحدة وسد ثغرة ترك `bank_account_id` فارغاً.

---

### المرحلة 2: توحيد طبقة الخادم والقيود والسندات والتكاملات الضريبية ✅ (مُنجزة ومرفوعة — Commit `dbeb3bf`)

1. **مُحلّلات الأوعية المشتركة (`src/server/shared/treasury-settlement.ts`):**
   - توفير دوال `resolveSettlementVessel` و`resolveDocumentSettlementAccount` لقراءة الوعاء المحدد أو الافتراضي (صندوق / بنك / محفظة) وحساب الأستاذ الفعلي دون تخمين أو سقوط صامت.
2. **المشتريات والبيع والمرتجعات والمصروفات:**
   - `src/server/domains/purchasing/application/purchasing.usecases.ts`: تعبئة الأوعية الافتراضية لكل من الفاتورة أو تقسيمات الدفع (`paymentSplits`) ومعالجة مرتجعات المشتريات بالحساب الفعلي.
   - `src/server/domains/sales/application/sales.usecases.ts`: تعبئة الأوعية الافتراضية في `validatePayment` و`createSaleInner` و`createSalesReturnInner`.
   - `src/server/domains/sales/application/sales-posting.usecase.ts`: إصلاح شرط مطابقة كود الحساب ليستخدم `startsWith("1111")` / `startsWith("1131")` / `startsWith("1221")` لدعم الحسابات البنكية والمحفظية الفرعية في شرح القيد.
   - `src/server/domains/expenses/application/expense-lifecycle.usecases.ts`: إسناد الصندوق/البنك/المحفظة الافتراضية آلياً عند عدم تمرير وعاء صريح في `recordExpensePaymentInner`.
3. **دفتر الموردين والضرائب:**
   - `src/server/domains/treasury/application/treasury.usecases.ts` و`src/routes/_app.supplier-ledger.tsx`: منع تمرير معرف `UUID` إلى حقل `accountCode` عند الدفع لمورد، وتوحيد ربط المحافظ (`WALLET`) بـ `defaultWallet?.id` والحساب `1131`، وإزالة التحديثات الجانبية المكررة.
   - `src/routes/_app.tax-declarations.tsx` و`src/server/domains/accounting/application/tax-and-year-close.usecases.ts`: التحميل الديناميكي لحسابات الدفع القابلة للترحيل (`110*`/`111*`/`113*`) والتحقق الخادمي من أن الحساب نشط وقابل للترحيل ومن نوع `ASSET`.
4. **نتائج فحص المرحلة 2 قبل الرفع:**
   - `npx eslint` على جميع ملفات المرحلة 2: **0 أخطاء، 0 تحذيرات**.
   - `npm run test:payment-methods` و`payment-rules.test.ts`: **اجتياز كامل**.
   - التحقق النوعي الصارم عبر `tsc --noEmit`: **0 أخطاء**.

---

### المرحلة 3: توحيد الواجهات والسجلات والتسميات ومبدّل الأوعية ✅ (مُنجزة)

1. **إظهار جميع الحركات التاريخية غير المسندة في كشف الخزينة (`src/lib/statements/adapters/cash.ts` و`src/routes/_app.treasury.tsx`):**
   - إزالة الشرط الذي كان يخفي حركات `bank_transfer` و`mobile_money` و`card` و`cheque` و`split` غير المسندة في الوضع الشامل `all`.
   - تحميل جميع الأوعية (`accounts` النشطة والتاريخية) في `src/routes/_app.treasury.tsx` لعرض أسماء الصناديق والبنوك والمحافظ القديمة بدقة، وإظهار `meta.counterparty`، وتنسيق `paymentMethod` عبر `paymentMethodLabel` بدل العرض الخام، ومطابقة أيقونة البطاقة لنوع الوعاء (`bank` / `wallet` / `cashbox`).
2. **إصلاح `PaymentMethodSelect` (`src/components/ui/payment-method/payment-method-select.tsx`):**
   - تصحيح أولوية الاختيار في `accountFor`: أولوية اختيار المستخدم (`bySettlement`) قبل الإعداد الافتراضي (`byConfigured`) ثم الافتراضي العام.
   - إضافة مبدّل وعاء مدمج (`<select>`) داخل صف التسوية عند وجود أكثر من صندوق أو بنك أو محفظة (`hasMultipleVessels`) لتسهيل اختيار الحساب الوجهة في جميع الشاشات (POS، المبيعات، المشتريات، المصروفات، التحصيل، سندات الصرف).
3. **إصلاح النصوص الصلبة والتسميات في الإعدادات والمصروفات والكتالوج المركزي:**
   - `src/lib/payments/payment-methods.ts`: إضافة `defaultBankAccount` («الحساب البنكي الرئيسي») و`defaultWallet` («المحفظة الإلكترونية الرئيسية») والدالة المركزية `defaultVesselLabel`.
   - `src/components/settings/sections/payment-methods-section.tsx`: تصحيح اسم التبويب من «الحسابات الافتراضية» إلى **«الحسابات البنكية والمحافظ»** (`Bank Accounts & Wallets`) لمواءمته مع «الصناديق والخزائن».
   - `src/components/settings/sections/bank-accounts-management.tsx`: تحديث نصوص الشريط المساعد والقيم المبدئية لتعكس الحيادية المحاسبية.
   - `src/components/expenses/expense-create-page.tsx`: استبدال النصوص اليدوية الصلبة بـ `paymentMethodLabel(...)` لاجتياز فحص `verify:payments`.
4. **توحيد السندات وسجلات المبيعات والمشتريات:**
   - `src/routes/_app.payment-vouchers.tsx`: إصلاح أخطاء النسخ واللصق عبر `resolveVoucherVessel`، وتحديث `handleCreateVoucher` ليقرأ الوعاء الفعلي المختار من `settlement`، وتوحيد الاسم الاحتياطي عبر `defaultVesselLabel`.
   - `src/routes/_app.treasury.vouchers.tsx`: تهيئة الأوعية الافتراضية من `defaultCashbox` / `defaultBank` / `defaultWallet` بدل `[0]`, وتصحيح التسمية الاحتياطية للمحافظ الإلكترونية والبنوك في الجدول وقالب الطباعة.
   - `src/routes/_app.sales.tsx` و`src/routes/_app.purchases.tsx` و`src/components/vortex-ui/finance/vortex-invoice-details-sheet.tsx`: جلب `cashbox_id` و`bank_account_id` وعرض اسم وعاء التسوية في الجدول والبطاقات وقائمة الصفوف ونافذة التفاصيل.
5. **نتائج فحص المرحلة 3:**
   - `npm run verify:payments`: اجتياز كامل (`check-payment-unification: OK — 356 ملفًا بلا مخالفات` + `payment-methods` + `payment-rules`).
   - `npm run test:statements`: اجتياز **81/81** اختبار وحدة لمحرك الكشوفات.
   - `npx eslint` على جميع ملفات المرحلة 3 المعدّلة: **0 أخطاء**.
