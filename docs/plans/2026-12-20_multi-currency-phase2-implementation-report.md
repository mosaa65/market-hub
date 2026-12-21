# تقرير تنفيذ المرحلة 2 — العملات المتعددة (Documents & Backfill)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 2)
**النطاق المنفَّذ:** المرحلة 2 فقط — إضافة حقول العملة الأربعة للجداول الأساسية + Backfill. لم تُلمس وحدات Backend/Frontend.
**الحالة:** ✅ مكتملة ومُتحقَّق منها — بانتظار الموافقة للانتقال إلى المرحلة 3.

---

## 1. المنجزات

### 1.1 ترحيل قاعدة البيانات الجديد (Schema + Backfill)

**الملف:** `supabase/migrations/20261231000003_multi_currency_documents.sql`

القاعدة الحاكمة: **المبالغ الحالية تبقى دائماً بالعملة الأساسية** (حتى لا تنكسر أي تقارير/استعلامات قائمة)، وتُضاف أعمدة موازية للعملة وسعر الصرف والمبلغ الأصلي.

#### رؤوس المستندات — `currency_code` + `exchange_rate` + `base_currency_code` (+ `company_id` nullable)
| الجدول |
|---|
| `journal_entries` |
| `sales_invoices` |
| `purchase_invoices` |
| `sales_returns` |
| `purchase_returns` |
| `treasury_vouchers` |
| `expense_entries` |

#### القيود اليومية — بالإضافة إلى المبلغ الأصلي (مدين/دائن)
| الجدول | الأعمدة |
|---|---|
| `journal_lines` | `debit`/`credit` = بالأساسي (كما هي) + `currency_code`, `exchange_rate`, `original_debit`, `original_credit` |

#### سطور المستندات — أسعار/تكاليف أصلية موازية
| الجدول | الأعمدة |
|---|---|
| `sales_invoice_items` | `currency_code`, `exchange_rate`, `original_unit_price`, `original_total` |
| `purchase_invoice_items` | `currency_code`, `exchange_rate`, `original_unit_cost`, `original_total` |
| `sales_return_items` | `currency_code`, `exchange_rate`, `original_unit_price`, `original_total` |
| `purchase_return_items` | `currency_code`, `exchange_rate`, `original_unit_cost`, `original_total` |

#### دفاتر الذمم والمدفوعات
| الجدول | الأعمدة |
|---|---|
| `customer_ledger`, `supplier_ledger` | `currency_code`, `exchange_rate`, `original_amount` |
| `customer_payments`, `customer_payment_splits`, `supplier_payments` | `currency_code`, `exchange_rate`, `original_amount` |

#### الخزينة والأوعية
| الجدول | الأعمدة |
|---|---|
| `cashboxes` | `currency_code` (عملة ثابتة لكل صندوق) |
| `company_bank_accounts` | `currency_code` (مرجعي، مشتق من `currency` الحالي) |
| `treasury_transfers` | `from_currency_code`, `to_currency_code`, `from_amount`, `to_amount`, `exchange_rate`, `fx_gain_loss_amount` |
| `cheques_register` | `currency_code`, `exchange_rate`, `original_amount` |

#### الأطراف
| الجدول | الأعمدة |
|---|---|
| `customers`, `suppliers` | `default_currency_code` |

#### قيود سلامة
- 19 قيد `CHECK (exchange_rate > 0)` على كل جدول يحمل `exchange_rate` (باستثناء الأوعية `cashboxes`/`company_bank_accounts` التي بعملة ثابتة بلا سعر).
- 3 فهارس خفيفة على `currency_code` (`sales_invoices`, `purchase_invoices`, `journal_lines`).

#### Backfill (الصفوف القائمة = العملة الأساسية بسعر 1 والأصل = الأساسي)
- تُقرأ العملة الأساسية من `company_settings.currency` (افتراضي `YER` إن غير ISO).
- `journal_lines`: `original_debit = debit`, `original_credit = credit`, `currency_code = base`.
- سطور الفواتير/المرتجعات: `original_*` من القيم الحالية.
- دفاتر الذمم: `original_amount = debit + credit`؛ المدفوعات: `original_amount = amount`.
- `cashboxes`: `currency_code = base`؛ `company_bank_accounts`: `currency_code` مشتق من `currency` إن كان ISO.
- `customers`/`suppliers`: `default_currency_code = base`.
- `treasury_transfers`: العملتان الطرفيتان = base، `from_amount/to_amount = amount`، `exchange_rate = 1`.

### 1.2 توثيق الأعمدة
- `COMMENT ON COLUMN` للمعنى المحاسبي لكل حقل حساس (debit/credit بالأساسي، original_* بالعملة الأصلية، exchange_rate مجمّد، عملة الصندوق/البنك ثابتة، العملة الافتراضية للطرف).

---

## 2. التحقق (Verification)

