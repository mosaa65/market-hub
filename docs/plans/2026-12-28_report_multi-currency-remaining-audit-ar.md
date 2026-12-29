تم إنشاء الفرع الجديد **`audit/currency-remaining-items`** من أحدث نسخة لـ `main` عند الالتزام **`b37ce31`** (داخل `/market-hub-currency-audit`)، ومراجعة كل خطط العملات في المشروع مع تدقيق الكود الفعلي في الخادم وقاعدة البيانات والواجهات والتقارير والطباعة (بدون تعديل أي كود إنتاجي).

---

## 1. الملخص التنفيذي

النظام قطع شوطاً كبيراً في دعم تعدد العملات (تم دمج بنود أساسية مثل **2.6 تكاليف المشتريات الإضافية بعملة مستقلة**، و**2.9 حارس الوعاء للدفع المباشر في إنشاء المشتريات والمبيعات**، و**Y9 عمولات التحويل**، و**Y10/Y11 إدارة الأوعية وأرصدتها**، و**شاشة إعادة التقييم `/fx-revaluation`**، و**أعمدة `money_pair` في سجلّي المبيعات والمشتريات**).

لكن **النظام ليس جاهزاً للإطلاق الكامل على تعدد العملات بعد**؛ إذ ما زالت هناك **أخطاء حرجة وعالية** قد تُسقط عمليات إنتاجية أو تُشوّه الأرصدة المحاسبية، بالإضافة إلى وحدات غير مغطاة وسكربتات تصحيح تاريخي معطَّلة.

| مستوى الخطورة | العدد | أبرز الأثر |
|---|---|---|
| 🔴 حرجة | **4** | عطل كامل في اعتماد جلسات الكاشير، عطل في أداة التصحيح التاريخي C2، تضاعف أرباح/خسائر إعادة التقييم عند تكرارها، وتجاهل سعر الصرف للدفع المباشر في المشتريات |
| 🟠 عالية | **7** | قيد قاعدة بيانات يعطّل الصرافة داخل الوعاء، مسحوبات المالك والـ HR والطحن والإنتاج والمصروفات (عند الإنشاء) بلا تعدد عملات، `lineConsistencyMode` ما زال `warn`، وحارس الدفع المباشر مفقود في تعديل المبيعات |
| 🟡 متوسطة | **8** | أخطاء تقريب `oldRate` لمنزلتين، صمت عند غياب السعر في المعاينة، ثغرات في migration السلامة `000039`، `createRate` مغلق أمام المحاسب، `money()` بلا عملة في واجهات ورسائل وطباعة حرارية، وفجوات عقد `E4` |
| 🔵 منخفضة / تشغيلية | **4** | قيم `YER` افتراضية متبقية، تعليقات/سياسات متعارضة في العزل، غياب مسارات CI (`.github/workflows` غير موجود)، وسكربتات `M0/M6/M8` بانتظار التنفيذ الحي |

---

## 2. الأخطاء والمخاطر المتبقية في الكود (مرتبة حسب الخطورة)

### 🔴 أخطاء حرجة (Critical)

