-- Split payment integrity: post-issue settlements and allocation-only parts.
--
-- 1) The split tender rows (customer_payment_splits / payment_splits) describe
--    what was tendered when the document was issued or edited. Later
--    settlements (receipts, supplier payments, returns, voucher reversals)
--    change only `paid` / `payment_status` / `status` and are tracked in their
--    own allocation tables. Re-checking `paid - advance_applied` against the
--    issue-time tenders after such a settlement rejected every collection of a
--    split invoice's remainder ("Split tender total must equal document paid").
--    Those updates are now recognised and skipped; any change to the
--    document's issue-time payment facts (method, total, applied advance,
--    revision) is still fully validated.
-- 2) A split may combine one real tender with allocation-only parts (from the
--    party's credit balance and/or deferred to the party account). Such parts
--    are not tender rows, so "at least two tender rows" wrongly rejected
--    "cash + deferred" or "credit balance + deferred". The rule now counts
--    parts: tender rows + applied advance + deferred remainder >= 2.
-- 3) Messages are Arabic.
-- The function reads the document's committed state (deferred trigger), so
-- the advance applied after insert in the same transaction is included.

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
  v_tendered numeric;
  v_remaining numeric;
  v_parts integer;
  v_count integer;
  v_split_total numeric;
  v_single_method text;
BEGIN
  -- Post-issue settlement: only paid/payment_status/status/updated_at moved.
  IF TG_OP = 'UPDATE'
     AND (v_old ->> 'payment_method') IS NOT DISTINCT FROM (v_new ->> 'payment_method')
     AND (v_old ->> 'total') IS NOT DISTINCT FROM (v_new ->> 'total')
     AND (v_old ->> 'advance_applied') IS NOT DISTINCT FROM (v_new ->> 'advance_applied')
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

  -- Document deleted later in the same transaction: nothing to validate.
  IF v_cur IS NULL THEN
    RETURN NEW;
  END IF;

  v_method := v_cur ->> 'payment_method';
  v_total := round(coalesce((v_cur ->> 'total')::numeric, 0), 2);
  v_paid_gross := round(coalesce((v_cur ->> 'paid')::numeric, 0), 2);
  v_advance := round(coalesce((v_cur ->> 'advance_applied')::numeric, 0), 2);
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

-- New invoices were inserted with the column default payment_status ('unpaid')
-- even when partly or fully paid in cash; only later settlements re-derived it.
-- The backend now derives it on insert; realign existing rows once.
UPDATE public.sales_invoices
   SET payment_status = public.derive_payment_status(paid, total)
 WHERE payment_status IS DISTINCT FROM public.derive_payment_status(paid, total);

UPDATE public.purchase_invoices
   SET payment_status = public.derive_payment_status(paid, total)
 WHERE payment_status IS DISTINCT FROM public.derive_payment_status(paid, total);
