-- ============================================================================
-- مسحوبات المالك (Owner Drawings)
-- ----------------------------------------------------------------------------
-- المعالجة المحاسبية:
--   المسحوبات الشخصية للمالك أو الشريك ليست مصروفًا تشغيليًا، بل تخفيض لحقوق
--   الملكية. القيد الوحيد المسموح:
--       من حـ/ مسحوبات المالك (3211 أو حساب مسحوبات الشريك تحت 3100)   مدين
--         إلى حـ/ الصندوق أو البنك المسحوب منه                         دائن
--   الغرض الشخصي (إيجار سكن المالك، رسوم مدارس الأبناء، مصروف البيت...) لا
--   يُفتح له حساب مصروف في قائمة الدخل؛ يُحفظ تصنيفًا تحليليًا (purpose) مع
--   البيان والمستفيد والملاحظات، فيمكن تحليل المسحوبات دون تشويه الأرباح.
--   في نهاية السنة يُقفل رصيد المسحوبات في رأس مال المالك (3111).
--
-- الأمان:
--   • القراءة للمالك والمدير والمحاسب فقط (بيانات شخصية حساسة).
--   • لا كتابة مباشرة من العميل؛ الإنشاء والإلغاء عبر خادم NestJS داخل
--     معاملة واحدة مع القيد المحاسبي، والإلغاء بقيد عكسي لا بالحذف.
--   • ترقيم ذري عبر محرك الترقيم المركزي بالصيغة DRW-{YYYY}-{MM}-{SEQ}.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.owner_drawings (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  drawing_number         text NOT NULL,
  drawing_date           date NOT NULL,
  amount                 numeric(18,4) NOT NULL CHECK (amount > 0),
  purpose                text NOT NULL DEFAULT 'OTHER' CHECK (purpose IN (
                           'HOUSEHOLD','HOUSING','EDUCATION','MEDICAL','TRAVEL',
                           'PERSONAL_PURCHASE','PERSONAL_DEBT','CHARITY',
                           'FAMILY_SUPPORT','OTHER')),
  description            text NOT NULL CHECK (length(btrim(description)) > 0),
  beneficiary_name       text,
  reference_no           text,
  notes                  text,
  owner_account_id       uuid NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  owner_account_code     text NOT NULL,
  owner_name             text,
  cashbox_id             uuid REFERENCES public.cashboxes(id) ON DELETE RESTRICT,
  bank_account_id        uuid REFERENCES public.company_bank_accounts(id) ON DELETE RESTRICT,
  payment_method_id      text,
  settlement_account_code text NOT NULL,
  vessel_name            text,
  status                 text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','REVERSED')),
  journal_entry_id       uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  journal_entry_number   text,
  reversal_entry_id      uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  reversal_entry_number  text,
  reversal_reason        text,
  reversed_at            timestamptz,
  reversed_by            uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  request_key            text,
  created_by             uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT owner_drawings_one_vessel CHECK (
    (cashbox_id IS NOT NULL)::int + (bank_account_id IS NOT NULL)::int = 1),
  CONSTRAINT owner_drawings_reversal_consistency CHECK (
    status = 'POSTED' OR (reversal_entry_id IS NOT NULL AND reversed_at IS NOT NULL))
);

COMMENT ON TABLE public.owner_drawings IS
  'مسحوبات المالك والشركاء: تخفيض لحقوق الملكية (مدين 32xx / دائن صندوق أو بنك). الغرض تصنيف تحليلي وليس حساب مصروف.';

CREATE UNIQUE INDEX IF NOT EXISTS owner_drawings_number_unique
  ON public.owner_drawings (drawing_number);
CREATE UNIQUE INDEX IF NOT EXISTS owner_drawings_request_key_unique
  ON public.owner_drawings (request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS owner_drawings_date_idx
  ON public.owner_drawings (drawing_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS owner_drawings_account_idx
  ON public.owner_drawings (owner_account_id);

ALTER TABLE public.owner_drawings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS owner_drawings_select ON public.owner_drawings;
CREATE POLICY owner_drawings_select ON public.owner_drawings
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role) OR
    public.has_role(auth.uid(), 'manager'::public.app_role) OR
    public.has_role(auth.uid(), 'accountant'::public.app_role)
  );