- ✅ **فحص ترتيب الترحيلات:** `node scripts/checks/check-migrations-order.mjs` — نجح (115 ملفاً سليماً).
- ✅ **تطبيق فعلي على القاعدة المحلية (Docker / `supabase_admin`) داخل معاملة ثم ROLLBACK** (لا تغيير دائم):
  - الجداول الأربعة من المرحلة 1 أُنشئت، والحسابان `4913`/`5711` موجودان، و19 عملة.
  - **جميع الأعمدة الجديدة موجودة** (`MISSING_COLS = 0` على قائمة 16 كشفاً).
  - 19 قيد `_exchange_rate_positive` موجود.
  - إعادة تشغيل الترحيل مرتين دون خطأ (Idempotent).
- ✅ **اختبار Backfill بمستندات عيّنة** (داخل معاملة مع ROLLBACK):
  - سطر دفتر عميل مدين 500 → `original_amount = 500.00`.
  - عميل جديد → `default_currency_code = 'YER'`.
  - صندوق جديد → `currency_code = 'YER'`.
- ✅ **القاعدة المحلية مُستعادة لحالتها الأصلية** بعد الاختبارات (`accounts = 0`، لا جداول `fx`، لا أعمدة جديدة) — تأكيد أن كل الاختبارات كانت داخل معاملات متراجعة.
  - ملاحظة: أثناء التحقق الأول حدث COMMIT عابر (بسبب غلاف `BEGIN/COMMIT` داخل بذرة دليل الحسابات). أُعيدت القاعدة لحالتها الأصلية بالكامل (حذف الحسابات المزروعة والجداول/الأعمدة المضافة)، ثم أُعيد التحقق بطريقة آمنة (تجريد الأغلفة) داخل معاملة واحدة مع ROLLBACK.
- حُذفت جميع السكربتات/الملفات المؤقتة وملفات `/tmp` داخل الحاوية بعد الانتهاء.

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| أين تُخزَّن القيمة الأساسية | الأعمدة الحالية (`total`, `debit`, `credit`, `amount`) تبقى = الأساسي | الحقول الجديدة موازية للأصل — لا كسر للتقارير القائمة. |
| مستوى عملة الرأس | عملة واحدة لكل مستند (الرأس) | لا خلط عملات داخل مستند واحد. |
| `treasury_vouchers` | أُضيف `original_amount` + `currency_code` + `exchange_rate` | لسندات بعملة أجنبية. |
| محاذاة `expense_entries.currency` | أُضيف `currency_code` مشتق من النص الحالي إن كان ISO | التوافق مع الحقل النصي القديم. |
| `company_bank_accounts` | أُضيف `currency_code` بجانب `currency` | الربط بالكتالوج دون حذف القديم. |
| قيود `exchange_rate > 0` | أُضيفت على كل جدول يحمل `exchange_rate` | الأوعية مستثناة (عملة ثابتة بلا سعر). |

---

## 4. ما تبقى (المراحل اللاحقة — لم تُنفَّذ عمداً)

- **المرحلة 3:** Backend — وحدة `currency` + دعم القيود (`AccountingService` يقبل الأصل/السعر) + خدمة `FxService`.
- **المرحلة 4:** Backend — المبيعات والمشتريات.
- **المرحلة 5:** Backend — الخزينة والتحويل (سند تحويل صرافة).
- **المرحلة 6–7:** Frontend — شاشات العملات/أسعار الصرف/تحويل الصرافة + تعديل النماذج.
- **المرحلة 8:** التقارير متعددة العملات.
- **المرحلة 9:** الاختبار الشامل.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

> ملاحظة: لم تُكتب بعد أي شيفرة تكتب الأعمدة الجديدة؛ حتى إنجاز المرحلة 3–4 تعمل كل المسارات الحالية كما هي (الأعمدة تأخذ قيمها الافتراضية). هذا مقصود: الترحيلات السابقة واللاحقة متوافقة إلى الأمام.

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `supabase/migrations/20261231000003_multi_currency_documents.sql` | جديد — ترحيل |
| `docs/plans/2026-12-20_multi-currency-phase2-implementation-report.md` | جديد — هذا التقرير |

---

## 6. متطلبات قبل التطبيق على بيئة حقيقية

- تطبيق الترحيل عبر المجمّع التراكمي المعتاد (`db:selfhosted:push:local` أو ما يقابلها في الإنتاج) — **لم يُطبَّق على أي قاعدة دائمة في هذا العمل**.
- تحديث أنواع TypeScript المولّدة (`npm run db:types`) بعد التطبيق.
- مراجعة Backfill على نسخة من قاعدة الإنتاج قبل الاعتماد (الترحيل قابل للتكرار).

---

**انتهت المرحلة 2.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 3 (Backend: وحدة `currency` + دعم القيود + خدمة `FxService`)**.
