# تقرير التحليل والتدقيق الشامل لمنظومة المخزون (قواعد البيانات، العمليات، الحسابات، والمنطق)

**المشروع:** Market Hub ERP  
**تاريخ التحليل:** 17 نوفمبر 2026  
**نطاق المراجعة:** طبقة قاعدة البيانات (PostgreSQL/Supabase)، محرك المخزون (TypeScript Domain Engine)، حسابات التكلفة والمتوسط المرجح، دورات العمليات (المبيعات، المشتريات، المرتجعات، التصنيع، التسويات الجردية، التحويلات، العهدة)، تتبع الدفعات (Batches/Lots)، وسياسات البيع بالسالب والواجهات الأمامية.

---

## فهرس التقرير

1. [الملخص التنفيذي والهيكل المعماري](#1-الملخص-التنفيذي-والهيكل-المعماري)
2. [مخطط قاعدة البيانات وجداول المخزون (Database Schema)](#2-مخطط-قاعدة-البيانات-وجداول-المخزون-database-schema)
3. [محرك المخزون الأساسي وحسابات التكلفة (Stock Engine & Costing Logic)](#3-محرك-المخزون-الأساسي-وحسابات-التكلفة-stock-engine--costing-logic)
4. [مراجعة تدفقات العمليات ودورات المستندات](#4-مراجعة-تدفقات-العمليات-ودورات-المستندات)
   - 4.1. [دورة المبيعات وصرف المخزون وتكلفة البضاعة المباعة (COGS)](#41-دورة-المبيعات-وصرف-المخزون-وتكلفة-البضاعة-المباعة-cogs)
   - 4.2. [دورة مرتجع المبيعات](#42-دورة-مرتجع-المبيعات)
   - 4.3. [دورة المشتريات والتوريد المخزني](#43-دورة-المشتريات-والتوريد-المخزني)
   - 4.4. [دورة مرتجع المشتريات](#44-دورة-مرتجع-المشتريات)
   - 4.5. [دورة التصنيع وأوامر الإنتاج (Production & Milling)](#45-دورة-التصنيع-وأوامر-الإنتاج-production--milling)
   - 4.6. [دورة التحويلات المخزنية بين المستودعات](#46-دورة-التحويلات-المخزنية-بين-المستودعات)
   - 4.7. [دورة التسويات الجردية وفروقات الجرد (Stock Adjustments)](#47-دورة-التسويات-الجردية-وفروقات-الجرد-stock-adjustments)
   - 4.8. [مخزون الأمانات والعهدة للعملاء (Customer-Owned Stock)](#48-مخزون-الأمانات-والعهدة-للعملاء-customer-owned-stock)
5. [منظومة الدفعات وتواريخ الصلاحية (Batches & Lots System)](#5-منظومة-الدفعات-وتواريخ-الصلاحية-batches--lots-system)
6. [سياسة البيع بالسالب: آلية العمل والآثار الجانبية](#6-سياسة-البيع-بالسالب-آلية-العمل-والآثار-الجانبية)
7. [واجهات المستخدم والتقارير وتجربة الاستخدام](#7-واجهات-المستخدم-والتقارير-وتجربة-الاستخدام)
8. [سجل المشاكل والثغرات المكتشفة (Defects & Risks Log)](#8-سجل-المشاكل-والثغرات-المكتشفة-defects--risks-log)
9. [خطة التوصيات والإصلاحات المقترحة (Actionable Plan)](#9-خطة-التوصيات-والإصلاحات-المقترحة-actionable-plan)

---

## 1. الملخص التنفيذي والهيكل المعماري

تمت مراجعة المنظومة المخزنية في نظام Market Hub عبر تتبع الكود المصدري في الطبقات الثلاث:
1. **قاعدة البيانات (PostgreSQL Schemas & Constraints & Views):** ملفات `supabase/migrations/` (خصوصاً [005_products_and_inventory.sql](file:///h:/em/market-hub/supabase/migrations/005_products_and_inventory.sql)، [006_stock_movements_and_costing.sql](file:///h:/em/market-hub/supabase/migrations/006_stock_movements_and_costing.sql)، [007_sales_and_collections.sql](file:///h:/em/market-hub/supabase/migrations/007_sales_and_collections.sql)، [008_purchasing_and_returns.sql](file:///h:/em/market-hub/supabase/migrations/008_purchasing_and_returns.sql)، و [017_backend_rpc_surface.sql](file:///h:/em/market-hub/supabase/migrations/017_backend_rpc_surface.sql)).
2. **محرك الأعمال والمنطق (Node.js/TypeScript Domain Layer):** تم نقل منطق الدوال الأساسية (`post_stock_delta`, `apply_cost_movement`, `post_sales_invoice_cogs`, `post_stock_adjustment`) من دوال PL/pgSQL إلى دوال TypeScript تنفيذية متكاملة تحت [src/server/domains/stock/](file:///h:/em/market-hub/src/server/domains/stock/)، [src/server/domains/inventory/](file:///h:/em/market-hub/src/server/domains/inventory/)، [src/server/domains/sales/](file:///h:/em/market-hub/src/server/domains/sales/)، و [src/server/domains/production/](file:///h:/em/market-hub/src/server/domains/production/).
3. **طبقة الواجهة والعميل (React / TanStack Router & Query):** شاشات المخزون والتسويات والجرد والدفعات في [src/routes/_app.inventory.tsx](file:///h:/em/market-hub/src/routes/_app.inventory.tsx) و [src/components/stock/settlement-wizard-sheet.tsx](file:///h:/em/market-hub/src/components/stock/settlement-wizard-sheet.tsx).

### الخلاصة العامة:
- النظام يمتلك معمارية قوية ومنضبطة لحركات المخزون، بحيث لا يمكن إجراء حركة مخزنية إلا عبر المعاملات المالية والمستندية المعتمدة، مع حراسة مشددة تمنع إدخال أي حركة في جدول `stock_movements` إلا بتفعيل متغير جلسة المحرك `app.stock_engine = 'on'`.
- تم تحرير النظام بنجاح من الاعتماد على إعدادات المتصفح المحلية (`localStorage`) في سياسة البيع بالسالب وجعلها مركزية في `company_settings.allow_negative_sales`.
- توجد عدة ثغرات محاسبية ومنطقية حرجة تم رصدها بدقة، أبرزها:
  1. **تعارض فهرس القيد الفريد على جدول `inventory`** يهدد فشل تخزين بضاعة الأمانات لعدة عملاء في مستودع واحد.
  2. **ظاهرة القيمة المتبقية الوهمية (Phantom Residual Valuation)** في طبقة التكلفة `item_cost_layers` عند بيع بضاعة بالسالب ثم توريدها وتصفير الرصيد.
  3. **عدم تسوية دفعة العجز `__NEGATIVE_SALE__` آلياً** عند ورود فواتير شراء لاحقة، مما يُبقي دفعة عجز سالبة دائمة في السجلات رغم إيجابية الرصيد الكلي.
  4. **خطر فشل ترحيل فواتير المبيعات بالكامل** بسبب حساسية فحص اتزان قيد COGS عند حدوث فروقات تقريب بالهللات بين فئات الأصناف.

---

## 2. مخطط قاعدة البيانات وجداول المخزون (Database Schema)

تتوزع بيانات المخزون على الجداول والمشاهد الرئيسية التالية:

### 2.1. جدول الأرصدة الحالية `public.inventory`
- **المسار:** [supabase/migrations/005_products_and_inventory.sql#L379](file:///h:/em/market-hub/supabase/migrations/005_products_and_inventory.sql#L379)
- **الأعمدة:**
  - `id uuid PRIMARY KEY`: معرّف السجل.
  - `product_id uuid NOT NULL`: معرّف الصنف.
  - `warehouse_id uuid NOT NULL`: معرّف المستودع.
  - `quantity numeric(14,3) NOT NULL DEFAULT 0`: الرصيد الفعلي الحالي مقرباً إلى 3 خانات عشرية.
  - `owner_type public.owner_type NOT NULL DEFAULT 'COMPANY'`: ملكية المخزون (`COMPANY` أو `CUSTOMER`).
  - `owner_id uuid NULL`: معرّف العميل المالك إذا كان `owner_type = 'CUSTOMER'`.
  - `updated_at timestamp with time zone NOT NULL DEFAULT now()`.
- **القيود والفهارس:**
  - `inventory_pkey`: المفتاح الأساسي.
  - `inventory_product_id_warehouse_id_key UNIQUE (product_id, warehouse_id)` *(⚠️ تعارض حرج مع تعدد الملاك)*.
  - `inventory_product_warehouse_owner_key UNIQUE (product_id, warehouse_id, owner_type, owner_id) NULLS NOT DISTINCT`.
  - **ملاحظة أمان وقواعد بيانات:** لا يوجد قيد `CHECK (quantity >= 0)` على مستوى الجدول؛ وقد تم تصميم ذلك عمداً لتمكين سياسة البيع بالسالب للمنشأة، وتُترك حراسة منع الرصيد السالب لمحرك التطبيق (`engine.ts`).

### 2.2. جدول حركات المخزون `public.stock_movements`
- **المسار:** [supabase/migrations/006_stock_movements_and_costing.sql#L701](file:///h:/em/market-hub/supabase/migrations/006_stock_movements_and_costing.sql#L701)
- **الأعمدة:**
  - `id uuid PRIMARY KEY`.
  - `product_id uuid NOT NULL`, `warehouse_id uuid NOT NULL`.
  - `movement_type public.movement_type NOT NULL`: (`purchase`, `sale`, `adjustment`, `transfer_in`, `transfer_out`, `opening`, `milling_issue`, `milling_yield`, إلخ).
  - `quantity numeric(14,3) NOT NULL`: الكمية الموقّعة (موجبة للإضافة، سالبة للصرف).
  - `unit_cost numeric(14,2)`: تكلفة الوحدة اللحظية.
  - `total_cost numeric(14,2)`: إجمالي تكلفة الحركة المحسوبة عبر محرك التقييم.
  - `movement_kind public.stock_movement_kind`: (`RECEIPT`, `ISSUE`, `ADJUSTMENT`, `OPENING`, `TRANSFER_IN`, `TRANSFER_OUT`, `PRODUCTION`).
  - `source_type text`, `source_id uuid`: المستند المصدر (مثال: `sales_invoice`, `purchase_invoice`, `stock_adjustment`, `production_order`).
  - `owner_type public.owner_type`, `owner_id uuid`.
  - `adjustment_reason text`: إلزامي عند كون نوع الحركة `adjustment` بموجب القيد `stock_movements_adjustment_reason_required`.
- **الحماية والمشغّلات:**
  - `tg_stock_movements_engine_only`: مشغّل صارم يمنع أي `INSERT` أو `UPDATE` أو `DELETE` مباشرة ما لم تكن الجلسة قد نفذت `SET LOCAL app.stock_engine = 'on'`.
  - `stock_movements_guard_company_scope`: يمنع تسجيل حركة مخزون شركة لصنف مصنف كأمانات عميل (`CUSTOMER_OWNED` أو `is_custody_item`).

### 2.3. جدول طبقات التكلفة `public.item_cost_layers`
- **المسار:** [supabase/migrations/006_stock_movements_and_costing.sql#L550](file:///h:/em/market-hub/supabase/migrations/006_stock_movements_and_costing.sql#L550)
- **الأعمدة:**
  - `product_id uuid`, `warehouse_id uuid`, `owner_type`, `owner_id`.
  - `quantity numeric(18,3)`: الكمية الحالية للطبقة.
  - `total_value numeric(18,2)`: القيمة الإجمالية للمخزون المحسوبة تراكمياً.
  - `valuation_method public.costing_method DEFAULT 'MOVING_AVERAGE'`.
  - `last_unit_cost numeric(18,4)`: تكلفة آخر حركة.
  - `updated_at`.

### 2.4. جدول حركات التكلفة للتدقيق `public.item_cost_transactions`
- **المسار:** [supabase/migrations/006_stock_movements_and_costing.sql#L568](file:///h:/em/market-hub/supabase/migrations/006_stock_movements_and_costing.sql#L568)
- يسجل تاريخ كل حركة تكلفة قبلية وبعدية: `quantity_before`, `value_before`, `quantity_after`, `value_after`, `txCost`, `direction (IN/OUT/REVALUE)`.

### 2.5. جدول الدفعات `public.product_batches`
- **المسار:** [supabase/migrations/005_products_and_inventory.sql#L480](file:///h:/em/market-hub/supabase/migrations/005_products_and_inventory.sql#L480)
- **الأعمدة:**
  - `id uuid PRIMARY KEY`, `product_id uuid`, `warehouse_id uuid`.
  - `batch_number text NOT NULL`: رقم الدفعة.
  - `expiry_date date NULL`: تاريخ انتهاء الصلاحية.
  - `quantity numeric(14,3)`: رصيد الدفعة.
  - `unit_cost numeric(14,4)`: تكلفة الدفعة.
  - `is_negative_balance boolean DEFAULT false NOT NULL`: مؤشر لدفعة العجز النظامية.
- **القيود:**
  - `product_batches_quantity_or_negative_balance CHECK (quantity >= 0 OR is_negative_balance)`.
  - قيد فريد مركب: `UNIQUE (product_id, warehouse_id, batch_number)`.

---

## 3. محرك المخزون الأساسي وحسابات التكلفة (Stock Engine & Costing Logic)

تتم كافة العمليات المخزنية الحسابية داخل الملف [src/server/domains/stock/application/engine.ts](file:///h:/em/market-hub/src/server/domains/stock/application/engine.ts) عبر دالتين مركزيتين:

```mermaid
flowchart TD
    Doc[المستند التجاري: بيع / شراء / إنتاج / تسوية] --> PostStockDelta["postStockDelta()"]
    PostStockDelta --> LockInv["قفل رصيد الصنف FOR UPDATE في inventory"]
    LockInv --> CheckNeg{"هل الرصيد بعد الحركة < 0؟"}
    CheckNeg -- نعم و البيع بالسالب غير مسموح --x Abort["رفض الحركة: Insufficient stock"]
    CheckNeg -- نعم والبيع بالسالب مسموح لمبيعات المنشأة --> UpdateInv["تحديث الرصيد في inventory"]
    CheckNeg -- لا الرصيد كافٍ --> UpdateInv
    UpdateInv --> InsertMove["إدراج الحركة في stock_movements مع app.stock_engine = on"]
    InsertMove --> ApplyCost["applyCostMovement()"]
    ApplyCost --> LockLayer["قفل طبقة التكلفة item_cost_layers"]
    LockLayer --> CalcCost["حساب القيمة والتكلفة: Moving Average"]
    CalcCost --> UpdateLayer["تحديث item_cost_layers"]
    UpdateLayer --> AuditCost["تسجيل الحركة في item_cost_transactions"]
    AuditCost --> UpdateMoveCost["تحديث total_cost في stock_movements"]
```

### 3.1. خوارزمية تحديث الرصيد (`postStockDelta`)
- **فحص الصلاحية:** يتحقق من أن المستخدم يمتلك صفة موظف `isStaff`.
- **التقريب الصارم:** يرفض أي كمية تتجاوز 3 خانات عشرية:
  $$\text{signedQty} = \text{roundN}(\text{signedQty}, 3)$$
- **طبيعة الصنف:** يتحقق من أن الصنف مادي `nature = 'GOOD'` ويتطلب تتبعاً `policy = 'TRACKED'`. الخدمات والأصناف غير المتتبعة تُرفض حركتها المخزنية.
- **الحراسة من الرصيد السالب:**
  $$\text{permittedNegativeIssue} = \text{allowNegativeSales} \land (\text{ownerType} = \text{'COMPANY'}) \land (\text{movementKind} = \text{'ISSUE'}) \land (\text{sourceType} = \text{'sales_invoice'})$$
  إذا كان $\text{after} < 0$ ولم يكن الاستثناء محققاً، يُرمى خطأ فوري برفض الحركة:
  `Insufficient stock for item ... in warehouse ...: available X, requested Y`.

### 3.2. خوارزمية تقييم التكلفة والمتوسط المرجح (`applyCostMovement`)
تعتمد المنشأة طريقة المتوسط المتحرك المرجح (`MOVING_AVERAGE`). المعادلات المطبقة في الكود هي:

#### أ. في حالة الإدخال والتوريد ($\text{signedQty} > 0$):
1. **تحديد تكلفة الوحدة الداخلة ($C_{in}$):**
   - إذا تم تمرير تكلفة وحدة صريحة في الحركة: $C_{in} = \text{unitCost}$.
   - إذا لم تُمرر وكان الرصيد السابق موجباً ($Q_0 > 0$):
     $$C_{in} = \text{roundN}\left(\frac{V_0}{Q_0}, 4\right)$$
   - إذا كان المخزون السابق صفراً أو سالباً: يتم استخدام سعر التكلفة المرجعي من بطاقة الصنف `productCostPrice`.
2. **تحديث القيمة الإجمالية للطبقة ($V_1$):**
   $$V_1 = V_0 + \text{roundN}(\text{signedQty} \times C_{in}, 2)$$
3. **تحديث الكمية ($Q_1$):**
   $$Q_1 = \text{roundN}(Q_0 + \text{signedQty}, 3)$$

#### ب. في حالة الصرف والإخراج ($\text{signedQty} < 0$):
1. **تحديد تكلفة الوحدة الخارجة ($C_{out}$):**
   - إذا كان الرصيد السابق موجباً ($Q_0 > 0$):
     $$C_{out} = \text{roundN}\left(\frac{V_0}{Q_0}, 4\right)$$
   - إذا كان الرصيد السابق صفراً أو سالباً ($Q_0 \le 0$):
     $$C_{out} = \text{productCostPrice}$$
2. **تحديث القيمة الإجمالية للطبقة ($V_1$):**
   $$V_1 = V_0 - \text{roundN}(|\text{signedQty}| \times C_{out}, 2)$$
   *(ملاحظة: لا يتم تصفير القيمة حتى لو أصبحت سالبة؛ لتمثل التكلفة التقديرية للبضاعة المسحوبة مقدماً).*
3. **تحديث التكلفة الإجمالية للحركة في `stock_movements.total_cost`:**
   $$\text{totalCost} = \text{roundN}(|V_0 - V_1|, 2)$$

---

## 4. مراجعة تدفقات العمليات ودورات المستندات

### 4.1. دورة المبيعات وصرف المخزون وتكلفة البضاعة المباعة (COGS)
- **الكود المصدري:** [src/server/domains/sales/application/sales.usecases.ts#L475](file:///h:/em/market-hub/src/server/domains/sales/application/sales.usecases.ts#L475) و [src/server/domains/sales/application/sales-posting.usecase.ts#L58](file:///h:/em/market-hub/src/server/domains/sales/application/sales-posting.usecase.ts#L58).
- **التدفق:**
  1. عند تأكيد فاتورة المبيعات (أو نقطة البيع POS)، يتم التحقق من أثر الصنف عبر `item_stock_effect(product_id, 'out')`.
  2. إذا كان `STOCK_ISSUE`، يستدعي المحرك `postStockDelta` بكمية سالبة (`-baseQty`) ومصدر `sales_invoice`.
  3. يتم إدراج سطر الفاتورة `sales_invoice_items` مما يفعل مشغل قاعدة البيانات `sales_invoice_item_allocate_batches` لتخصيص الدفعات وفق استراتيجية (FEFO/FIFO).
  4. عند الترحيل النهائي، يُنشئ النظام قيد تكلفة البضاعة المباعة آلياً:
     - **مدين:** حساب تكلفة المبيعات `5111` بقيمة `totalCost`.
     - **دائن:** حساب مخزون الفئة المعنية:
       * مواد خام: `1311`
       * بضائع تامة: `1313`
       * نواتج جانبية: `1314`
       * مواد تعبئة وتغليف: `1315`

### 4.2. دورة مرتجع المبيعات
- **الكود المصدري:** [src/server/domains/sales/application/sales.usecases.ts#L875](file:///h:/em/market-hub/src/server/domains/sales/application/sales.usecases.ts#L875).
- **التدفق:**
  1. عند إرجاع بضاعة مباعة، يتم التحقق من أن المرتجع لا يتجاوز كمية السطر الأصلية.
  2. يسجل المحرك حركة إدخال `RECEIPT` بمصدر `sales_return` بكمية موجبة (`+baseQty`).
  3. **⚠️ ثغرة تكلفة المرتجع:** يتم تمرير `unitCost: null` في حركة المرتجع، مما يجعل محرك التكلفة يستخدم المتوسط المرجح الحالي للمستودع بدلاً من استعادة التكلفة الفعلية التي خرجت بها الفاتورة الأصلية.
  4. يتم توليد قيد عكس تكلفة المبيعات: دائن `5111` ومدين حساب المخزون المعني.

### 4.3. دورة المشتريات والتوريد المخزني
- **الكود المصدري:** [src/server/domains/purchasing/application/purchasing.usecases.ts#L350](file:///h:/em/market-hub/src/server/domains/purchasing/application/purchasing.usecases.ts#L350).
- **التدفق:**
  1. التحقق من أن الأصناف قابلة للشراء `is_purchasable = true`.
  2. تحويل كميات الوحدات التجارية إلى وحدة الأساس عبر `productQuantityInBase`.
  3. استدعاء `postStockDelta` بكمية موجبة وتكلفة الوحدة الأساسية `baseCost`.
  4. يُفعل مشغل `purchase_invoice_item_sync_batch` لتسجيل الدفعة وتاريخ انتهاء الصلاحية في `product_batches`.
  5. القيد المحاسبي: مدين المخزون `1313` وضريبة المدخلات `1401` مقابل دائن حساب المورد في `supplier_ledger`.

### 4.4. دورة مرتجع المشتريات
- **الكود المصدري:** [src/server/domains/purchasing/application/purchasing.usecases.ts#L841](file:///h:/em/market-hub/src/server/domains/purchasing/application/purchasing.usecases.ts#L841).
- **التدفق:**
  1. يمنع النظام إرجاع كميات تتجاوز ما تم شراؤه أو تجاوز الرصيد المتبقي.
  2. يستدعي `postStockDelta` بحركة صرف `ISSUE` بكمية سالبة وتكلفة الشراء الأصلية.
  3. **السياسة صارمة:** لا يسمح بمرتجع مشتريات إذا لم يكن هناك رصيد كافٍ في المستودع (لا بيع بالسالب لمرتجع المشتريات مطلقاً).
  4. القيد المحاسبي: دائن حساب المخزون ومدين حساب المورد.

### 4.5. دورة التصنيع وأوامر الإنتاج (Production & Milling)
- **الكود المصدري:** [src/server/domains/production/application/production.usecases.ts](file:///h:/em/market-hub/src/server/domains/production/application/production.usecases.ts).
- **التدفق:**
  1. **صرف المواد الخام:** يتم التحقق من توفر المواد، ثم خصمها من المخزون بحركة `ISSUE` وتكلفة المتوسط المرجح، وتحميل قيمتها على حساب إنتاج تحت التشغيل (WIP) `1312` مقابل دائن حساب مخزون المواد الخام `1311`. يمنع الصرف بالسالب حظراً قاطعاً في مسار الإنتاج.
  2. **تحميل المصاريف الصناعية:** يتم تحميل مصاريف التشغيل والعمالة على أمر الإنتاج وإضافتها لرصيد WIP.
  3. **استلام المنتجات التامة:** عند إتمام الأمر، يتم احتساب التكلفة الفعلية للوحدة التامة عبر قسمة إجمالي WIP على كمية الإنتاج، ثم توريد المنتجات التامة بحركة `PRODUCTION` / `RECEIPT` إلى المستودع، وإقفال حساب WIP `1312` ليصبح رصيده صفراً تماماً.

### 4.6. دورة التحويلات المخزنية بين المستودعات
- **الكود المصدري:** [src/server/domains/stock/application/stock.usecases.ts#L875](file:///h:/em/market-hub/src/server/domains/stock/application/stock.usecases.ts#L875).
- **التدفق:**
  1. التحقق من صلاحيات المستخدم (`owner`, `manager`, `warehouse`).
  2. التحقق من وجود رصيد كافٍ في المستودع المصدر (التحويل يمنع الرصيد السالب دائماً).
  3. في معاملة واحدة غير قابلة للتجزئة:
     - تسجيل حركة `TRANSFER_OUT` سالبة من المستودع المصدر.
     - تسجيل حركة `TRANSFER_IN` موجبة للمستودع الهدف بنفس التكلفة المنقولة.
  4. لا ينشأ قيد مالي إذا كان المستودعان يتبعان نفس الكيان ونفس حساب المخزون، إلا في حال وجود حسابات وسيطة لبضاعة بالطريق.

### 4.7. دورة التسويات الجردية وفروقات الجرد (Stock Adjustments)
- **الكود المصدري:** [src/server/domains/stock/application/stock.usecases.ts#L79](file:///h:/em/market-hub/src/server/domains/stock/application/stock.usecases.ts#L79).
- **التدفق:**
  1. يتطلب إدخال مبرر وسبب تسوية إلزامي `reason`.
  2. الكمية الموقّعة:
     - إذا كانت سالبة (عجز جردي): حركة `ADJUSTMENT` سالبة، والقيد المحاسبي: مدين أرباح وخسائر (عجز المخزون) `5921`، ودائن المخزون `1313`.
     - إذا كانت موجبة (فائض جردي): حركة `ADJUSTMENT` موجبة، والقيد المحاسبي: مدين المخزون `1313`، ودائن أرباح وخسائر (أرباح تسوية المخزون) `5911`.

### 4.8. مخزون الأمانات والعهدة للعملاء (Customer-Owned Stock)
- **الكود المصدري:** [src/server/domains/inventory/application/batches.usecase.ts#L202](file:///h:/em/market-hub/src/server/domains/inventory/application/batches.usecase.ts#L202).
- **التدفق:**
  1. استلام بضاعة العميل (مثال: حبوب للغربلة أو الطحن) بحركة استلام تحت `owner_type = 'CUSTOMER'` و `owner_id = customer_id`.
  2. هذه الحركات معزولة كلياً عن تقييم مخزون المنشأة ولا تدخل في الأصول المتداولة ولا في حسابات الأستاذ العام للشركة، وتظهر في كشوفات عهدة العميل المستقلة.

---

## 5. منظومة الدفعات وتواريخ الصلاحية (Batches & Lots System)

يدعم النظام تخصيص الدفعات وتتبع تواريخ انتهاء الصلاحية وفق المعايير التالية:

1. **استراتيجيات الصرف المعتمدة:**
   - `FEFO` (First Expired, First Out): الصرف حسب أقرب تاريخ انتهاء صلاحية أولاً (الافتراضي للمنتجات الغذائية والدوائية).
   - `FIFO` (First In, First Out): الصرف حسب أقدم تاريخ تسجيل.
   - `MANUAL`: الإلزام بالاختيار اليدوي للدفعة من واجهة المستخدم.
2. **سياسة منع بيع المنتهي:**
   - الإعداد `prevent_selling_expired = true` يفحص `expiry_date <= current_date` ويرفض إدراج السطر في الفاتورة مع رسالة: `Cannot sell expired batch ...`.
3. **مشغل قاعدة البيانات المخصص:**
   - المشغل `sales_invoice_item_allocate_batches` في [supabase/migrations/007_sales_and_collections.sql#L11](file:///h:/em/market-hub/supabase/migrations/007_sales_and_collections.sql#L11) يتولى توزيع كمية السطر المباعة على الدفعات المؤهلة وتخفيض أرصدتها وتوثيق ذلك في جدول `sales_invoice_item_batch_allocations`.

---

## 6. سياسة البيع بالسالب: آلية العمل والآثار الجانبية

### 6.1. كيف تعمل السياسة في النظام؟
1. تم نقل المفتاح ليكون مركزياً في جدول إعدادات المنشأة:
   `company_settings.allow_negative_sales boolean NOT NULL DEFAULT false`
2. محرك قاعدة البيانات ومحرك TypeScript يسمحان بالنقص فقط في مسار واحد محدد:
   - مستند بيع `sourceType = 'sales_invoice'`
   - نوع حركة صرف `movementKind = 'ISSUE'`
   - ملكية المخزون للشركة `ownerType = 'COMPANY'`
3. في حال وجود أصناف متتبعة بالدفعات:
   - يتم صرف الكمية المتاحة من الدفعات الصالحة وفق استراتيجية الصرف أولاً.
   - إذا تبقى عجز ($V_{\text{remaining}} > 0$): ينشئ النظام دفعة نظامية برقم `__NEGATIVE_SALE__` وتعيين `is_negative_balance = true` برصيد سالب.

### 6.2. الآثار الجانبية والمشاكل المترتبة على البيع بالسالب:

```mermaid
sequenceDiagram
    autonumber
    actor Cashier as الكاشير
    participant Engine as محرك المخزون (engine.ts)
    participant DB as قاعدة البيانات (Batches & Layers)
    Cashier->>Engine: بيع 2 قطعة (الرصيد الحالي = 0)
    Note over Engine: البيع بالسالب مسموح (allow_negative_sales)
    Engine->>DB: تحديث الرصيد: inventory = -2
    Engine->>DB: إنشاء دفعة عجز __NEGATIVE_SALE__ برصيد -2
    Engine->>DB: طبقة التكلفة: Q=-2, Value=-20 (بناءً على تكلفة البطاقة 10)
    Note over Cashier,DB: لاحقاً: وصول فاتورة مشتريات 5 قطع بسعر 12
    Cashier->>Engine: شراء 5 قطع برقم دفعة BATCH-01 بسعر 12
    Engine->>DB: تحديث الرصيد: inventory = +3
    Engine->>DB: إنشاء دفعة BATCH-01 برصيد +5
    Note right of DB: ⚠️ دفعة __NEGATIVE_SALE__ تبقى -2 ولا تُسوّى!
    Engine->>DB: طبقة التكلفة: Q = 3, Value = -20 + 60 = 40
    Note over Engine,DB: التكلفة الجديدة للوحدة = 40 / 3 = 13.3333!
```

---

## 7. واجهات المستخدم والتقارير وتجربة الاستخدام

1. **شاشة المخزون ([src/routes/_app.inventory.tsx](file:///h:/em/market-hub/src/routes/_app.inventory.tsx)):**
   - استعلام البيانات يعتمد على جلب كافة معرّفات الأصناف النشطة القابلة للتتبع أولاً، ثم تقسيمها في صفحات متتالية عبر `useInfiniteQuery` بمعدل 50 صنفاً في الصفحة، وجلب كمياتها من العرض `stock_positions`.
   - **نقطة ضعف في الأداء:** استعلام جلب المعرّفات `item-ids` يجلب جميع الأصناف بدون ترقيم على مستوى الخادم، مما قد يبطئ الاستجابة إذا تجاوز الكتالوج 10,000 صنف.
   - **تقييم المخزون في الواجهة:** يتم حساب التكلفة المرجحة عبر قراءة طبقات `item_cost_layers` مباشرة والدمج في الذاكرة `costById`.
   - **حالة المخزون (Stock State):** تصنف الواجهة الأصناف إلى (`healthy`, `near`, `low`, `out`, `untracked`). الأصناف ذات الرصيد السالب تُعرض بحالة "نفد" (`out`) دون شارة واضحة تنبه إلى أن الرصيد سالب وتحت الصفر.
2. **شاشة التسويات الجردية ([src/components/stock/settlement-wizard-sheet.tsx](file:///h:/em/market-hub/src/components/stock/settlement-wizard-sheet.tsx)):**
   - تم تصميم معالج متكامل (Wizard) بثلاث خطوات: اختيار المستودع والأصناف -> مراجعة الفروقات الجردية والكميات المعدودة -> تأكيد التسوية واعتماد القيد المالي التلقائي.

---

## 8. سجل المشاكل والثغرات المكتشفة (Defects & Risks Log)

| الرقم | درجة الخطورة | المجال | وصف المشكلة / الثغرة | الأثر التشغيلي والمحاسبي |
|---|---|---|---|---|
| **D-01** | **حرجة (CRITICAL)** | قاعدة البيانات | وجود قيد فريد قديم على جدول `inventory`: `UNIQUE (product_id, warehouse_id)` يتعارض مع الفهرس المركب الجديد `UNIQUE (product_id, warehouse_id, owner_type, owner_id) NULLS NOT DISTINCT`. | في حال وجود صنف مخزن للشركة في مستودع، ثم استلام نفس الصنف كأمانات لعميل (`owner_type='CUSTOMER'`) في نفس المستودع، سيرمي PostgreSQL خطأ انتهاك قيد فريد ويفشل الاستلام تماماً. |
| **D-02** | **حرجة (CRITICAL)** | حسابات التكلفة | ظاهرة القيمة المتبقية الوهمية (Phantom Residual Valuation) عند تصفير الرصيد بعد بيع سالب. إذا كان الرصيد -2 والقيمة التقديرية -20 (سعر تقديري 10)، ثم تم شراء 2 بسعر 12 (قيمة 24)، تصبح الكمية 0 بينما القيمة +4! | يبقى في طبقة التكلفة 4 ريالات معلقة بدون كمية، وعند أول توريد لاحق تتشوه تكلفة الوحدة القادمة بالكامل لأن المتوسط يقسم القيمة التراكمية على الكمية الجديدة. |
| **D-03** | **عالية (HIGH)** | تتبع الدفعات | عدم تسوية دفعة العجز `__NEGATIVE_SALE__` آلياً عند تسجيل فواتير الشراء الجديدة. | تنشأ دفعة جديدة موجبة وتظل دفعة العجز برقم سالب. المجموع الرياضي للأرصدة يتطابق مع رصيد المستودع، لكن سجل الدفعات يظل مشوهاً بدفعة عجز تاريخية لا تُقفل إلا بتسوية يدوية. |
| **D-04** | **عالية (HIGH)** | المبيعات والمحاسبة | حساسية فحص اتزان قيد تكلفة المبيعات في `postSalesInvoiceCogsInner`: عند جمع التكلفة حسب الفئات ومقارنتها بإجمالي التكلفة، إذا حدث فرق سنت واحد بسبب تقريب الهللات يرمي النظام خطأ `تكلفة المبيعات حسب فئة المخزون غير متزنة`. | فشل ترحيل فاتورة المبيعات بالكامل وتوقف عملية البيع لدى الكاشير بسبب كسر هللة بين السطور. |
| **D-05** | **عالية (HIGH)** | مرتجع المبيعات | تمرير `unitCost: null` في حركة مرتجع المبيعات `sales_return`، مما يجبر المحرك على تقييم المرتجع بتكلفة المتوسط المرجح اللحظي الحالي للمستودع بدلاً من تكلفة الفاتورة الأصلية. | تشوه محاسبي في هامش الربح المحقق وعكس تكلفة بضاعة مباعة بقيمة مختلفة عن التكلفة التي سُجلت وقت البيع. |
| **D-06** | **متوسطة (MEDIUM)** | قاعدة البيانات | سياستان RLS مكررتان تماماً على جدول `inventory`: السياسة `inv_read_only_staff` والسياسة `inv_view` كلاهما تنفذ نفس الشرط `is_staff(auth.uid())`. | ازدواجية غير مفيدة تُثقل استعلامات صلاحيات الجداول وتُربك الصيانة. |
| **D-07** | **متوسطة (MEDIUM)** | قاعدة البيانات والتحويلات | عمود `status` في جدول `stock_transfers` نوعه `text` وله قيمة افتراضية `'completed'` دون قيد فحص `CHECK IN ('draft', 'pending', 'in_transit', 'completed', 'cancelled')`. | إمكانية إدخال أي قيمة نصية غير منضبطة لحالة التحويل المخزني. |
| **D-08** | **متوسطة (MEDIUM)** | واجهة المستخدم | عدم وجود تمييز بصري صريح للرصيد السالب في شاشة المخزون؛ حيث يتم اعتبار أي كمية $\le 0$ كحالة "نفد" (`out`). | قد لا ينتبه أمين المستودع أو المدير إلى وجود عجز فعلي يحتاج إلى توريد ومعالجة سريعة ويفترضه مجرد صنف صفري. |
| **D-09** | **منخفضة (LOW)** | واجهة المستخدم | حصر استعلام تقييم تكلفة الأصناف بحد أقصى 3000 صنف (`limit(3000)`) في `src/routes/_app.inventory.tsx`. | إذا تجاوز عدد أصناف المنشأة 3000 صنف، فإن الأصناف بعد هذا الحد ستفقد قراءة التكلفة الدقيقة في الواجهة وتتحول إلى الصفر أو السعر الافتراضي. |

---

## 9. خطة التوصيات والإصلاحات المقترحة (Actionable Plan)

### المرحلة 1: الإصلاحات الفورية لقواعد البيانات (Immediate DB Migration)
1. **إسقاط القيد المتعارض في جدول المخزون:**
   ```sql
   ALTER TABLE public.inventory DROP CONSTRAINT IF EXISTS inventory_product_id_warehouse_id_key;
   ```
   *(الفهرس `inventory_product_warehouse_owner_key` كافٍ ويحمي تفرد السجلات مع دعم ملكية العملاء والمنشأة).*
2. **تنظيف سياسات RLS المكررة:**
   ```sql
   DROP POLICY IF EXISTS inv_view ON public.inventory;
   ```
3. **إضافة قيد فحص لحالات التحويل المخزني:**
   ```sql
   ALTER TABLE public.stock_transfers 
     ADD CONSTRAINT stock_transfers_status_check 
     CHECK (status IN ('draft', 'pending', 'in_transit', 'completed', 'cancelled'));
   ```

### المرحلة 2: ضبط حسابات التكلفة في محرك الأعمال (`engine.ts`)
1. **معالجة تصفير الرصيد والقيمة المتبقية الوهمية (Residual Flush):**
   تعديل دالة `applyCostMovement` في [src/server/domains/stock/application/engine.ts](file:///h:/em/market-hub/src/server/domains/stock/application/engine.ts):
   ```typescript
   // إذا أصبح الرصيد صفراً بعد الحركة، يجب تصفير القيمة الإجمالية للطبقة فوراً
   // وترحيل أي فرق كسور أو تسوية إلى حساب فروقات التكلفة/المبيعات.
   if (qty1 === 0) {
     val1 = 0;
   }
   ```
2. **معالجة فروقات تقريب قيد تكلفة المبيعات (COGS Rounding Tolerance):**
   في [src/server/domains/sales/application/sales-posting.usecase.ts](file:///h:/em/market-hub/src/server/domains/sales/application/sales-posting.usecase.ts):
   بدلاً من رمي خطأ عند وجود فرق تقريب بسيط ($\le 0.05$) بين مجموع حسابات الفئات وإجمالي الفاتورة، يتم امتصاص هذا الكسر آلياً في أكبر سطر لتجنب تعطيل الفاتورة لدى الكاشير.
3. **ربط تكلفة مرتجع المبيعات بالفاتورة الأصلية:**
   في دالة `balanceAndPostReturnInner`: جلب التكلفة التاريخية لسطر الفاتورة المسترجعة من `item_cost_transactions` أو `stock_movements` وتمريرها في `postStockDelta` بدلاً من `unitCost: null`.

### المرحلة 3: تسوية دفعات العجز السالبة آلياً
- تحديث مشغل `sync_purchase_invoice_item_batch` أو معالج المشتريات بحيث عند توريد صنف له دفعة `__NEGATIVE_SALE__` برصيد سالب، يتم خصم كمية العجز من الدفعة الواردة أولاً وتصفير دفعة العجز تلقائياً.

### المرحلة 4: تحسينات الواجهة الأمامية (UI Enhancements)
- إضافة حالة وشارة مميزة باللون البنفسجي أو الأحمر الداكن باسم "رصيد سالب" (`negative`) في جدول المخزون لتمييزه فوراً عن الرصيد الصفري (`out`).
- إزالة قيد `.limit(3000)` والاستعاضة عنه بربط تكلفة الأصناف المعروضة في الصفحة الحالية فقط لمنع استهلاك الذاكرة وضمان تغطية الكتالوج مهما كبر حجمه.
