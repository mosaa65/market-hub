-- مواد التعبئة في عمليات الطحن + مقايضة أكياس العميل (تسوية عينية على فاتورة الطحن).
--
-- 1) milling_operation_packaging: سطر لكل مادة تعبئة صُرفت من مخزون المنشأة في عملية طحن
--    (أكياس/شوالات/خيوط…) أو لكل أكياس استُلمت من العميل مقابل قيمة تُخصم من فاتورته.
--    - ISSUED + BILLED   : صُرفت من المخزون وفُوترت للعميل كبند بضاعة في فاتورة الطحن
--                          (إيراد 4111 / تكلفة بضاعة مباعة 5111 بمصدر الفاتورة نفسها).
--    - ISSUED + INCLUDED : صُرفت ضمن الخدمة بلا سعر (تكلفة خدمة الطحن 5354 / مخزون 1315).
--    - RECEIVED + EXCHANGE: أكياس العميل دخلت مخزون المنشأة بالقيمة المتفق عليها
--                          (مدين المخزون 1315 داخل قيد الفاتورة بدل النقد/الذمة).
--    التكلفة الفعلية لكل سطر تُحفظ بدقة 9 منازل حتى يعود العكس بالتكلفة نفسها حرفياً.
-- 2) sales_invoices.in_kind_applied: الجزء المسدَّد من الفاتورة عيناً (أكياس العميل). يدخل
--    في paid حتى تكون حالة السداد والمتبقي صحيحة، ويُستثنى من قنوات الدفع النقدية.
-- 3) فحص الدفع المجزأ وقنوات دفع مستند الطحن يطرحان التسوية العينية من المدفوع،
--    وحارس الحقول المالية يمنع تعديل in_kind_applied مباشرة.
-- 4) milling_operation_invoices: إجمالي مواد التعبئة المفوترة وقيمة المقايضة لكل عملية.

BEGIN;

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS in_kind_applied numeric(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sales_invoices_in_kind_applied_nonnegative'
  ) THEN
    ALTER TABLE public.sales_invoices
      ADD CONSTRAINT sales_invoices_in_kind_applied_nonnegative CHECK (in_kind_applied >= 0);
  END IF;
END $$;

COMMENT ON COLUMN public.sales_invoices.in_kind_applied IS
  'الجزء المسدد عيناً (مثل أكياس العميل في الطحن). مشمول في paid ومستثنى من قنوات الدفع.';

