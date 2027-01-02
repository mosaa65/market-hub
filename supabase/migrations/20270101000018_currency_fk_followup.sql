-- ============================================================================
--  20270101000018_currency_fk_followup.sql
--  M-2 (تكملة) — إكمال قيود FK لعملة الجداول المتبقية التي لم يغطها 000039.
--
--  السياق: 20261231000039 أضاف FK من currency_code إلى currencies(code) لجدول
--  الحركات الرئيسية، و20270101000008 أكمل landed_cost_items/payment_splits/
--  cashier_session_lines/cashier_session_variances. بقيت جداول سطور المستندات
--  (sales_invoice_items، purchase_invoice_items، sales_return_items،
--  purchase_return_items) والأوعية (cashboxes، company_bank_accounts) بعملة
--  بلا FK إلى كتالوج currencies.
--
--  الملء: إضافة FK بعد رفض القيم اليتيمة (raises بدل التخمين). FK ليس NOT VALID
--  — يُتحقق من كل الصفوف القائمة ويُمنع إدخال عملة غير موجودة مستقبلاً.
--  لا تغيير لأنواع ولا إعادة وسم عملة. قابل للتكرار (duplicate_object مُتجاهل).
-- ============================================================================

BEGIN;

DO $$
DECLARE
  t text;
  invalid_count bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'sales_invoice_items','purchase_invoice_items',
    'sales_return_items','purchase_return_items',
    'cashboxes','company_bank_accounts'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = t AND column_name = 'currency_code'
    ) THEN
      RAISE NOTICE 'M2: public.% has no currency_code column — skipping', t;
      CONTINUE;
    END IF;

    EXECUTE format(
      'SELECT count(*) FROM public.%I x
        WHERE x.currency_code IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM public.currencies c WHERE c.code = x.currency_code)',
      t
    ) INTO invalid_count;
    IF invalid_count > 0 THEN
      RAISE EXCEPTION
        'M2: % قيمة عملة يتيمة في %؛ صححها صراحةً قبل إعادة المحاولة', invalid_count, t;
    END IF;

    BEGIN
      EXECUTE format(
        'ALTER TABLE public.%I
           ADD CONSTRAINT %I FOREIGN KEY (currency_code)
           REFERENCES public.currencies(code)',
        t, t || '_currency_code_fkey'
      );
    EXCEPTION
      WHEN duplicate_object THEN
        RAISE NOTICE 'M2: FK on % already exists — skipping', t;
    END;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;