# تصميم ودعم نظام العملات المتعددة (Multi-Currency) في Vortex ERP

**التاريخ:** 2026-12-20
**الحالة:** تصميم محدث — قرار 2026-12-24 يعتمد صندوقًا نقديًا متعدد العملات؛ الحسابات البنكية والمحافظ تبقى بعملة ثابتة.
**المجال:** المالية والمحاسبة / المبيعات / المشتريات / الخزينة / البنوك / المخزون / التقارير / لوحة التحكم / تعدد الشركات (استعداداً مستقبلياً)
**المراجع داخل المستودع:** `supabase/migrations/009_accounting_ledger.sql`, `011_treasury_and_payment_methods.sql`, `007_sales_and_collections.sql`, `008_purchasing_and_returns.sql`, `004_partners_and_ledgers.sql`, `002_identity_settings_platform_audit.sql`, `20261220000001_treasury_transfers.sql`, `backend/src/modules/**`, `src/routes/**`, `src/hooks/use-company-currency.ts`, `src/lib/currencies.ts`, `docs/architecture/NESTJS_MIGRATION_MASTER_PLAN.md`, `docs/decisions/ADR-001`, `ADR-008`.

---

## 0. الملخص التنفيذي

الوضع الحالي في Vortex ERP **أحادي العملة بالكامل**:

- العملة مصدرها الوحيد حقلان نصيّان على صف واحد في `company_settings` (`currency = 'YER'`, `currency_symbol = 'ر.ي'`)، والصف مقيّد بـ `CHECK (id = 1)` — أي شركة واحدة فقط.
- كل المبالغ في كل الجداول (`sales_invoices.total`, `purchase_invoices.total`, `journal_lines.debit/credit`, `customer_ledger`, `supplier_ledger`, `cashboxes` بلا عملة, `company_bank_accounts.currency` موجود لكنه غير مستخدم في المحاسبة) هي أرقام بالعملة الأساسية المفترضة.
- `journal_lines` لا تحمل عملة ولا سعر صرف ولا مبلغ أصلي؛ لذلك لا يمكن إصدار تقرير بعملة أجنبية ولا تتبّع أصل أي معاملة.
- الشاشات كلها تعرض رمز العملة من `useCompanyCurrency()` / `getCompanyCurrencySymbol()` الثابتين، ولا يوجد مفهوم عملة للفاتورة أو للعميل أو للمورد.
- لا توجد جداول عملات ولا أسعار صرف ولا فروقات عملة (Exchange Gain/Loss) ولا حسابات مخصّصة لها في دليل الحسابات.

> **تحديث القرار — 2026-12-24:** الصندوق النقدي الواحد يقبل عملات متعددة من دون إنشاء صندوق أو حساب محاسبي لكل عملة. تحفظ كل حركة عملتها ومبلغها الأصلي وسعرها، بينما تبقى القيمة المحاسبية بالعملة الأساسية. الحسابات البنكية والمحافظ تظل ثابتة العملة. هذا القرار ينسخ توصية «عملة واحدة لكل صندوق» الواردة في النسخ الأقدم من هذه الخطة وتقارير التنفيذ التاريخية.

التصميم المقترح **لا يستبدل الأرقام الحالية**؛ بل يبني فوقها طبقة نقد أجنبي متوافقة إلى الأمام:

1. **العملة الأساسية (Base Currency)** تبقى عمود فقري المحاسبة. كل قيد يومي، ميزان مراجعة، ميزانية، قائمة دخل تُرحَّل وتُجمَّع **بالعملة الأساسية** كما هو الآن.
2. **حقول العملة الأربعة** تُضاف إلى المستندات والقيود: `currency`, `original_amount`, `exchange_rate`, `base_amount`. القيم القديمة تُملأ تلقائياً (Backfill) كعملة أساسية بسعر 1.
3. **كتالوج عملات + جدول أسعار صرف تاريخي (Append-only)**، مع منع تعديل السعر القديم.
4. **الصندوق النقدي متعدد العملات، والحساب البنكي/المحفظة ثابت العملة**؛ عملة الحركة وسعرها وأصلها محفوظة، والقيمة الدفترية بالأساسي.
5. **فروقات العملة** تُحسب تلقائياً عند السداد/التحصيل وإعادة التقييم، وتُرحَّل إلى حسابات مستقلة (أرباح/خسائر فروق عملة).
6. **التقارير** تعرض بالعملة الأصلية أو الأساسية حسب اختيار المستخدم، مع الحفاظ على الأصل.
7. **الاستعداد لتعدد الشركات (Multi-Company)** منذ اليوم الأول: كل جدول جديد يحمل `company_id` (أو `tenant_id`) قابل للتفعيل لاحقاً، والعملة الأساسية تُحدَّد لكل شركة.

> **قاعدة حاكمة (مطابقة لـ ADR-008):** الترحيلات مسؤولة عن الجداول والقيود والـ RLS فقط؛ كل منطق حساب فروقات العملة وتحويل التقارير يذهب إلى طبقة الخدمات (NestJS Backend + `src/functions`)، لا إلى Triggers فيها منطق أعمال.

---

## 1. تحليل جميع الأماكن المتأثرة (Impact Analysis)

### 1.1 طبقة قاعدة البيانات (الجداول الحالية)