| # | المشكلة | الموقع الدقيق | الأثر المالي / التشغيلي (مثال) |
|---|---|---|---|
| **C-1** | **اعتماد جلسة الكاشير (`M7`) مكسور محاسبياً وبالكامل للعملات الأجنبية** | `backend/src/modules/cashier/services/cashier.service.ts:228-249` + `supabase/seeds/01_system/03_chart_of_accounts.sql` | 1) يرحّل العجز إلى الحساب **`1212` غير الموجود أصلاً** في شجرة الحسابات. 2) يرحّل الفائض إلى **`4912`** وهو حساب *إيرادات جزاءات وخصومات* وليس فائض صندوق. 3) يثبّت **`1101`** بدل حساب الوعاء المستقل. 4) يستخدم `Math.abs(variance)` **بلا تحويل صرف** (عجز **100 USD** يُرحَّل كـ **100 YER**!) ولا يمرّر `currency_code` / `exchange_rate` / `original_*`. |
| **C-2** | **أداة التصحيح التاريخي `M8` (الخدمة والسكربت) تفشل بـ SQL Error** | `backend/src/modules/finance-maintenance/services/finance-maintenance.service.ts:50,99` + `docs/operations/m8-c2-c1-correction-preview.sql:15` | جدول `public.journal_lines` لا يحتوي عمود `account_code` أصلاً (يرتبط عبر `account_id`). كلا الاستعلامين يطلب `jl.account_code` ⇒ خطأ `column jl.account_code does not exist`. كما أن `postC2Corrections` لا يغطي إلا `sales_invoice`، ولا يمنع التكرار لنفس القيد، ولا يتحقق من توازن سطور التصحيح، ولا ينقل `partner_type/partner_id` أو حقول العملة. |
| **C-3** | **إعادة التقييم (`FX Revaluation`) تضاعف الفرق وتثق بمدخلات العميل** | `backend/src/modules/currency/services/fx.service.ts:196-205, 301-482` | 1) `postRevaluation` يرحّل قيد التعديل بالعملة الأساسية (بلا `currency_code` أجنبي)، بينما `previewRevaluation` يفلتر `jl.currency_code <> baseCurrency` ⇒ **المرة القادمة يتجاهل التعديل السابق ويعيد حساب وترحيل نفس الربح/الخسارة غير المحققة من جديد!** 2) لا يوجد منع تكرار لنفس التاريخ/الفترة. 3) لا توجد دالة عكس (`reverseRevaluation`). 4) `postRevaluation` يأخذ `foreign_balance`, `old_rate`, `new_rate` من العميل مباشرة بدل إعادة حسابها من القاعدة. |
| **C-4** | **دفع مباشر بعملة ثالثة في المشتريات يسقط بصمت إلى سعر `1`** | `backend/src/modules/purchasing/services/purchasing.service.ts:392-398` | إذا كانت فاتورة الشراء بالعملة الأساسية (`YER`) أو بعملة أجنبية، وتم الدفع المباشر بعملة ثالثة (مثل `USD`) بدون تمرير `paymentExchangeRate` صريح، فإن الكود يعيد `1` بصمت: `directPaymentCurrency === baseCurrency ? 1 : 1` ⇒ تسجيل دفعة **100 USD** بقيمة **100 YER**! |

---

### 🟠 أخطاء وفجوات عالية الخطورة (High)