ALTER TABLE public.milling_operation_invoices
  ADD COLUMN IF NOT EXISTS packaging_total numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS in_kind_credit numeric(14,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.milling_operation_packaging (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id uuid NOT NULL,
  operation_number text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  warehouse_id uuid NOT NULL REFERENCES public.warehouses(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  direction text NOT NULL CHECK (direction IN ('ISSUED', 'RECEIVED')),
  billing text NOT NULL CHECK (billing IN ('BILLED', 'INCLUDED', 'EXCHANGE')),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(24,9) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  total_cost numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  unit_price numeric(24,9) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (line_total >= 0),
  sales_invoice_id uuid REFERENCES public.sales_invoices(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  CONSTRAINT milling_operation_packaging_kind CHECK (
    (direction = 'ISSUED' AND billing IN ('BILLED', 'INCLUDED'))
    OR (direction = 'RECEIVED' AND billing = 'EXCHANGE')
  ),
  CONSTRAINT milling_operation_packaging_included_unpriced CHECK (
    billing <> 'INCLUDED' OR (unit_price = 0 AND line_total = 0)
  )
);

CREATE INDEX IF NOT EXISTS idx_milling_operation_packaging_operation
  ON public.milling_operation_packaging(operation_id)
  WHERE reversed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_milling_operation_packaging_product
  ON public.milling_operation_packaging(product_id, created_at);

ALTER TABLE public.milling_operation_packaging ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS milling_operation_packaging_read ON public.milling_operation_packaging;
CREATE POLICY milling_operation_packaging_read
  ON public.milling_operation_packaging
  FOR SELECT TO authenticated
  USING (public.can_view_milling());
GRANT SELECT ON TABLE public.milling_operation_packaging TO authenticated;
GRANT ALL ON TABLE public.milling_operation_packaging TO service_role;

-- فحص الدفع المجزأ: نفس دالة 20261231000004 مع طرح التسوية العينية من المدفوع.
CREATE OR REPLACE FUNCTION public.assert_split_payment_document_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_document_id uuid := (to_jsonb(NEW) ->> 'id')::uuid;
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END;
  v_cur jsonb;
  v_method text;
  v_total numeric;
  v_paid_gross numeric;
  v_advance numeric;
  v_in_kind numeric;
  v_tendered numeric;
  v_remaining numeric;
  v_parts integer;
  v_count integer;
  v_split_total numeric;
  v_single_method text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (v_old ->> 'payment_method') IS NOT DISTINCT FROM (v_new ->> 'payment_method')
     AND (v_old ->> 'total') IS NOT DISTINCT FROM (v_new ->> 'total')
     AND (v_old ->> 'advance_applied') IS NOT DISTINCT FROM (v_new ->> 'advance_applied')
     AND (v_old ->> 'in_kind_applied') IS NOT DISTINCT FROM (v_new ->> 'in_kind_applied')
     AND (v_old ->> 'revision_count') IS NOT DISTINCT FROM (v_new ->> 'revision_count')
     AND (v_old ->> 'customer_id') IS NOT DISTINCT FROM (v_new ->> 'customer_id')
     AND (v_old ->> 'supplier_id') IS NOT DISTINCT FROM (v_new ->> 'supplier_id') THEN
    RETURN NEW;
  END IF;

  IF TG_ARGV[0] = 'sales' THEN
    SELECT to_jsonb(si) INTO v_cur FROM public.sales_invoices si WHERE si.id = v_document_id;
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.customer_payment_splits
     WHERE invoice_id = v_document_id;
  ELSIF TG_ARGV[0] = 'purchases' THEN
    SELECT to_jsonb(pi) INTO v_cur FROM public.purchase_invoices pi WHERE pi.id = v_document_id;
    SELECT count(*), round(coalesce(sum(amount), 0), 2), min(method::text)
      INTO v_count, v_split_total, v_single_method
      FROM public.payment_splits
     WHERE document_type = 'purchase_invoice'
       AND document_id = v_document_id;
  ELSE
    RAISE EXCEPTION 'نوع مستند غير معروف لفحص الدفع المجزأ: %', TG_ARGV[0]
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF v_cur IS NULL THEN
    RETURN NEW;
  END IF;

  v_method := v_cur ->> 'payment_method';
  v_total := round(coalesce((v_cur ->> 'total')::numeric, 0), 2);
  v_paid_gross := round(coalesce((v_cur ->> 'paid')::numeric, 0), 2);
  v_advance := round(coalesce((v_cur ->> 'advance_applied')::numeric, 0), 2);
  v_in_kind := round(coalesce((v_cur ->> 'in_kind_applied')::numeric, 0), 2);
  v_tendered := round(greatest(0, v_paid_gross - v_advance - v_in_kind), 2);
  v_remaining := round(greatest(0, v_total - v_paid_gross), 2);

  IF v_method = 'split' THEN
    v_parts := v_count
      + CASE WHEN v_advance > 0 THEN 1 ELSE 0 END
      + CASE WHEN v_in_kind > 0 THEN 1 ELSE 0 END
      + CASE WHEN v_remaining > 0 THEN 1 ELSE 0 END;
    IF v_parts < 2 THEN
      RAISE EXCEPTION 'الدفع المجزأ يتطلب جزأين على الأقل (قنوات دفع أو رصيد دائن أو آجل)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_split_total <> v_tendered THEN
      RAISE EXCEPTION 'مجموع قنوات الدفع (%) لا يطابق المبلغ المدفوع فعلياً في المستند (%)',
        v_split_total, v_tendered
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF v_count = 1 AND v_split_total = v_tendered AND v_single_method = v_method THEN
    RETURN NEW;
  END IF;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'قنوات الدفع المتعددة تتطلب أن تكون طريقة دفع المستند «مجزأ»'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;


-- قنوات دفع مستند الطحن تطابق النقد فقط: المدفوع − الرصيد المطبق − التسوية العينية.
-- (نفس تعريف 20261216000002 مع طرح in_kind_applied.)
CREATE OR REPLACE FUNCTION public.assert_payment_splits_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_split_total numeric := 0;
  v_paid numeric;
  v_total numeric;
  v_document_type text;
  v_document_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_document_type := OLD.document_type;
    v_document_id := OLD.document_id;
  ELSE
    v_document_type := NEW.document_type;
    v_document_id := NEW.document_id;
  END IF;

  SELECT round(coalesce(sum(amount), 0), 2)
    INTO v_split_total
    FROM public.payment_splits
   WHERE document_type = v_document_type
     AND document_id = v_document_id;

  IF v_document_type = 'purchase_invoice' THEN
    SELECT round(greatest(coalesce(pi.paid, 0) - coalesce(pi.advance_applied, 0), 0), 2),
           pi.total
      INTO v_paid, v_total
      FROM public.purchase_invoices pi
     WHERE pi.id = v_document_id;
  ELSE
    SELECT round(greatest(coalesce(si.paid, 0) - coalesce(si.advance_applied, 0)
                          - coalesce(si.in_kind_applied, 0), 0), 2),
           si.total
      INTO v_paid, v_total
      FROM public.milling_service_documents d
      JOIN public.sales_invoices si ON si.id = d.sales_invoice_id
     WHERE d.id = v_document_id;
  END IF;

  IF v_total IS NULL THEN
    RAISE EXCEPTION 'Record the document before its payment split';
  END IF;
  IF v_split_total > round(v_total, 2) THEN
    RAISE EXCEPTION 'Payment split total (%) exceeds the document total (%)',
      v_split_total, round(v_total, 2);
  END IF;
  IF v_split_total <> round(coalesce(v_paid, 0), 2) THEN
    RAISE EXCEPTION 'Payment split total (%) does not match the paid amount (%)',
      v_split_total, round(coalesce(v_paid, 0), 2);
  END IF;

  RETURN NULL;
END;
$$;

-- التسوية العينية حقل مالي: لا تُعدَّل مباشرة على فاتورة غير مسودة.
-- (نفس تعريف 20261223000001 مع إضافة in_kind_applied.)
CREATE OR REPLACE FUNCTION public.tg_guard_invoice_financial_immutability()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF current_user IN ('service_role', 'postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  IF OLD.status IS DISTINCT FROM 'draft'::public.invoice_status THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);

    IF (v_new ->> 'status') IS DISTINCT FROM (v_old ->> 'status')
       OR (v_new ->> 'payment_status') IS DISTINCT FROM (v_old ->> 'payment_status')
       OR (v_new -> 'subtotal') IS DISTINCT FROM (v_old -> 'subtotal')
       OR (v_new -> 'discount') IS DISTINCT FROM (v_old -> 'discount')
       OR (v_new -> 'tax') IS DISTINCT FROM (v_old -> 'tax')
       OR (v_new -> 'total') IS DISTINCT FROM (v_old -> 'total')
       OR (v_new -> 'paid') IS DISTINCT FROM (v_old -> 'paid')
       OR (v_new -> 'advance_applied') IS DISTINCT FROM (v_old -> 'advance_applied')
       OR (v_new -> 'in_kind_applied') IS DISTINCT FROM (v_old -> 'in_kind_applied')
       OR (v_new ->> 'customer_id') IS DISTINCT FROM (v_old ->> 'customer_id')
       OR (v_new ->> 'supplier_id') IS DISTINCT FROM (v_old ->> 'supplier_id')
       OR (v_new ->> 'warehouse_id') IS DISTINCT FROM (v_old ->> 'warehouse_id')
       OR (v_new ->> 'payment_method') IS DISTINCT FROM (v_old ->> 'payment_method')
       OR (v_new ->> 'payment_method_id') IS DISTINCT FROM (v_old ->> 'payment_method_id')
       OR (v_new ->> 'cashbox_id') IS DISTINCT FROM (v_old ->> 'cashbox_id')
       OR (v_new ->> 'bank_account_id') IS DISTINCT FROM (v_old ->> 'bank_account_id') THEN
      RAISE EXCEPTION
        'Direct modification of financial fields on non-draft invoice (%) is forbidden; use backend service endpoints',
        OLD.invoice_number
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;

NOTIFY pgrst, 'reload schema';
