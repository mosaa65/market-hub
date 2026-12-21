# تقرير تنفيذ المرحلة 1 — العملات المتعددة (Multi-Currency Foundation)

**التاريخ:** 2026-12-20
**المرجع:** `docs/plans/2026-12-20_plan_multi-currency-erp-design-ar.md` (قسم §15، المرحلة 1)
**النطاق المنفَّذ:** المرحلة 1 فقط — الأساس: schema + seed. لم تُلمس أي وحدة Backend/Frontend ولا أي جداول مستندات.
**الحالة:** ✅ مكتملة ومُتحقَّق منها — بانتظار الموافقة للانتقال إلى المرحلة 2.

---

## 1. المنجزات

### 1.1 ترحيل قاعدة البيانات الجديد (Schema فقط)

**الملف:** `supabase/migrations/20261231000002_multi_currency_foundation.sql`

تم إنشاء:

| الكائن | الوصف |
|---|---|
| `public.currencies` | كتالوج العملات (ISO 4217): `code` (PK, 3 أحرف كبيرة)، `name_ar`، `name_en`، `symbol`، `decimal_places (0..6)`، `is_active`، `is_system`، `sort_order`، تواريخ. مع RLS: قراءة لـ `is_staff`، كتابة لـ `owner/manager`. |
| `public.exchange_rates` | سجل أسعار الصرف التاريخي **Append-only**: `from_currency`، `to_currency`، `rate (>0)`، `effective_date`، `source`، `company_id` (nullable — مشترك)، `created_by`. فهرس فريد `(from,to,effective_date,coalesce(company_id,0…))`. قراءة لـ `is_staff`، والكتابة **لـ service_role فقط**. |
| `public.fx_revaluations` | رأس إعادة تقييم فروق العملة غير المحققة: `revaluation_date`، `status (DRAFT/POSTED/REVERSED)`، `journal_entry_id`، `total_gain`، `total_loss`، `company_id`. قراءة `can_read_finance`، كتابة من الخادم. |
| `public.fx_revaluation_lines` | سطور إعادة التقييم: `account_id`، `partner_type/id`، `currency_code`، `foreign_balance`، `old_rate`، `new_rate`، `base_before/after`، `gain_loss`. قراءة `can_read_finance`، كتابة من الخادم. |
| حساب `4913` | **أرباح فروق العملة** (REVENUE) تحت `4900` — جديد. |
| حساب `5711` | **خسائر فروق العملة** (EXPENSE) — موجود أصلاً، تم التحقق فقط منه. |

### 1.2 حارس Append-only

- دالة `public.tg_exchange_rates_append_only()` + trigger `BEFORE UPDATE OR DELETE` ترفض أي تعديل/حذف على `exchange_rates` (`ERRCODE = restrict_violation`)، مع رسالة إرشادية تُطلب إدخال سعر جديد بتاريخ لاحق.

### 1.3 بذرة كتالوج العملات (Seed)

**الملف:** `supabase/seeds/01_system/14_currencies.sql`

- 19 عملة نظامية (`is_system=true`) شائعة في اليمن والخليج والتجارة الخارجية: YER, USD, SAR, AED, EUR, GBP, CNY, OMR, KWD, QAR, BHD, JOD, EGP, TRY, INR, JPY, CHF, CAD, AUD.
- `decimal_places` صحيح لكل عملة (OMR/KWD/BHD/JOD = 3، JPY = 0، البقية = 2).
- ثابتة (`ON CONFLICT (code) DO NOTHING`) + تحقق ذاتي أن العملات الأساسية الشائعة موجودة.
- **لا هوية شركة في البذرة** (العملة الأساسية تبقى في `company_settings.currency`).

### 1.4 تسجيل البذرة

- إضافة `./seeds/01_system/14_currencies.sql` إلى `supabase/config.toml` ضمن `[db.seed].sql_paths`.

---

## 2. التحقق (Verification)

