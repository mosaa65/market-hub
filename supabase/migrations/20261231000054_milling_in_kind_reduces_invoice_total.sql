-- مقايضة أكياس العميل تُخصم من إجمالي فاتورة أجور الطحن بدل أن تُحتسب «مدفوعاً».
--
-- قبل هذا الملف: total = أجور + تعبئة − خصم (تشمل قيمة الأكياس)، و paid = نقد + رصيد + أكياس.
-- النتيجة: الفاتورة الآجلة تظهر «مدفوعة جزئياً» وكأن العميل دفع نقداً قيمة أكياسه،
-- وإجمالي الفاتورة في المبيعات لا يُظهر الخصم.
--
-- بعد هذا الملف:
--   subtotal        = أجور الخدمة + مواد التعبئة المفوترة (بلا تغيير)
--   discount        = خصم الأجور (بلا تغيير)
--   in_kind_applied = قيمة أكياس العميل — تُخصم من الإجمالي
--   total           = subtotal − discount − in_kind_applied   (الصافي المستحق نقداً أو آجلاً)
--   paid            = نقد + رصيد دائن فقط
-- القيد المحاسبي لا يتغير: مدين قناة الدفع (paid) + ذمة (total − paid) + مخزون الأكياس
-- (in_kind) = دائن الإيراد (subtotal − discount). دفتر العميل لا يتغير لأن المتبقي واحد.
BEGIN;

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
  -- المقايضة مخصومة من الإجمالي ولا تدخل paid: المدفوع فعلياً = paid − الرصيد الدائن.
  v_tendered := round(greatest(0, v_paid_gross - v_advance), 2);
  v_remaining := round(greatest(0, v_total - v_paid_gross), 2);

  IF v_method = 'split' THEN
    v_parts := v_count
      + CASE WHEN v_advance > 0 THEN 1 ELSE 0 END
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


-- قنوات دفع مستند الطحن تطابق النقد فقط: المدفوع − الرصيد المطبق.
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
    SELECT round(greatest(coalesce(si.paid, 0) - coalesce(si.advance_applied, 0), 0), 2),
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


-- ملخص فاتورة العملية يتبع الفاتورة نفسها: إجماليه صافٍ بعد المقايضة (قبل تحويل الفاتورة
-- لأن شرط «صف قديم» يُقرأ منها).
UPDATE public.milling_operation_invoices moi
   SET total = round(greatest(0, coalesce(moi.total, 0) - moi.in_kind_credit), 2)
  FROM public.sales_invoices si
 WHERE si.id = moi.sales_invoice_id
   AND coalesce(moi.in_kind_credit, 0) > 0
   AND coalesce(si.in_kind_applied, 0) > 0
   AND coalesce(si.paid, 0) >= si.in_kind_applied - 0.005
   AND coalesce(si.total, 0) >= round(coalesce(si.subtotal, 0) - coalesce(si.discount, 0), 2) - 0.005
   AND coalesce(moi.total, 0) >= round(coalesce(si.total, 0), 2) - 0.005;

-- تحويل الفواتير القائمة إلى النموذج الجديد (المتبقي total − paid لا يتغير).
UPDATE public.sales_invoices si
   SET total = round(greatest(0, coalesce(si.total, 0) - si.in_kind_applied), 2),
       paid = round(greatest(0, coalesce(si.paid, 0) - si.in_kind_applied), 2),
       payment_status = CASE
         WHEN round(greatest(0, coalesce(si.total, 0) - si.in_kind_applied), 2) <= 0.005
           THEN 'paid'::public.payment_status
         ELSE public.derive_payment_status(
           round(greatest(0, coalesce(si.paid, 0) - si.in_kind_applied), 2),
           round(greatest(0, coalesce(si.total, 0) - si.in_kind_applied), 2))
       END,
       updated_at = now()
 WHERE coalesce(si.in_kind_applied, 0) > 0
   AND coalesce(si.paid, 0) >= si.in_kind_applied - 0.005
   -- صفوف النموذج القديم فقط: paid كان يتضمن الأكياس، فالإجمالي قبلها ≥ subtotal − discount.
   AND coalesce(si.total, 0) >= round(coalesce(si.subtotal, 0) - coalesce(si.discount, 0), 2) - 0.005;

COMMENT ON COLUMN public.sales_invoices.in_kind_applied IS
  'قيمة مقايضة أكياس العميل في فاتورة أجور الطحن — مخصومة من total وليست جزءاً من paid.';

COMMIT;

NOTIFY pgrst, 'reload schema';
