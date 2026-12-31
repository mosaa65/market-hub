-- ==============================================================================
-- 20270101000017_invoice_currency_toggle.sql
--
-- مفتاح اختياري لتفعيل «عملة الفاتورة» على مستوى المستند.
--
--   • false (الافتراضي) — السلوك الحالي:
--       المبيعات: الفاتورة بالعملة الأساسية، والاختيار المتاح «عملة الدفع».
--       المشتريات: نفس السلوك (لا يظهر حقل عملة الفاتورة).
--   • true — يظهر حقل «عملة الفاتورة» مستقلًّا عن «عملة الدفع» في المبيعات والمشتريات،
--     وتُدخل أسعار البنود والخصم بعملة الفاتورة ويحوّلها الخادم للأساسي بسعرها
--     المجمّد (البنية جاهزة في الخادم من المرحلة 7/10).
--
-- الواجهة تخفي الحقول/تظهرها حسب المفتاح، وكل مسار عملة محمي على الخادم بالفعل:
-- الخادم يحوّل أسعار البنود والخصم من عملة الفاتورة إلى العملة الأساسية بسعر الصرف
-- المجمّد (saleCurrency/saleDocCurrency). فالحفظ لا يتأثر بالمفتاح — التفعيل يعرض
-- حقلًا في الواجهة تكتب فيه عملة المستند والأسعار بعملتها.
-- ==============================================================================

BEGIN;

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS invoice_currency_enabled boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.company_settings.invoice_currency_enabled IS
  'Optional toggle: enables document-currency (invoice currency) independent of payment currency in sales and purchases. false = base currency documents (payment currency only). true = invoice currency field shown and prices entered in it.';

COMMIT;