| الجدول | الحالة الحالية | الأثر المطلوب |
|---|---|---|
| `company_settings` | `currency text`, `currency_symbol text`, `CHECK (id=1)` | إضافة `base_currency_code` (FK لكتالوج العملات) + `allow_foreign_currency` + `fx_revaluation_policy` + `company_id` مستقبلاً. الحقلان القديمان يبقيان للتوافق (تُشتق منهما القيم). |
| `journal_entries` | `total_debit`, `total_credit` بالعملة الأساسية | إضافة `currency_code` (عملة المستند المصدر), `exchange_rate`, `base_currency_code` (Snapshot), وربط `company_id` مستقبلاً. |
| `journal_lines` | `debit`, `credit` فقط | **الأهم:** إضافة `currency_code`, `original_debit`, `original_credit`, `exchange_rate`, `base_debit`, `base_credit` (حيث `debit/credit` الحالية = القيمة بالعملة الأساسية، أو نُبقيها ونضيف أعمدة العملة الأصلية). القرار: `debit/credit` تبقى **بالعملة الأساسية دائماً** حتى لا تنكسر كل التقارير القائمة. |
| `sales_invoices` | `subtotal, discount, tax, total, paid` | إضافة `currency_code`, `exchange_rate`, `base_currency_code`, `base_total`, `base_paid`, `base_remaining` (أو عمود `base_total` + حساب الباقي). |
| `sales_invoice_items` | `unit_price, total` | إضافة `currency_code`, `exchange_rate`, `original_unit_price`, `original_total`, `base_unit_price`, `base_total`. |
| `sales_returns` / `sales_return_items` | مبالغ أساسية | نفس حقول العملة + ربط بعملة الفاتورة الأصلية. |
| `purchase_invoices` / `purchase_invoice_items` | مبالغ أساسية | نفس حقول العملة. **حرج:** تكلفة المخزون (المتوسط المرجح) تُحسب بالعملة الأساسية عبر `StockEngine`، فلا يتغير محرك التكلفة؛ فقط `unit_cost` في الفاتورة قد يكون أجنبياً ويُحوَّل قبل تغذية المحرك. |
| `purchase_returns` / `purchase_return_items` | مبالغ أساسية | نفس حقول العملة. |
| `customers` | `balance`, `credit_limit` (أساسي) | إضافة `default_currency_code` (العملة الافتراضية للعميل), `base_balance` يبقى هو `balance`. |
| `suppliers` | `balance` (أساسي) | إضافة `default_currency_code`. |
| `customer_ledger` | `debit`, `credit` (أساسي) | إضافة `currency_code`, `original_amount`, `exchange_rate`, `base_amount`, و`tx_type` لتمييز `exchange_gain/loss`. |
| `supplier_ledger` | `debit`, `credit`, `balance_after` | نفس الحقول. |
| `customer_payments`, `customer_payment_splits`, `supplier_payments` | `amount` (أساسي) | إضافة `currency_code`, `exchange_rate`, `original_amount`, `base_amount`, `fx_gain_loss_account_code`. |
| `cashboxes` | **بلا عملة** | إضافة `currency_code` كعملة افتراضية مقترحة فقط؛ الصندوق يقبل عملات متعددة وتُحفظ عملة كل حركة. |
| `company_bank_accounts` | `currency text DEFAULT 'YER'` (غير مستخدم) | ربطه بالكتالوج: تحويله إلى FK منطقي `currency_code` + Backfill من القيمة الحالية. |
| `treasury_transfers` | `amount` فقط | إضافة `from_currency`, `to_currency`, `from_amount`, `to_amount`, `exchange_rate`, `fx_gain_loss_amount`, `fx_gain_loss_account_code` — لدعم تحويل الصرافة بين عملتين مختلفتين. |
| `treasury_vouchers` (سندات القبض/الصرف العامة) | مبالغ أساسية | إضافة حقول العملة الأربعة. |
| `expense_entries` / `expense_lines` / `expense_payments` | يوجد `currency`, `currency_symbol` نصيّان فقط | ربطهما بالكتالوج + إضافة `exchange_rate`, `base_amount`. |
| `opening_balance_documents` / `opening_balance_lines` | مبالغ أساسية | إضافة حقول العملة (افتتاحي بعملة أجنبية يُحوَّل للأساسي). |
| `cheques_register` | `amount` | إضافة `currency_code`, `exchange_rate`, `base_amount`. |
| `fixed_assets`, `prepaid_and_deferred_contracts`, `tax_settlement_periods` | مبالغ أساسية | إضافة حقول العملة عند الاقتضاء (تقييم بالعملة الأساسية). |
| `hr_*` (العقود، الرواتب) | `currency` نصيّ في العقد/تشغيلة الرواتب | ربطه بالكتالوج؛ الرواتب تُدفع بالعملة الأساسية افتراضياً مع حفظ عملة العقد. |
| `products`, `product_uom_prices`, `inventory`, `item_cost_layers`, `stock_movements` | تكلفة أساسية | **لا تغيير جوهري** — المخزون يُقيَّم بالعملة الأساسية فقط (Best Practice)، مع حفظ عملة الشراء وسعره الأصلي على `purchase_invoice_items` و`item_cost_transactions`. |
| `accounts` (دليل الحسابات) | حسابات قائمة | إضافة حسابات جديدة: **أرباح فروق عملة (4900 فرعياً)** و**خسائر فروق عملة (5900 فرعياً)** + حسابات إعادة تقييم (اختيارية). |

### 1.2 طبقة الـ Backend (NestJS — `backend/src/modules`)

| الوحدة | الملفات المتأثرة | التغيير |
|---|---|---|
| `accounting` | `accounting.service.ts`, `accounting.repository.ts`, `dto/journal-entry.dto.ts` | دعم تمرير `currency_code`, `exchange_rate`, `original_debit/credit` لكل سطر؛ حساب `base_debit/credit` تلقائياً؛ دالة مساعدة `resolveExchangeRate`. |
| `sales` | `sales.service.ts`, `sales.repository.ts`, `dto/sales.dto.ts` | استقبال عملة الفاتورة وسعر الصرف، تحويل الإجماليات للأساسي للقيد والذمم، حفظ الأصل. عند تعديل الفاتورة إعادة حساب القيم الأساسية. |
| `purchasing` | `purchasing.service.ts`, `purchasing.repository.ts`, `dto/purchasing.dto.ts` | نفس الشيء؛ **تكلفة المخزون تُغذَّى بالعملة الأساسية**. |
| `treasury` | `treasury.service.ts`, `treasury.repository.ts`, `dto/treasury.dto.ts`, `voucher-editing.service.ts`, `owner-drawings.service.ts` | دعم تحويل الصرافة بين عملتين؛ احتساب فرق العملة؛ سندات بعملة أجنبية؛ التحقق أن الصندوق/البنك بعملة العملية. |
| `expenses` | `expenses.service.ts`, `expenses.repository.ts` | ربط عملة المصروف بالكتالوج + التحويل. |
| `reports` | `reports.service.ts`, `reports.repository.ts`, `controllers/reports.controller.ts` | بارامتر `display_currency` في التقارير؛ إعادة التقييم. |
| `stock` | `stock.service.ts` | لا تغيير في محرك التكلفة (أساسي)، فقط تمرير عملة المستند عند الحاجة. |
| `hr` | `payroll.service.ts`, `employees.repository.ts`, `payroll-accounting.repository.ts` | عملة العقد من الكتالوج؛ دفع بالعملة الأساسية. |
| **وحدة جديدة** | `currency` (NestJS module) | إدارة العملات وأسعار الصرف + إعادة التقييم + فروقات العملة. |
| `identity` / auth | `session-context.ts` | `companyId` موجود بالفعل في `ServerSession` — يُستغل مستقبلاً لعزل الشركات. |

### 1.3 طبقة الـ Frontend (`src/`)