| # | المشكلة | الموقع الدقيق | التفاصيل والأثر |
|---|---|---|---|
| **H-1** | **قيد قاعدة البيانات يمنع الصرافة داخل نفس الوعاء (`Y2`)** | `supabase/migrations/20261220000001_treasury_transfers.sql:84-88` + `backend/src/modules/treasury/services/treasury.service.ts:2195-2199` | الكود الخلفي جاهز، لكن القيد `treasury_transfers_distinct_vessels` ما زال يرفض `from_cashbox_id = to_cashbox_id` حتى عند اختلاف `from_currency_code <> to_currency_code`. |
| **H-2** | **وضع اتساق سطور القيود (`Y3`) ما زال `warn` افتراضياً** | `backend/src/modules/accounting/services/accounting.service.ts:527-531` | أي قيد مخالف لمعادلة `original × rate = base` أو عملة أجنبية بسعر `1` **يُرحَّل فعلياً** ولا يُكتفى إلا بتسجيل تحذير في `audit_logs`. |
| **H-3** | **إنشاء المصروف لا يدعم العملة الأجنبية (الدفع فقط)** | `backend/src/modules/expenses/services/expenses.service.ts:102-205` مقابل `677-696` | لا يمكن تسجيل فاتورة/استحقاق مصروف بعملة أجنبية (مثل شحن أو إيجار بـ `USD` آجل). الدعم الحالي يقتصر على `recordExpensePayment`، كما أن السطر `690` يستخدم `round2` بدل `roundMoney` والسطر `739` يكتب المبلغ في سجل التدقيق بلا رمز عملة. |
| **H-4** | **تعديل فاتورة المبيعات يلتف حول حارس الدفع المباشر** | `backend/src/modules/sales/services/sales.service.ts:1323-1325` | في الإنشاء (`323-335`) يُرفض الدفع المباشر بلا `paymentCurrencyCode` ويُفحص تطابق عملة الوعاء. لكن في التعديل (`1325`) يُمرَّر `tenderSplits` فقط، ما يسمح بتجاوز الحارس للدفع المباشر! |
| **H-5** | **مسحوبات المالك (`owner_drawings`) أساسية فقط** | `supabase/migrations/20261227000001_owner_drawings.sql` + `backend/src/modules/treasury/services/owner-drawings.service.ts:183-197` | الجدول بلا أعمدة عملة، والخدمة ترفض صراحةً أي حساب بنكي/محفظة بعملة غير الأساسية. |
| **H-6** | **وحدات تشغيلية رئيسية ما زالت بلا تعدد عملات (`2.4`)** | `backend/src/modules/hr/` · `milling/` · `production/` | • **HR والرواتب**: `employee.dto.ts:74` و`payroll.service.ts:178` يرتدّان إلى `"YER"`، ولا يوجد أي `currency_code` / `exchange_rate` في `payroll-posting.service.ts`.<br>• **الطحن (`milling`)**: صفر دعم للعملات.<br>• **الإنتاج (`production`)**: صفر دعم للعملات في منطق التشغيل (فقط fallback `"YER"` في `production.repository.ts:53`).<br>• **الأصول الثابتة / العهد**: لا توجد وحدة backend مستقلة لها. |
| **H-7** | **الأرصدة الافتتاحية (`M4`): ثغرة عند غياب معرّف الوعاء وسعر الصرف** | `backend/src/modules/stock/services/opening-balance-lines.ts:162, 182-183` | 1) الشرط `isCashLine = (section === "CASH" || section === "BANK") && (cashboxId || bankAccountId)` يتجاوز فرض العملة إذا أُرسل سطر `CASH`/`BANK` بلا `cashboxId`/`bankAccountId`. 2) إذا أُرسلت عملة أجنبية بلا `exchange_rate` فإن السطر `183` يفترض `1` بصمت! |

---

### 🟡 أخطاء وفجوات متوسطة (Medium)