-- الكتابة من الخادم فقط (service_role)؛ لا سياسات INSERT/UPDATE/DELETE للمستخدمين.
REVOKE INSERT, UPDATE, DELETE ON public.owner_drawings FROM authenticated, anon;
GRANT SELECT ON public.owner_drawings TO authenticated;
GRANT ALL ON public.owner_drawings TO service_role;

-- ترقيم مركزي
CREATE SEQUENCE IF NOT EXISTS public.owner_drawing_seq;

CREATE OR REPLACE FUNCTION public.fn_document_numbering_sequence_name(p_document_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $$
  SELECT CASE p_document_type
    WHEN 'sales_invoice'          THEN 'public.sales_invoice_seq'
    WHEN 'purchase_invoice'       THEN 'public.purchase_invoice_seq'
    WHEN 'sales_return'           THEN 'public.sales_return_seq'
    WHEN 'purchase_return'        THEN 'public.purchase_return_seq'
    WHEN 'stock_transfer'         THEN 'public.stock_transfer_seq'
    WHEN 'stock_adjustment'       THEN 'public.stock_adjustment_seq'
    WHEN 'expense'                THEN 'public.expense_reference_seq'
    WHEN 'quotation'              THEN 'public.quotation_seq'
    WHEN 'purchase_order'         THEN 'public.purchase_order_seq'
    WHEN 'goods_receipt'          THEN 'public.goods_receipt_seq'
    WHEN 'sales_order'            THEN 'public.sales_order_seq'
    WHEN 'customer_payment'       THEN 'public.customer_payment_seq'
    WHEN 'supplier_payment'       THEN 'public.supplier_payment_seq'
    WHEN 'milling_intake'         THEN 'public.milling_intake_seq'
    WHEN 'milling_service'        THEN 'public.milling_service_seq'
    WHEN 'journal_entry'          THEN 'public.journal_entry_seq'
    WHEN 'customer_receipt'       THEN 'public.customer_receipt_seq'
    WHEN 'supplier_voucher'       THEN 'public.supplier_voucher_seq'
    WHEN 'custody_receipt'        THEN 'public.custody_receipt_seq'
    WHEN 'production_order'       THEN 'public.production_order_seq'
    WHEN 'treasury_receipt_voucher' THEN 'public.treasury_receipt_voucher_seq'
    WHEN 'treasury_payment_voucher' THEN 'public.treasury_payment_voucher_seq'
    WHEN 'opening_balance'        THEN 'public.opening_balance_seq'
    WHEN 'landed_cost_voucher'    THEN 'public.landed_cost_voucher_seq'
    WHEN 'hr_advance'             THEN 'public.hr_advance_seq'
    WHEN 'hr_loan'                THEN 'public.hr_loan_seq'
    WHEN 'hr_salary_payment'      THEN 'public.hr_salary_payment_seq'
    WHEN 'hr_bonus'               THEN 'public.hr_bonus_seq'
    WHEN 'hr_deduction'           THEN 'public.hr_deduction_seq'
    WHEN 'hr_payroll_payment'     THEN 'public.hr_payroll_payment_seq'
    WHEN 'owner_drawing'          THEN 'public.owner_drawing_seq'
    ELSE NULL
  END
$$;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('owner_drawing', 'treasury', 'سند مسحوبات المالك', 'Owner Drawing Voucher', 'DRW', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

REVOKE ALL ON FUNCTION public.fn_document_numbering_sequence_name(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_document_numbering_sequence_name(text) TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.owner_drawing_seq TO authenticated, service_role;

-- Realtime: بعد تفعيل RLS فقط، فلا يصل إلا ما تسمح به سياسة القراءة.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime does not exist; skipping';
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'owner_drawings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.owner_drawings;
  END IF;
END $$;

COMMIT;