| المنطقة | الملفات | التغيير |
|---|---|---|
| العملة الحالية | `src/hooks/use-company-currency.ts`, `src/lib/currencies.ts`, `src/lib/format.ts` | `useCompanyCurrency` يصبح يقرأ من جدول `currencies`/`company_settings.base_currency_code`؛ إضافة `useCurrencies()` و`useExchangeRates()`. |
| المبيعات | `src/components/sales/sales-invoice-composer.tsx`, `invoice-summary-panel.tsx`, `src/routes/_app.sales-invoice.new.tsx`, `_app.sales.tsx` | حقل اختيار العملة (يُعبَّأ من العميل) + عرض الإجمالي `100 USD ≈ 265,000 YER`. |
| المشتريات | `src/components/purchases/purchase-invoice-composer.tsx`, `src/routes/_app.purchases.tsx` | نفس الشيء + اختيار عملة المورد. |
| POS | `src/routes/_app.pos.tsx`, `_app.purchase-pos.tsx` | افتراضي العملة الأساسية (نقاط البيع نقدية محلية عادة) + إمكانية التبديل. |
| العملاء/الموردون | `customer-form-dialog.tsx`, `supplier-form-dialog.tsx`, `_app.customers.$customerId.tsx`, `_app.suppliers.$supplierId.tsx` | حقل «العملة الافتراضية» + عرض الرصيد بالعملتين. |
| الخزينة | `_app.treasury.tsx`, `src/hooks/use-cashboxes.ts`, `use-company-bank-accounts.ts`, `settings/sections/cashboxes-management.tsx`, `bank-accounts-management.tsx` | إضافة عمود العملة؛ شاشة تحويل صرافة. |
| القيود/التقارير | `_app.daily-journal.tsx`, `_app.general-ledger.tsx`, `_app.trial-balance.tsx`, `_app.balance-sheet.tsx`, `_app.income-statement.tsx`, `_app.reports.*.tsx` | إظهار عمود العملة/الأصل + محوّل عرض (أصلي/أساسي). |
| الإعدادات | `settings/sections/invoicing-section.tsx`, `settings-registry.ts`, `route-registry.ts` | شاشتان جديدتان: «العملات» و«أسعار الصرف» + حسابات فروق العملة. |
| لوحة التحكم | `components/dashboard/*`, `_app.dashboard.tsx`, `_app.analytics.tsx`, `_app.finance.tsx` | KPI بالعملة الأساسية مع ملاحظة العملات الأجنبية. |

### 1.4 طبقة الـ API

- كل Endpoint يستقبل/يرجع حقول العملة (اختيارية افتراضياً لعدم كسر العملاء القدامى).
- Endpoints جديدة: `GET/POST/PATCH /api/currency/currencies`, `GET/POST /api/currency/exchange-rates`, `POST /api/currency/revaluation`, `GET /api/currency/fx-gain-loss`.
- `GET /api/reports/*` يقبل `?display_currency=USD`.

---

## 2. الجداول المطلوب إنشاؤها

### 2.1 `currencies` — كتالوج العملات

```sql
CREATE TABLE public.currencies (
  code            char(3) PRIMARY KEY,            -- ISO 4217: YER, USD, SAR, EUR, CNY
  name_ar         text NOT NULL,
  name_en         text NOT NULL,
  symbol          text NOT NULL,                  -- ر.ي / $ / ﷼
  decimal_places  smallint NOT NULL DEFAULT 2 CHECK (decimal_places BETWEEN 0 AND 6),
  is_active       boolean NOT NULL DEFAULT true,
  is_system       boolean NOT NULL DEFAULT false, -- كتالوج نظامي محمي (YER, USD, SAR...)
  sort_order      integer NOT NULL DEFAULT 100,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
```
- Seed نظامي في `supabase/seeds/01_system/` لكل العملات الشائعة (YER, USD, SAR, EUR, GBP, CNY, AED, ...) بـ `is_system = true`، وبقية العملات يمكن تفعيلها.
- **العملة الأساسية ليست خاصية في الكتالوج بل في `company_settings`** (لأنها لكل شركة).

### 2.2 `exchange_rates` — أسعار الصرف (Append-only / تاريخي)

```sql
CREATE TABLE public.exchange_rates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_currency  char(3) NOT NULL REFERENCES public.currencies(code),
  to_currency    char(3) NOT NULL REFERENCES public.currencies(code),
  rate           numeric(24,10) NOT NULL CHECK (rate > 0),
  effective_date date NOT NULL,
  source         text,                             -- MANUAL / API / BANK
  company_id     uuid,                             -- NULL = مشترك بين الشركات
  created_by     uuid REFERENCES auth.users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exchange_rates_pair_ck CHECK (from_currency <> to_currency),
  CONSTRAINT exchange_rates_unique UNIQUE (from_currency, to_currency, effective_date, company_id)
);
CREATE INDEX ix_exchange_rates_lookup
  ON public.exchange_rates (from_currency, to_currency, effective_date DESC);
```
- **قاعدة الحماية:** لا `UPDATE` ولا `DELETE` على `exchange_rates` — يُمنع عبر trigger/RLS + REVOKE. التصحيح بإدخال سعر جديد بتاريخ لاحق أو نفس التاريخ (حسب السياسة — الأفضل منع نفس التاريخ واستخدام `effective_date` جديد).
- `rate` يُخزَّن بمعنى: **1 وحدة من `from_currency` = `rate` وحدة من `to_currency`**.
- يُفضّل تخزين الزوج المباشر مقابل العملة الأساسية (مثل USD→YER) مع دالة اشتقاق للزوج المعكوس/العابر.

### 2.3 `fx_revaluations` — رؤوس إعادة تقييم الأرصدة (اختياري لكن احترافي)

```sql
CREATE TABLE public.fx_revaluations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revaluation_date    date NOT NULL,
  status              text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','POSTED','REVERSED')),
  journal_entry_id    uuid,
  total_gain          numeric(18,2) NOT NULL DEFAULT 0,
  total_loss          numeric(18,2) NOT NULL DEFAULT 0,
  notes               text,
  company_id          uuid,
  created_by          uuid REFERENCES auth.users(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.fx_revaluation_lines (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revaluation_id        uuid NOT NULL REFERENCES public.fx_revaluations(id) ON DELETE CASCADE,
  account_id            uuid NOT NULL REFERENCES public.accounts(id),
  partner_type          text,        -- customer / supplier / null
  partner_id            uuid,
  currency_code         char(3) NOT NULL REFERENCES public.currencies(code),
  foreign_balance       numeric(18,2) NOT NULL,
  old_rate              numeric(24,10) NOT NULL,
  new_rate              numeric(24,10) NOT NULL,
  base_before           numeric(18,2) NOT NULL,
  base_after            numeric(18,2) NOT NULL,
  gain_loss             numeric(18,2) NOT NULL
);
```

### 2.4 حسابات فروقات العملة في دليل الحسابات

تُضاف حسابات نظامية (Seed في `03_chart_of_accounts.sql` أو ترحيل جديد) بأكواد ثابتة:

| الكود | الاسم | النوع | الأب |
|---|---|---|---|
| `4911` | أرباح فروق العملة (Exchange Gain) | REVENUE | 4900 |
| `5911` (أو كود متاح غير مستخدم) | خسائر فروق العملة (Exchange Loss) | EXPENSE | 5900 |

> ملاحظة: الكود `5911` مستخدم حالياً في نظام الإنتاج كـ «فاقد الإنتاج» بحسب التعليق في `03_chart_of_accounts.sql`. **يجب اختيار كود غير مستخدم** (مثل `5931` لخسائر فروق العملة و`4912` لأرباحها) بعد جرد `accounts`. هذا قرار مفتوح يجب تثبيته قبل التنفيذ.

---

## 3. تصميم قاعدة البيانات بالكامل (نمط الحقول)

### 3.1 النمط الموحّد على أي مستند/سطر مالي (القيم الأربع)

```sql
-- على رؤوس المستندات (sales_invoices, purchase_invoices, treasury_vouchers, ...):
currency_code       char(3) NOT NULL DEFAULT 'YER' REFERENCES public.currencies(code),
exchange_rate       numeric(24,10) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
base_currency_code  char(3) NOT NULL DEFAULT 'YER',   -- Snapshot وقت الإنشاء
-- المبالغ الحالية (total, subtotal, ...) تبقى = القيمة بالعملة الأساسية
base_total          numeric(18,2) GENERATED/محسوب  -- أو عمود مخزّن

-- على سطور المستندات (sales_invoice_items, ...):
original_amount     numeric(18,2),      -- المبلغ بالعملة الأجنبية
base_amount         numeric(18,2),      -- المبلغ بالعملة الأساسية = original * rate
-- unit_price / total الحالية تبقى بالعملة الأساسية (أو تُصفّى كأصلية حسب القرار)
```

**قرار تصميمي مهم — أين تُخزَّن القيمة الأساسية؟**
- **الخيار المعتمد (الأقل خطراً):** الإجماليات الحالية في كل الجداول (`total`, `debit`, `credit`, `balance`) تبقى **دائماً بالعملة الأساسية**. نضيف أعمدة موازية للقيمة الأصلية (`original_amount`, `original_unit_price`, ...) + `currency_code` + `exchange_rate`.
  - **الميزة:** كل التقارير والاستعلامات القائمة (trial_balance, balance_sheet, income_statement, dashboard) تعمل دون تغيير لأنها تقرأ الأرقام الأساسية.
  - **العيب:** يجب تحديث كل موضع إنشاء/تعديل ليكتب الأعمدة الجديدة.

### 3.2 `journal_lines` (التصميم الأهم)

```sql
ALTER TABLE public.journal_lines
  ADD COLUMN currency_code  char(3) NOT NULL DEFAULT 'YER' REFERENCES public.currencies(code),
  ADD COLUMN exchange_rate  numeric(24,10) NOT NULL DEFAULT 1 CHECK (exchange_rate > 0),
  ADD COLUMN original_debit numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN original_credit numeric(18,2) NOT NULL DEFAULT 0;
```
- `debit`/`credit` (الحاليان) = **القيمة بالعملة الأساسية**.
- `original_debit`/`original_credit` = المبلغ بالعملة الأجنبية.
- القيد المتوازن: `sum(debit) = sum(credit)` بالعملة الأساسية (كما هو مضمون بـ `journal_posted_has_totals`). أما العملة الأصلية فيجب أن تتوازن أيضاً داخل نفس عملة القيد (إن كان القيد كله بعملة واحدة) أو يُسجّل سطر فرق العملة لموازنة الفرق.
- **القيد متعدد العملات (مثال صرافة):** ينقص USD ويزيد YER — سطور بعملات مختلفة؛ هنا `debit/credit` كلها بالعملة الأساسية فتتوازن، و`original_*` توضّح الأصل لكل سطر.

### 3.3 فهارس وقيود

- فهرس على `(currency_code)` و`(exchange_rate)` غير ضروري؛ الأهم `ix_journal_lines_account` القائم.
- على `exchange_rates`: فهرس `(from_currency, to_currency, effective_date DESC)`.
- قيد `UNIQUE` على `currencies.code` (PK) و`exchange_rates` كما أعلاه.
- `company_id` (nullable) على كل جدول جديد وعلى `exchange_rates` لتمكين المشاركة/الفصل حسب إعداد الشركة مستقبلاً.

### 3.4 RLS والصلاحيات

- `currencies`: قراءة لكل `authenticated`، كتابة لـ `owner/manager` فقط (أو superadmin للكتالوج النظامي).
- `exchange_rates`: قراءة لكل `authenticated`، إدخال لـ `owner/manager/accountant`، **لا تحديث/حذف** (`REVOKE UPDATE, DELETE` + trigger يرفض).
- `fx_revaluations*`: قراءة `can_read_finance`، كتابة عبر Backend فقط (`service_role`).

---

## 4. دورة العمل (Workflow) للعمليات متعددة العملات

### 4.1 إنشاء فاتورة بعملة أجنبية (مبيعات)

```
المستخدم يختار العميل → تُعبَّأ العملة الافتراضية للعميل (USD)
        │
        ▼
النظام يجلب سعر الصرف الفعّال (latest effective_date <= تاريخ الفاتورة)
  من exchange_rates (USD → YER)
        │
        ▼
يُحسب: base_total = round(original_total * rate, 2)
        │
        ▼
تُحفظ الفاتورة:
  currency_code = 'USD', exchange_rate = 2650,
  total = base_total (YER)  ← للحفاظ على التقارير
  + أعمدة الأصل: original_total = 100, base_total = 265000
        │
        ▼
القيد المحاسبي (كل السطور بالعملة الأساسية + الأصل):
  Dr 1211 ذمم العملاء (أو 1101/1111 النقد)   265000 (original_debit 100 USD)
  Cr 4111 إيراد المبيعات                       265000 (original_credit 100 USD)
  Dr 5111 COGS / Cr 13xx مخزون (تكلفة أساسية دائماً)
```

### 4.2 التحصيل (سداد فاتورة أجنبية) — مصدر فرق العملة

```
العميل يسدد 100 USD والفاتورة مسجّلة بسعر 2600 (260,000 YER)
سعر الصرف اليوم 2700
        │
        ▼
النقد المستلم: 100 USD = 270,000 YER (بالسعر اليوم)
إطفاء الذمة: 260,000 YER (بالسعر التاريخي للفاتورة)
الفرق = +10,000 YER → ربح فرق عملة
        │
        ▼
القيد:
  Dr 1101/1111 الصندوق/البنك (USD)   270,000
  Cr 1211 ذمم العملاء                 260,000
  Cr 4912 أرباح فروق العملة            10,000
```
(وإن انخفض السعر: `Dr 5931 خسائر فروق العملة` بالفرق.)