| # | المشكلة | الموقع الدقيق | التفاصيل |
|---|---|---|---|
| **M-1** | **تقريب `oldRate` لمنزلتين عشريتين في إعادة التقييم وتجاهل الأسعار المفقودة بصمت** | `backend/src/modules/currency/services/fx.service.ts:235, 247-249` | `round2(baseBalance / foreignBalance)` يدمر دقة أسعار مثل `0.00187` أو `535.125`. والـ `catch { continue; }` يخفي العملات التي لا يوجد لها سعر فعّال في المعاينة بدل إظهار تحذير. |
| **M-2** | **ثغرات في migration السلامة `M1` (`000039`) وقائمة حركات الأوعية** | `supabase/migrations/20261231000039_currency_safety_hardening.sql:33-39, 103-140, 177, 195, 213-216` + `treasury-vessels.service.ts:68-90` | • `landed_cost_items` **غائب** من trigger منع تغيير عملة/حساب الوعاء ومن `CASHBOX_MOVES`/`BANK_MOVES` (يمكن تغيير عملة وعاء استُخدم في تكلفة وصول!).<br>• قوائم الـ FK والـ `NOT NULL` تغفل جداول مثل `landed_cost_items`, `sales_invoices`, `purchase_invoices`, `sales_returns`, `purchase_returns`, `journal_lines`, `expense_entries`.<br>• مطابقة `conname LIKE '%cashbox%'` / `'%bank%'` هشة وقد تترك قيوداً على `SET NULL`. |
| **M-3** | **المحاسب ممنوع من إضافة أسعار الصرف (`1.6`)** | `backend/src/modules/currency/services/currency.service.ts:49, 209` | الدالة `assertAccountantOrAdmin` معرّفة **وغير مستدعاة**. `createRate` يستدعي `assertAdmin` فقط. كما لا يوجد قيد لتواريخ المستقبل. |
| **M-4** | **الطباعة الحرارية والرسائل وشاشات الفواتير تعرض عملة خاطئة أو بلا عملة** | `src/lib/printing/thermal-escpos.ts:218` · `src/lib/communication/message-formatter.ts:334` · `src/routes/_app.purchases.tsx:1040,1552,1800` · `src/routes/_app.sales.tsx:1586,2110,2340` | • الطباعة الحرارية تطبع دفعات الـ `split` بعملة المستند لا `p.currencyCode`.<br>• `message-formatter.ts:334` ما زال يستدعي `money(parsed)` بلا عملة.<br>• صفحات المشتريات والمبيعات تستدعي `money(originalTotal)` بلا تمرير عملة الفاتورة. |
| **M-5** | **فجوة عقد `E4` واستمرار الكتابة/القراءة المباشرة من Supabase للأوعية** | `src/hooks/use-cashboxes.ts:29,88` · `src/hooks/use-company-bank-accounts.ts:29,100` · `backend/src/modules/treasury/services/treasury-vessels.service.ts:195,212` | نقاط `treasury/vessels/*` لا ترجع ولا تحفظ العملة المقترحة للصندوق (`currency_code`) ولا `brand_key` للمحافظ/البنوك ولا تفلتر بـ `branchId`، فتضطر الواجهة لتحديثها مباشرةً من المتصفح خارج الخادم. |
| **M-6** | **تعطيل وعاء مشترك الحساب يتجاوز فحص الرصيد غير الصفري** | `backend/src/modules/treasury/services/treasury-vessels.service.ts:486-504` | إذا كان `shared === true` يُتخطّى التحقق من الرصيد. كما يُفحص `original_debit - original_credit` دون `debit - credit`. |
| **M-7** | **تجزئة `splitAmountAndCurrency` محدودة برموز قليلة** | `src/lib/format.ts:172` | التعبير النمطي يطابق `ر.ي|YER|USD|\$|ريال|SAR|EUR` فقط — لا يطابق عملات أخرى مثل `AED`, `KWD`, `QAR`, `OMR`, `EGP`, `GBP`. |
| **M-8** | **التدوير (`round2`) لا يزال مستخدماً بكثرة بدل `roundMoney`** | `expenses.service.ts`, `purchasing.service.ts`, `sales.service.ts`, `hr/domain/*` | لا يحترم اختلاف المنازل العشرية بين العملات (`decimal_places` مثل 0 للعملات الصحيحة أو 3 للـ `KWD`/`OMR`/`BHD`). |

---

### 🔵 ملاحظات منخفضة وتشغيلية (Low / Ops)

- **قيم `YER` افتراضية متبقية**: في `fx.service.ts:176`, `production.repository.ts:53`, `sales.service.ts:197,1691`, `purchasing.service.ts:286,1539`, `hr/dto/employee.dto.ts:74`, `hr/services/payroll.service.ts:178` وفي واجهات متعددة.
- **تناقض تعليق العزل في `currency.service.ts:319-321`**: التعليق يذكر السماح بالبحث المشترك في `cross` عند وضع `ISOLATED` بينما الكود يمنعه (`crossIsolated = true`).
- **غياب مسارات CI**: مجلد `.github/workflows/` غير موجود إطلاقاً، لذا لا توجد اختبارات عملات/ترحيلات تلقائية عند فتح PR.
- **حقل `currency=""` فارغ في لوحة التحكم (`src/routes/_app.dashboard.tsx:376,391,405,425`)**: لا توجد بطاقة ملخص لأرصدة العملات الأجنبية على لوحة التحكم.
- **سكربتات تشغيلية لم تُنفَّذ/غير مكتملة**:
  - `docs/operations/m0-currency-health-check.sql` (فحص حي قراءة فقط يجب تشغيله على الإنتاج).
  - `docs/operations/m6-reclassify-vessel-balances.sql:73-76` (يُدرج رأس قيد فقط بلا سطور، ويطلب إتمامه من `finance-maintenance`).
  - `docs/operations/m8-c2-c1-correction-preview.sql:15` (مكسور بسبب `jl.account_code` كما في `C-2`).

---

## 3. مصفوفة حالة الخطط الموجودة في المشروع

