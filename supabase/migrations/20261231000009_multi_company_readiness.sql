-- ============================================================================
-- 20261231000009_multi_company_readiness.sql
-- نطاق: العملات المتعددة — المرحلة 10: الاستعداد لتعدد الشركات (Multi-Company Readiness)
-- ----------------------------------------------------------------------------
-- المخطط فقط (ADR-008). لا منطق عمل هنا؛ اختيار السعر حسب الشركة وسياسة
-- المشاركة/الفصل يعيش في الباك إند (CurrencyService / core/company/company-policy).
--
-- ما يضيفه هذا الترحيل:
--   1) سياسة تشارك أسعار الصرف للمنشأة: company_settings.fx_rate_sharing
--      ('SHARED' الافتراضي | 'ISOLATED' عزل كل شركة) — مضاف كعمود متسامح إلى
--      الأمام مع CHECK للقيمتين.
--   2) فهارس/قيود مساعدة على company_id للجداول الجديدة والرؤوس المالية
--      (exchange_rates, fx_revaluations, journal_entries, sales_invoices,
--      purchase_invoices, sales_returns, purchase_returns, treasury_vouchers,
--      expense_entries) لتسريع الاستعلامات المقيّدة بشركة.
--   3) توثيق المعنى: company_id NULL = المنشأة/السياق الحالي الأحادي (مشترك).
--
-- ملاحظات:
--   * لا تغيير على أي كائن قائم غيرهذا العمود الإضافي والفهارس الخفيفة.
--   * قابل للتكرار (IF NOT EXISTS) ومتوافق إلى الأمام.
--   * لا يُعاد تسمية/حذف أي شيء؛ لا بيانات تشغيلية هنا.
-- ============================================================================

BEGIN;

-- ── 1) سياسة تشارك أسعار الصرف (SHARED افتراضي / ISOLATED) ──────────────────
ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS fx_rate_sharing text NOT NULL DEFAULT 'SHARED';

COMMENT ON COLUMN public.company_settings.fx_rate_sharing IS
  'سياسة تشارك أسعار الصرف بين الشركات (المرحلة 10): SHARED = الأسعار المشتركة (company_id NULL) متاحة لكل الشركات مع تفضيل أسعار الشركة الخاصة؛ ISOLATED = كل شركة ترى أسعارها الخاصة فقط.';

DO $fx_sharing_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'company_settings_fx_rate_sharing_check'
  ) THEN
    ALTER TABLE public.company_settings
      ADD CONSTRAINT company_settings_fx_rate_sharing_check
      CHECK (fx_rate_sharing IN ('SHARED', 'ISOLATED'));
  END IF;
END;
$fx_sharing_check$;

-- ── 2) فهارس company_id (خفيفة، للاستعداد لتعدد الشركات) ───────────────────
-- جداول العملة الجديدة (company_id nullable — NULL = مشترك/المنشأة الحالية).
CREATE INDEX IF NOT EXISTS ix_exchange_rates_company
  ON public.exchange_rates (company_id, from_currency, to_currency, effective_date DESC);

CREATE INDEX IF NOT EXISTS ix_fx_revaluations_company_date
  ON public.fx_revaluations (company_id, revaluation_date DESC);

-- رؤوس المستندات المالية التي تحمل company_id (أُضيف في المرحلة 2).
CREATE INDEX IF NOT EXISTS ix_journal_entries_company
  ON public.journal_entries (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_sales_invoices_company
  ON public.sales_invoices (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_purchase_invoices_company
  ON public.purchase_invoices (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_sales_returns_company
  ON public.sales_returns (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_purchase_returns_company
  ON public.purchase_returns (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_treasury_vouchers_company
  ON public.treasury_vouchers (company_id) WHERE company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_expense_entries_company
  ON public.expense_entries (company_id) WHERE company_id IS NOT NULL;

-- ── 3) توثيق معنى company_id على الجداول الجديدة/الرؤوس ────────────────────
COMMENT ON COLUMN public.exchange_rates.company_id IS
  'معرّف الشركة (المرحلة 10): NULL = سعر مشترك بين الشركات؛ قيمة = سعر خاص بتلك الشركة يُفضّل على المشترك (أو يُستخدم وحده عند سياسة ISOLATED).';
COMMENT ON COLUMN public.fx_revaluations.company_id IS
  'معرّف الشركة (المرحلة 10): NULL = المنشأة الحالية الأحادية؛ قيمة = إعادة تقييم خاصة بشركة.';
COMMENT ON COLUMN public.journal_entries.company_id IS
  'معرّف الشركة (المرحلة 10): NULL = المنشأة الحالية الأحادية (مشترك)؛ قيمة = قيد خاص بشركة.';
COMMENT ON COLUMN public.sales_invoices.company_id IS
  'معرّف الشركة (المرحلة 10): NULL = المنشأة الحالية الأحادية (مشترك)؛ قيمة = فاتورة خاصة بشركة.';
COMMENT ON COLUMN public.purchase_invoices.company_id IS
  'معرّف الشركة (المرحلة 10): NULL = المنشأة الحالية الأحادية (مشترك)؛ قيمة = فاتورة شراء خاصة بشركة.';

COMMIT;
NOTIFY pgrst, 'reload schema';