### 4.3 تحويل الصرافة بين وعاءين بعملتين مختلفتين

```
صندوق USD → صندوق YER: دفع 100 USD واستلم 265,000 YER
        │
        ▼
سند treasury_transfer نوع EXCHANGE:
  from_currency = USD, to_currency = YER,
  from_amount = 100, to_amount = 265000, exchange_rate = 2650
        │
        ▼
القيد:
  Dr صندوق YER (بالأساسي)              265,000
  Cr صندوق USD (بالأساسي 100*سعر الوعاء) 265,000
  (إن اختلف سعر التحويل عن السعر الدفتري للوعاء → سطر فرق عملة)
```

### 4.4 إعادة تقييم الأرصدة (Revaluation) — نهاية الفترة

- تُشغَّل دورياً (شهرياً/سنوياً) لكل حساب ذمم بعملة أجنبية.
- `foreign_balance × (new_rate − old_rate)` = فرق يُقيَّد في `4912/5931`.
- تُحفظ في `fx_revaluations` ويمكن عكسها في بداية الفترة التالية.

### 4.5 المرتجع (Sales/Purchase Return)

- يرث عملة الفاتورة الأصلية وسعر صرفها (أو سعر يوم المرتجع حسب السياسة — **يُوصى بعملة وسعر الفاتورة الأصلية** لضمان إطفاء صحيح، مع سطر فرق عملة إن اختلف سعر الاسترداد).

---

## 5. أفضل الممارسات المستخدمة في أنظمة ERP الاحترافية (SAP/Oracle/Dynamics)

1. **العملة الأساسية غير قابلة للتغيير بعد وجود قيود** (أو يتطلب إقفال كل الفترات وإعادة تقييم). يُمنع تغيير `base_currency` إذا وُجدت قيود مرحّلة.
2. **تخزين القيمتين معاً (Transaction Currency + Functional/Base Currency)** — كما في SAP (`WAERS`/`DMBE2`/`DMBTR`): كل سطر قيد يحمل عملة المستند، المبلغ بالعملة الأصلية، سعر الصرف، والمبلغ بالعملة المحلية.
3. **سعر الصرف يُجمَّد على المستند (Snapshot)** — لا يُعاد حسابه عند العرض لاحقاً؛ التغيير اللاحق للسعر لا يمس الفواتير القديمة.
4. **تاريخية أسعار الصرف (Append-only)** — لا تعديل للقديم، فقط إضافة.
5. **حسابات فروق عملة منفصلة** (Realized vs Unrealized): فروق محققة عند السداد، وغير محققة عند إعادة التقييم.
6. **القرار المعتمد هنا:** الصندوق النقدي يقبل عملات متعددة مع حفظ رصيد كل عملة وحركاتها؛ الحساب البنكي/المحفظة ثابت العملة ويحتاج حسابًا لكل عملة.
7. **العملة الوظيفية للتقارير = العملة الأساسية**؛ عرض بعملة أخرى هو تحويل عرض فقط (Presentation Currency) بسعر التقرير.
8. **التقريب بمنزلتين للعملة الأساسية**، مع عدد كسور العملة الأجنبية حسب `decimal_places`.
9. **منع الخلط داخل المستند الواحد** — فاتورة واحدة بعملة واحدة (لكل سطر عملة الفاتورة).
10. **فصل «العملة الأصلية» عن «عملة الدفع»** — فاتورة USD قد تُسدَّد جزئياً بـ YER حسب السعر.

---

## 6. تأثير الميزة على كل وحدة

### 6.1 المحاسبة
- القيود تُرحَّل بالعملة الأساسية (كما الآن) مع حفظ الأصل لكل سطر.
- ميزان المراجعة/الأستاذ العام: يعرض القيم الأساسية؛ خيار إضافي «بعملة أصلية».
- دليل الحسابات: إضافة حسابي أرباح/خسائر فروق العملة.

### 6.2 القيود اليومية
- كل سطر يحمل: العملة، المبلغ الأصلي، سعر الصرف، المبلغ بالعملة الأساسية.
- عرض السطر في `daily-journal` يُظهر العملة والمبلغ الأصلي عند اختلافها عن الأساسية.

### 6.3 المبيعات
- الفاتورة تحمل عملة (افتراضياً من العميل) + سعر الصرف المجمّد.
- شاشة الفاتورة تعرض `100 USD ≈ 265,000 YER`.
- المرتجع يرث عملة الفاتورة.

### 6.4 المشتريات
- مثل المبيعات، لكن **تكلفة المخزون تُغذَّى بالعملة الأساسية** (المتوسط المرجح لا يتغير).
- حفظ عملة الشراء وسعره الأصلي على سطور المشتريات وحركات التكلفة.

### 6.5 العملاء
- `default_currency_code` على العميل.
- الرصيد يُعرض بالأساسي وبالعملات الأجنبية التي عليه بها أرصدة.
- حد الائتمان يُقيَّم بالعملة الأساسية (مقارنة آمنة).

### 6.6 الموردون
- `default_currency_code` (مثال المورد الصيني CNY).
- كشف الحساب يُظهر العملة الأصلية والأساسية.

### 6.7 الصناديق
- الصندوق النقدي الواحد يقبل عدة عملات؛ عملة كل حركة وسعرها ومبلغها الأصلي تُحفظ مستقلة.
- يُعرض الرصيد بحسب العملة، مع القيمة الدفترية بالعملة الأساسية؛ لا تُجمع المبالغ الأصلية لعملات مختلفة في رقم واحد.
- `cashboxes.currency_code` عملة افتراضية مقترحة للواجهة والتحويلات، وليست قيدًا على الحركات.

### 6.8 الحسابات البنكية
- نفس النمط: كل حساب بعملة ثابتة (يُربط `currency` بالكتالوج).

### 6.9 المخزون
- التقييم بالعملة الأساسية فقط (لا يتغير محرك التكلفة `StockEngine`).
- حفظ عملة الشراء والسعر الأصلي وسعر التحويل على مستوى المشتريات/حركات التكلفة.

### 6.10 التقارير
- الميزانية/قائمة الدخل/ميزان المراجعة: بالأساسي (افتراضي) أو محوّل بعملة العرض بسعر التقرير.
- تقرير المبيعات/المشتريات: عمود «الأصلية» + «بعد التحويل».
- كشف حساب العميل/المورد: بالأساسي + بالأصلية.