| الخطة / البند | الحالة الحالية في `main` (`b37ce31`) | ما تبقى |
|---|---|---|
| **خطة `2026-12-22` — بند 1.6 (صلاحية المحاسب لإضافة أسعار الصرف)** | ❌ غير مكتمل | ربط `createRate` بـ `assertAccountantOrAdmin` + حارس تواريخ المستقبل |
| **خطة `2026-12-22` — بند 2.4 (الرواتب/الطحن/الإنتاج/الأصول)** | ❌ غير مكتمل | تصميم وتنفيذ تعدد العملات في HR وMilling وProduction وOwner Drawings |
| **خطة `2026-12-22` — بند 2.6 (تكاليف وصول بعملة مستقلة)** | ✅ مدمج (`000034` + `resolveInlineLandedCostItems`) | إضافة `landed_cost_items` لـ trigger حماية الأوعية + استبدال `round2` بـ `roundMoney` |
| **خطة `2026-12-22` — بند 2.7 (تنسيق الرسائل والطباعة)** | 🟡 جزئي | إصلاح `message-formatter.ts:334`، و`thermal-escpos.ts:218`، و`money(originalTotal)` في المبيعات والمشتريات |
| **خطة `2026-12-22` — بند 2.9 (حارس الوعاء للدفع المباشر)** | 🟡 جزئي | مدمج في إنشاء المبيعات والمشتريات؛ **ناقص** في تعديل المبيعات (`1325`) وسعر الصرف المباشر في المشتريات (`392-398`) |
| **خطة `2026-12-24` — `Y2` (الصرافة داخل الوعاء نفسه)** | 🟡 خادم جاهز / DB ناقص | تحديث قيد `treasury_transfers_distinct_vessels` |
| **خطة `2026-12-24` — `Y3` (رفض القيود غير المتسقة)** | 🟡 `warn` فقط | مراجعة السجلات في الإنتاج ثم تحويل الافتراضي إلى `reject` |
| **خطة `2026-12-24` — `Y9` (عمولات التحويل)** | ✅ مدمج | متابعة اختبار الطرف الثالث وسعر الصرف لعملة ثالثة على Postgres حقيقي |
| **خطة `2026-12-24` — `Y10`/`Y11` (إدارة الأوعية وأرصدتها)** | 🟡 جزئي | إضافة `currency_code` (المقترحة) و`brand_key` وفلتر `branchId` وإزالة تحديثات Supabase المباشرة (`E4`) |
| **خطة `2026-12-24` — `M1` (`000039` migration السلامة)** | 🟡 ناقص | تغطية `landed_cost_items` وبقية الجداول وإصلاح مطابقة أسماء الـ FK |
| **خطة `2026-12-24` — `M4` (الأرصدة الافتتاحية)** | 🟡 ناقص | إغلاق ثغرة `CASH`/`BANK` بلا معرّف وعاء وثغرة `exchange_rate ?? 1` |
| **خطة `2026-12-24` — `M6` (إعادة تصنيف أرصدة الأوعية)** | ❌ سكربت غير مكتمل | استكمال بناء السطور عبر `finance-maintenance` وربطها بمطابقة كل المصادر |
| **خطة `2026-12-24` — `M7` (اعتماد جلسات الكاشير)** | ❌ مكسور (`C-1`) | استبدال `1212`/`4912`/`1101` وإضافة تحويل الصرف وحقول العملة |
| **خطة `2026-12-24` — `M8` (التصحيح التاريخي C1/C2)** | ❌ مكسور (`C-2`) | إصلاح `jl.account_code` (join بـ `accounts`) + تغطية كل المستندات + منع التكرار + التوازن + `partner_id` |
| **خطة `2026-12-25` — `D10` (التقارير الجديدة والعملات)** | ✅ `money_pair` مضبوط بلا `aggregate: "sum"` على `original_total` في السجلّين | مراجعة بقية تقارير الخطة والتأكد من عدم جمع عملات مختلطة ووجود فلتر `currency_code` |
| **خطة `2026-12-24` — `E4` (قراءة وكتابة الأوعية عبر الخادم)** | 🟡 جزئي | نقل القراءة وحفظ `currency_code`/`brand_key` إلى `treasury/vessels/*` |

---