- ✅ **فحص ترتيب الترحيلات:** `node scripts/checks/check-migrations-order.mjs` — نجح (الأسماء والإصدارات والمعاملات سليمة).
- ✅ **تطبيق فعلي على قاعدة محلية داخل معاملة ثم ROLLBACK** (لا تغيير دائم):
  - إنشاء الجداول الأربعة بنجاح.
  - الحسابان `4913` و`5711` موجودان وصحيحان.
  - 19 عملة مُدخلة (رُدّت مع التراجع).
  - حارس Append-only رفض `UPDATE` على `exchange_rates` (`APPEND_ONLY_BLOCKED: true`).
  - الترحيل والبذرة قابلان للتكرار (شُغِّلا مرتين دون خطأ).
- تم حذف سكربتات التحقق المؤقتة بعد الانتهاء (لم تبقَ ملفات مؤقتة في المستودع).

---

## 3. القرارات المُتخذة في هذه المرحلة

| القرار | القيمة | الملاحظة |
|---|---|---|
| كود أرباح فروق العملة | `4913` تحت `4900` | `4911/4912` مستخدمان. |
| كود خسائر فروق العملة | `5711` (موجود) | لم نُنشئه؛ تحققنا منه فقط. |
| حماية أسعار الصرف | Append-only عبر trigger | الكتابة من الخادم فقط (`service_role`). |
| `company_id` | عمود nullable على الجداول الجديدة | NULL = مشترك (تمهيد لتعدد الشركات). |
| العملة الأساسية | تبقى في `company_settings.currency` | لم نعدّل `company_settings` في هذه المرحلة. |
| إصدار الترحيل | `20261231000002` | لأن `20261231000001` مستخدم بالفعل (`revoke_units_guard_direct_execute`). |

---

## 4. ما تبقى (المراحل اللاحقة — لم تُنفَّذ عمداً)

- **المرحلة 2:** إضافة حقول العملة الأربعة للجداول الأساسية (`journal_lines`, `journal_entries`, `sales_invoices/items`, `purchase_invoices/items`, `customer_ledger`, `supplier_ledger`, `cashboxes.currency_code`, `treasury_transfers`, `treasury_vouchers`, `expenses*`, `cheques_register`, `opening_balance*`) + Backfill.
- **المرحلة 3:** Backend — وحدة `currency` + دعم القيود + خدمة `FxService`.
- **المرحلة 4:** Backend — المبيعات والمشتريات.
- **المرحلة 5:** Backend — الخزينة والتحويل.
- **المرحلة 6–7:** Frontend — الشاشات الجديدة وتعديل النماذج.
- **المرحلة 8:** التقارير متعددة العملات.
- **المرحلة 9:** الاختبار الشامل.
- **المرحلة 10:** الاستعداد لتعدد الشركات.

---

## 5. الملفات المتأثرة في هذه المرحلة

| الملف | النوع |
|---|---|
| `supabase/migrations/20261231000002_multi_currency_foundation.sql` | جديد — ترحيل |
| `supabase/seeds/01_system/14_currencies.sql` | جديد — بذرة |
| `supabase/config.toml` | تعديل — تسجيل البذرة |
| `docs/plans/2026-12-20_multi-currency-phase1-implementation-report.md` | جديد — هذا التقرير |

---

## 6. متطلبات قبل التطبيق على بيئة حقيقية

- تطبيق الترحيل عبر المجمّع التراكمي المعتاد (`db:selfhosted:push:local` أو ما يقابلها في بيئة الإنتاج) — **لم يُطبَّق على أي قاعدة دائمة في هذا العمل** (التحقق كان داخل معاملة مع تراجع).
- نقل ملف الترحيل إلى بيئة الإنتاج/السحابة بحسب خطوة الإصدار المعتادة.
- تحديث أنواع TypeScript المولّدة (`npm run db:types`) بعد تطبيق الترحيل على القاعدة المستهدفة.

---

**انتهت المرحلة 1.** ⏸ في انتظار موافقتك للانتقال إلى **المرحلة 2 (إضافة حقول العملة للجداول الأساسية + Backfill)**.