### 6.11 لوحة التحكم
- KPI بالأساسي؛ بطاقة «أرصدة بالعملات الأجنبية» تلخّص التعرض لكل عملة (USD, SAR...).
- `analytics`/`finance` تعرض إجماليات أساسية مع تنويه.

---

## 7. إدارة أسعار الصرف (السجل التاريخي)

- جدول `exchange_rates` **Append-only**.
- دالة `get_effective_rate(from, to, date)`:
  1. أحدث سعر بـ `effective_date <= date` للزوج المباشر.
  2. إن لم يوجد، اشتق من الزوج المعكوس (`1/rate`) أو عبر العملة الأساسية (cross rate).
  3. إن لم يوجد أي سعر → خطأ صريح (`BusinessRuleError`) عند الترحيل.
- **منع تعديل القديم:** RLS + REVOKE UPDATE/DELETE + Trigger `BEFORE UPDATE/DELETE` يرفض (`RAISE EXCEPTION`)، ما عدا `service_role` في حالات التصحيح الموثّق (يفضل لا استثناء).
- واجهة «أسعار الصرف» تعرض السجل التاريخي وتسمح بإضافة سعر جديد بتاريخ.
- **سياسة نفس التاريخ:** إما منع التكرار (UNIQUE) أو السماح بإصدار أحدث مع `created_at` كفاصل — يُوصى بـ UNIQUE على `(from, to, effective_date)`.

---

## 8. آلية تسجيل العملة الأصلية + سعر الصرف + القيمة الأساسية

- **مصدر السعر:** يُحدَّد عند إنشاء المستند (من `get_effective_rate` حسب تاريخ المستند) ويُخزَّن Snapshot على المستند.
- **الحساب:** `base_amount = round(original_amount * exchange_rate, 2)` بمنزلتين للعملة الأساسية.
- **أين يُخزَّن:** على رأس المستند (`currency_code`, `exchange_rate`) وعلى كل سطر (`original_*`, `base_*`) وعلى سطر القيد (`original_debit/credit`, `exchange_rate`, مع `debit/credit` = الأساسي).
- **التعديل:** عند تعديل فاتورة قديم سعرها يبقى كما هو إلا إذا أعاد المستخدم اختيار السعر صراحة (يُسجَّل في `invoice_editing_revisions`).
- **الحماية:** يُمنع تمرير `base_amount` من الواجهة؛ الخادم يحسبه دائماً (Zero Trust).

---

## 9. آلية احتساب فروقات العملة (Exchange Gain/Loss)

### 9.1 الفرق المحقق (Realized) — عند السداد/التحصيل
- فرق = `المبلغ المستلم بالعملة الأساسية (بسعر يوم السداد)` − `المبلغ المُطفأ بالعملة الأساسية (بسعر الفاتورة)`.
- موجب → `4912` أرباح فروق عملة؛ سالب → `5931` خسائر فروق عملة.
- يُنشأ سطر قيد تلقائي في نفس قيد السداد.
- على مستوى السداد الجزئي: يُوزَّع الفرق نسبياً.

### 9.2 الفرق غير المحقق (Unrealized) — إعادة التقييم
- تُشغَّل نهاية الفترة لكل حساب ذمم بعملة أجنبية.
- فرق = `الرصيد الأجنبي × (سعر نهاية الفترة − سعر آخر تقييم)`.
- يُرحَّل في `fx_revaluations` ويُعكس في بداية الفترة التالية.

### 9.3 الفرق من تحويل الصرافة
- إذا اختلف سعر الصرف المستخدم في التحويل عن السعر الدفتري للوعاء المصدر → سطر فرق عملة في نفس القيد.

### 9.4 التنفيذ
- منطق الحساب في **خدمة `FxService`** (NestJS) تُستدعى من `SalesService`/`TreasuryService`/`AccountingService`، لا في Triggers (التزاماً بـ ADR-008).

---

## 10. عرض التقارير بالعملة الأصلية أو الأساسية

- **بارامتر عرض:** `display_currency` في استعلامات التقارير (افتراضي = العملة الأساسية).
- **السلوك:**
  - إذا `display_currency = base` → تُجمع القيم الأساسية مباشرة (دون تحويل).
  - إذا `display_currency ≠ base` → تُحوَّل الإجماليات بسعر التقرير (سعر نهاية الفترة أو سعر الشركة المحدد في `company_settings.fx_report_policy`).
  - **عرض «الأصلية»** في تقارير المستندات: يُظهر `original_amount` + العملة لكل مستند (لا تحويل، لأن الأصل محفوظ).
- **القرار المعلّق:** سياسة سعر تحويل التقارير (سعر نهاية الفترة / المتوسط / سعر يوم التقرير) — تُثبَّت في `company_settings`.

---

## 11. الصناديق والحسابات البنكية متعددة العملات — قرار التصميم

### 11.1 القرار المعتمد: **الصندوق النقدي الواحد متعدد العملات**
- يمثل الصندوق موقعًا نقديًا واحدًا، ويسمح بحركات بأكثر من عملة دون إنشاء صندوق أو حساب محاسبي مكرر لكل عملة.
- تحفظ كل حركة `currency_code`, `exchange_rate`, `original_amount`، ويُرحّل المقابل بالعملة الأساسية إلى حساب الصندوق.
- `cashboxes.currency_code` تبقى عملة افتراضية مقترحة لواجهة الاستخدام، ولا تمنع حركة بعملة أخرى.
- الحساب البنكي أو المحفظة يبقيان بعملة ثابتة، وتُطابق الحركة مع عملة الحساب.
- يجب عرض ومراجعة النقد المتاح بحسب العملة مع المقابل بالأساسي؛ لا تُجمع مبالغ العملات الأصلية المختلفة في رصيد واحد.

### 11.2 أثر القرار
- يمكن استخدام صندوق افتراضي واحد لقبض وصرف YER وSAR وغيرهما، مع تحديد عملة كل حركة وسعرها.
- التحويل من/إلى صندوق متعدد العملات يطلب عملة المصدر والوجهة صراحةً؛ تختلف العملتان فيكون تحويل صرافة.
- الحسابات البنكية والمحافظ لا تزال تحتاج حسابًا مستقلًا لكل عملة عند البنك نفسه.

### 11.3 التحويل بين عملتين
- سند `treasury_transfer` من نوع `EXCHANGE` مع `from_currency ≠ to_currency`، `from_amount`, `to_amount`, `exchange_rate`، واحتساب فرق العملة.

---

## 12. الشاشات الجديدة والتعديلات على الشاشات الحالية

### 12.1 شاشات جديدة (تحت الإعدادات → العملات)
1. **شاشة العملات** (`/settings?section=currencies` أو `/currencies`):
   - اسم العملة، الرمز، رمز ISO، رمز العرض، عدد الكسور العشرية، نشطة؟، العملة الأساسية؟، آخر سعر صرف، تاريخ آخر تحديث.
   - إدارة العملة الأساسية (مع منع التغيير بعد وجود قيود).