## 4. خطة الصيانة والإصلاح الكاملة (مرتبة بالأولوية)

### المرحلة 0 — إيقاف النزيف والأخطاء الحرجة (PR-1 و PR-2)
1. **إصلاح `M7` (اعتماد جلسة الكاشير)**:
   - إضافة حسابي *عجز الصندوق* (مصروف) و*فائض الصندوق* (إيراد) في شجرة الحسابات بدلاً من `1212` غير الموجود و`4912`.
   - حلّ حساب الوعاء الفعلي للجلسة بدل `1101`.
   - تمرير عملة الوعاء وسعر الصرف الفعّال وتحويل الفرق إلى الأساسية وتوسيم `original_debit/credit`.
2. **إصلاح `C-4` (سعر الدفع المباشر الثالث في المشتريات) و `H-4` (حارس تعديل المبيعات)**:
   - في `purchasing.service.ts:392-398`: استدعاء `currencyService.resolveRateInner` عند اختلاف عملة الدفع المباشر عن الأساسي والفاتورة (أو الرفض إن لم يوجد سعر) بدلاً من `1`.
   - في `sales.service.ts:1325`: بناء `recordedTenderSplits` للدفع المباشر في التعديل وتطبيق نفس فحص `assertTenderCurrencyPresent` و`assertTenderVesselCurrency`.
3. **إصلاح `C-3` و `M-1` (إعادة التقييم FX Revaluation)**:
   - تضمين قيود التعديل السابقة (أو حفظ عمود/رابط `currency_code` مرجعي على سطور إعادة التقييم) في حساب `base_balance` داخل `previewRevaluation` حتى لا يُعاد ترحيل نفس الفرق.
   - إعادة حساب الأرصدة والأسعار خادمياً داخل `postRevaluation` بدل الوثوق بمدخلات العميل.
   - إضافة منع تكرار لنفس التاريخ/الفترة + دالة `reverseRevaluation`.
   - إزالة `round2` من حساب `oldRate` وإظهار تحذير بالعملات التي بلا سعر فعّال.
4. **إصلاح `C-2` (`finance-maintenance` + سكربت `m8`)**:
   - ربط `journal_lines` بـ `accounts` لقراءة `a.code` بدل `jl.account_code`.
   - توسيع النطاق ليشمل المرتجعات والمشتريات والدفعات، وإضافة منع التكرار، والتحقق من توازن قيد التصحيح، وحفظ `partner_type/partner_id` وحقول العملة.

### المرحلة 1 — استكمال عقود قاعدة البيانات والأوعية (PR-3)
1. **تفعيل `Y2`**: Migration يحدّث `treasury_transfers_distinct_vessels` ليسمح بنفس الصندوق عند اختلاف `from_currency_code <> to_currency_code`.
2. **تقوية `M1` (`000040_currency_safety_followup.sql`)**:
   - إضافة `landed_cost_items` إلى `tg_vessels_immutable_currency_account` وإلى `CASHBOX_MOVES`/`BANK_MOVES`.
   - استبدال مطابقة `conname LIKE` باستعلام صريح عبر `pg_constraint` + `pg_attribute` لضمان تحويل كل قيود الأوعية إلى `ON DELETE RESTRICT`.
   - تغطية FK و`NOT NULL` على الجداول المتبقية بعد التحقق عبر `M0`.
3. **إغلاق فجوة `E4` + `M-6`**:
   - إضافة `currency_code` المقترحة للصناديق و`brand_key` للبنوك والمحافظ وفلتر `branchId` في `treasury/vessels/*`.
   - إزالة `saveSuggestedCurrency` و`saveBrandKey` ونقل القراءة في `use-cashboxes.ts` و`use-company-bank-accounts.ts` إلى الخادم.
   - منع تعطيل الوعاء مشترك الحساب إلا بعد توضيح/تصفية رصيده أو التحقق على مستوى `debit - credit` أيضاً.
4. **إصلاح `M-3` و `H-7`**:
   - ربط `createRate` بـ `assertAccountantOrAdmin` + سياسة تواريخ المستقبل + تصحيح تعليق العزل في `currency.service.ts:319`.
   - سد ثغرة `opening-balance-lines.ts`: رفض `CASH`/`BANK` بلا عملة حتى عند غياب معرّف الوعاء، ورفض العملة الأجنبية بلا `exchange_rate > 0`.