2. **شاشة أسعار الصرف** (`/settings?section=exchange-rates` أو `/exchange-rates`):
   - جدول التاريخي: التاريخ | من | إلى | السعر.
   - نموذج إضافة سعر جديد (لا تعديل قديم).
3. **شاشة تحويل الصرافة** (داخل `_app.treasury.tsx` — نوع جديد من التحويل).
4. **شاشة إعادة تقييم فروق العملة** (اختيارية — نهاية الفترة).
5. **تقرير فروق العملة** (محقق/غير محقق).

### 12.2 تعديلات على الشاشات الحالية
- فاتورة المبيعات/المشتريات: حقل اختيار العملة + عرض `≈` بالعملة الأساسية.
- نموذج العميل/المورد: حقل العملة الافتراضية.
- الصناديق/الحسابات البنكية: عمود العملة.
- شاشة الإعدادات → الفواتير والعملة: العملة الأساسية تُقرأ من الكتالوج بدل النص الحر.
- القيود اليومية/الأستاذ/ميزان المراجعة/الميزانية/قائمة الدخل: عمود العملة + محوّل العرض.
- التقارير (مبيعات/مشتريات/عملاء/موردون): عمود الأصلية + بعد التحويل.
- لوحة التحكم: بطاقة تعرض أرصدة العملات الأجنبية.
- طباعة الفواتير: إظهار العملة الصحيحة للفاتورة.

---

## 13. التغييرات المطلوبة في API / Backend / Frontend / DB

### 13.1 قاعدة البيانات
- ترحيل جديد (بعد اعتماد التصميم) — إنشاء `currencies`, `exchange_rates`, `fx_revaluations*` + حسابات فروق العملة (Seed).
- `ALTER TABLE` لإضافة حقول العملة الأربعة للجداول المذكورة في §1.1 مع Backfill (`currency_code = العملة الحالية`, `exchange_rate = 1`, `original_* = base_*`).
- Triggers حماية `exchange_rates` (append-only) وRLS.

### 13.2 Backend (NestJS)
- وحدة `currency` جديدة (controller/service/repo/dto).
- تعديل `accounting` (journal lines تحمل الأصل/السعر).
- تعديل `sales`/`purchasing`/`treasury`/`expenses` لتمرير وحساب القيم الأربعة.
- خدمة `FxService` لفروقات العملة وإعادة التقييم.
- تعديل `reports` لدعم `display_currency`.
- تحديث DTOs (Zod) بحقول اختيارية متوافقة للخلف.

### 13.3 Frontend
- hooks جديدة: `useCurrencies`, `useExchangeRates`, `useEffectiveRate`, `useDisplayCurrency`.
- تحديث `useCompanyCurrency` ليقرأ العملة الأساسية من الكتالوج.
- تعديل نماذج الفواتير/المستندات + شاشات العملات/أسعار الصرف + شاشة تحويل الصرافة.
- مكوّن مشترك `CurrencyAmount` يعرض `أصلي ≈ أساسي`.

### 13.4 API
- Endpoints جديدة تحت `/api/currency/*`.
- إضافة `display_currency` في استعلامات التقارير.
- توافق خلفي: الحقول الجديدة اختيارية، والقيم الافتراضية = العملة الأساسية.

---

## 14. سيناريوهات الاختبار

### 14.1 أسعار الصرف
- إضافة سعر USD→YER بتاريخ اليوم، ثم سعر جديد بتاريخ الغد — القديم يبقى ولا يتغير.
- محاولة `UPDATE`/`DELETE` على سعر قديم → تُرفض.
- جلب السعر الفعّال لتاريخ فاتورة قديمة يعيد السعر الصحيح لتلك الفترة.
- زوج معكوس (YER→USD) وcross rate عبر العملة الأساسية.

### 14.2 الفواتير
- فاتورة مبيعات USD بسعر 2650 → `total` بالأساسي صحيح + الأصل محفوظ.
- عرض الفاتورة `100 USD ≈ 265,000 YER`.
- فاتورة مشتريات USD → تكلفة المخزون (المتوسط المرجح) بالأساسي صحيح.
- تغيير سعر الصرف بعد الفاتورة لا يغيّر الفاتورة القديمة.

### 14.3 السداد وفروقات العملة
- فاتورة USD بسعر 2600 ثم سداد بسعر 2700 → ربح فرق عملة 10,000 في `4912`.
- سداد بسعر 2500 → خسارة فرق عملة في `5931`.
- سداد جزئي → توزيع الفرق نسبياً.
- القيد متوازن بالعملة الأساسية.

### 14.4 الصناديق والتحويل
- صندوق USD رصيده 1200 USD وصندوق YER رصيده 5,400,000 — كلٌّ يعرض رصيده الحقيقي.
- محاولة قبض USD في صندوق YER → تُرفض.
- تحويل صرافة 100 USD → 265,000 YER مع القيد الصحيح وفرق العملة إن وجد.

### 14.5 المرتجعات
- مرتجع فاتورة USD يرث عملة الفاتورة وسعرها.
- مرتجع جزئي متعدد العملات.

### 14.6 التقارير
- ميزان المراجعة بالأساسي (لا يتغير عن السابق).
- تقرير مبيعات بعرض العملة الأصلية vs الأساسية.
- الميزانية/قائمة الدخل بعرض USD (بسعر التقرير).
- كشف حساب عميل USD بالأصلية والأساسية.

### 14.7 إعادة التقييم
- رصيد USD برصيد 100 وسعر قديم 2600 وسعر نهاية 2700 → ربح غير محقق 10,000، وعكس بداية الفترة التالية.

### 14.8 الرجوع للخلف والتوافق
- مستندات قديمة (Backfill) تعمل كأنها عملة أساسية بسعر 1.
- التقارير القائمة دون تغيير.

### 14.9 تعدد الشركات (استعداد)
- شركتان بعملتين أساسيتين مختلفتين، ومشاركة/فصل أسعار الصرف حسب الإعداد.

---

## 15. خطة التنفيذ المرحلية (Implementation Plan) — مرتبة بالأولوية

> لا يُبدأ التنفيذ إلا بعد اعتماد هذا التصميم وتثبيت القرارات المفتوحة (§16).

### المرحلة 0 — تثبيت القرارات والتحضير
- اعتماد أكواد حسابات فروق العملة غير المستخدمة.
- اعتماد سياسة سعر تحويل التقارير.
- اعتماد قرار «العملة الأساسية قابلة للتغيير فقط قبل أول قيد».
- جرد نهائي لكل الجداول/الاستعلامات التي تكتب مبالغ (قائمة كاملة).

### المرحلة 1 — الأساس (Schema + Seed) — أولوية قصوى
- ترحيل إنشاء `currencies`, `exchange_rates`, `fx_revaluations*` + حسابات فروق العملة.
- Seed كتالوج العملات النظامية.
- Backfill: العملة الأساسية في `company_settings` + ربط `company_bank_accounts.currency`.
- RLS + حماية Append-only.

### المرحلة 2 — إضافة حقول العملة للجداول الأساسية
- `journal_lines`, `journal_entries`, `sales_invoices/items`, `purchase_invoices/items`, `customer_ledger`, `supplier_ledger`, `cashboxes.currency_code`, `treasury_transfers`, `treasury_vouchers`, `expenses*`, `cheques_register`, `opening_balance*`.
- Backfill كل الصفوف القائمة (`currency = base`, `rate = 1`, `original = base`).
- فهارس وقيود.

### المرحلة 3 — Backend: وحدة العملات + دعم القيود
- وحدة `currency` (CRUD عملات، أسعار الصرف، `get_effective_rate`).
- تحديث `AccountingService`/Repository لقبول الأصل والسعر.
- خدمة `FxService` (فروق محققة + إعادة تقييم).

### المرحلة 4 — Backend: المبيعات والمشتريات
- تحديث `SalesService`/`PurchasingService` لاستقبال العملة والسعر، حساب الأساسي، حفظ الأصل، توليد القيد.
- تكامل `FxService` عند السداد.
- توافق DTO خلفي.

### المرحلة 5 — Backend: الخزينة والتحويل
- دعم سندات بعملة أجنبية.
- تحويل الصرافة `EXCHANGE` + فرق العملة.
- التحقق من تطابق عملة الوعاء مع العملية.

### المرحلة 6 — Frontend: الإعدادات والشاشات الجديدة
- شاشة العملات + شاشة أسعار الصرف + شاشة تحويل الصرافة + تقرير فروقات العملة.
- hooks جديدة + `CurrencyAmount`.

### المرحلة 7 — Frontend: تعديل النماذج والشاشات
- فواتير المبيعات/المشتريات، POS، العملاء/الموردين، الصناديق/البنوك.
- القيود/التقارير/لوحة التحكم (محوّل العرض).

### المرحلة 8 — التقارير متعددة العملات
- `display_currency` في التقارير + عرض الأصلي/الأساسي.
- تقرير فروقات العملة وإعادة التقييم.

### المرحلة 9 — الاختبار والتحقق الشامل
- كل سيناريوهات §14.
- اختبارات تكافؤ للعمليات القائمة (لا تتغير النتائج بالأساسي).
- تشغيل `npm run test` و`npm run lint` و`npm run backend:test`.

### المرحلة 10 — الاستعداد لتعدد الشركات
- `company_id` على الجداول الجديدة + سياسة مشاركة/فصل أسعار الصرف.
- ربط `ServerSession.companyId` في الخدمات.

---

## 16. القرارات المفتوحة والمخاطر والمتطلبات

### 16.1 قرارات تصميمية مطلوبة قبل التنفيذ
1. **أكواد حسابات فروق العملة:** تثبيت كودين غير مستخدمين (بعد جرد `accounts`).
2. **سياسة سعر تحويل التقارير:** سعر نهاية الفترة / المتوسط / سعر يوم التقرير.
3. **سياسة المرتجعات:** عملة وسعر الفاتورة الأصلية أم سعر يوم المرتجع.
4. **إمكانية تغيير العملة الأساسية:** هل تُقفل بعد أول قيد؟ (يُوصى بنعم).
5. **طريقة السداد الجزئي بغير عملة الفاتورة:** كيف تُوزَّع فروقات العملة.
6. **مشاركة أسعار الصرف بين الشركات:** مشتركة (`company_id NULL`) أم لكل شركة.

### 16.2 المخاطر
| المخاطرة | التخفيف |
|---|---|
| كسر التقارير القائمة | الإبقاء على الأرقام الحالية = العملة الأساسية؛ الحقول الجديدة موازية. |
| اختلاف تقريب بين الأصل والأساسي | تقريب موحّد بمنزلتين للأساسي + اختبارات دقيقة. |
| تعديل أسعار الصرف القديمة | حماية Append-only + REVOKE/Trigger. |
| نسيان مسار كتابة مبلغ | جرد شامل + اختبارات + مراجعة كل `INSERT/UPDATE` للمبالغ. |
| خلط عملات في القيد | تحقق صريح من توازن العملة الأصلية + سطر فرق عملة. |
| تعقيد المخزون | إبقاء التقييم بالأساسي (لا تغيير في `StockEngine`). |
| بيانات تاريخية | Backfill آمن قابل للتكرار + عدم المساس بالقيم الأصلية. |

### 16.3 المتطلبات
- اعتماد التصميم وتثبيت القرارات المفتوحة.
- نسخة احتياطية قبل أي ترحيل.
- توافق كامل مع `supabase/MIGRATIONS_RULES.md` و`ADR-008` (منطق الأعمال في الخدمات لا في الـ DB).
- تحديث `docs/decisions/DECISIONS-LOG.md` لكل قرار سلوكي.
- تحديث `route-registry.ts` و`settings-registry.ts` للشاشات الجديدة.
- تحديث `src/integrations/supabase/types.ts` بعد الترحيلات (`npm run db:types`).

---

## 17. ملحق: نموذج رياضي مبسّط

```
# عند إنشاء مستند
rate_used        = effective_rate(doc_currency, base_currency, doc_date)
base_amount      = round2(original_amount * rate_used)

# عند السداد (Realized FX)
settled_base     = round2(settled_foreign * rate_payment)
invoiced_base    = round2(settled_foreign * rate_invoice)
fx_gain_loss     = settled_base - invoiced_base
  if fx_gain_loss > 0:  credit 4912 (أرباح فروق عملة)
  if fx_gain_loss < 0:  debit  5931 (خسائر فروق عملة)

# إعادة التقييم (Unrealized FX)
fx_unrealized    = foreign_balance * (rate_period_end - rate_last_revaluation)
```

---

**الخلاصة:** التصميم يحافظ على استقرار النظام الحالي (كل الأرقام الحالية تبقى بالعملة الأساسية)، ويضيف طبقة نقد أجنبي كاملة (كتالوج عملات + سجل أسعار تاريخي + القيم الأربع + فروقات العملة + تقارير متعددة العرض + أوعية بعملة ثابتة + استعداد لتعدد الشركات) بطريقة متوافقة مع أنظمة ERP الكبيرة وملتزمة بمعمارية Vortex (Backend مركز المنطق، Migrations للـ Schema فقط).