### المرحلة 2 — إكمال الوحدات غير المغطاة (PR-4 و PR-5)
1. **المصروفات (`H-3`)**: إضافة عملة وسعر صرف عند إنشاء وترحيل المصروف (واستبدال `round2` بـ `roundMoney` ومعالجة فروقات الصرف عند سداد مصروف آجل بعملة أجنبية).
2. **مسحوبات المالك (`H-5`)**: Migration يضيف `currency_code`, `exchange_rate`, `original_amount` على `owner_drawings` وتحديث `owner-drawings.service.ts` لدعم الصرف من الحسابات الأجنبية.
3. **الرواتب (`H-6` — HR) والطحن (`milling`) والإنتاج (`production`)**:
   - تحديد سياسة العملة لكل وحدة (موظف بعملة مختلفة عن الأساسية، أو تشغيلات بالأساسي مع دعم الدفع بعملة أجنبية)، وتنفيذ حقول العملة وسعر الصرف المجمّد في الجداول والترحيل.

### المرحلة 3 — تنظيف الواجهات والطباعة والتقارير (PR-6)
1. تمرير عملة الفاتورة لـ `money(...)` في `_app.purchases.tsx` و`_app.sales.tsx`.
2. تمرير `p.currencyCode` لسطور الـ split في `thermal-escpos.ts:218`، وتمرير العملة في `message-formatter.ts:334`.
3. توسيع `splitAmountAndCurrency` في `src/lib/format.ts:172` ليتعرف على رموز العملات ديناميكياً من جدول `currencies` بدل القائمة الثابتة.
4. تعميم `roundMoney` (حسب `decimal_places` من جدول العملات) بدل `round2` الثابت في حسابات المبيعات والمشتريات والمصروفات والرواتب.
5. إزالة القيم الافتراضية الثابتة `"YER"` في الخادم والواجهة وتوحيد القراءة من `company_settings.currency`.
6. إضافة بطاقة ملخص أرصدة العملات الأجنبية في لوحة التحكم وتحديث شاشة `/fx-revaluation` بزر العكس وعرض العملات ذات السعر المفقود.

### المرحلة 4 — المعالجة التشغيلية والإطلاق الآمن (Go-Live)
1. تشغيل **`docs/operations/m0-currency-health-check.sql`** على قاعدة الإنتاج وتوثيق الأعداد الفعلية لكل فحص (1–9).
2. تنفيذ **تصحيح `M8`** (بعد إصلاح `C-2`) و**إعادة تصنيف `M6`** (بعد استكمال بناء السطور في `finance-maintenance`) في الفترة المفتوحة الحالية بعد معاينة وموافقة محاسبية.
3. إنشاء **workflow CI** في `.github/workflows/` يشغّل اختبارات العملات والترحيلات واختبار رحلات `e2e` على Postgres حقيقي.
4. بعد أسبوع من مراقبة `audit_logs` لـ `accounting.journal.line_currency_inconsistent` بصفر مخالفات غير مقصودة: تحويل `ACCOUNTING_LINE_CONSISTENCY_MODE` (`Y3`) افتراضياً إلى **`reject`**.

### معايير القبول النهائية قبل الإطلاق
- نجاح اعتماد جلسة كاشير بعجز وفائض بالأساسي والأجنبي وتوازن القيد بالحسابات الصحيحة.
- نجاح إعادة التقييم مرتين متتاليتين لنفس التاريخ والأسعار بإنتاج فرق **صفر** في المرة الثانية.
- نجاح الصرافة داخل الوعاء نفسه (`Y2`) ومع عمولة بعملة ثالثة (`Y9`).
- نجاح `M8` و`M6` على قاعدة Staging حقيقية بلا أخطاء SQL ومطابقة أرصدة الأوعية مع `Y11` وميزان المراجعة.
- صفر استدعاءات `money()` بلا عملة في الفواتير والطباعة والرسائل، وصفر `round2` في مسارات العملات.
