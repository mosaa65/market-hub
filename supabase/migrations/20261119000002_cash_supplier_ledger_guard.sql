-- ============================================================================
-- 20261119000002_cash_supplier_ledger_guard.sql
--
-- حماية المورد النقدي للنظام من قيود دفتر الأستاذ الوسيطة التي تسبب خطأ
-- 'The system cash supplier must keep a zero balance'.
-- المورد النقدي للنظام مشترياته نقدية وفورية دائمًا ورصيده دائمًا صفر،
-- ولا يحمل ذممًا دائنة في دفتر الأستاذ العام (حساب 2111 لا يُمس في الشراء النقدي).
-- ============================================================================

BEGIN;

-- 1. تحديث مُشغّل فواتير المشتريات لاستثناء المورد النقدي من قيود دفتر الأستاذ
CREATE OR REPLACE FUNCTION public.trg_purchase_invoice_to_supplier_ledger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_is_system boolean;
BEGIN
  IF NEW.supplier_id IS NOT NULL THEN
    SELECT is_system INTO v_is_system FROM public.suppliers WHERE id = NEW.supplier_id;
    -- المورد النقدي للنظام لا يسجل له ذمم في دفتر أستاذ الموردين لأن مشترياته نقدية ورصيده دائمًا صفر
    IF coalesce(v_is_system, false) = true THEN
      RETURN NEW;
    END IF;

    -- إثبات حركة استحقاق الفاتورة (Credit للمورد)
    INSERT INTO public.supplier_ledger (
      supplier_id, entry_type, debit, credit, balance_after,
      reference_type, reference_id, occurred_at, source_key, note, created_by
    ) VALUES (
      NEW.supplier_id,
      'PURCHASE_INVOICE',
      0,
      round(NEW.total, 2),
      (SELECT balance FROM public.suppliers WHERE id = NEW.supplier_id),
      'purchase_invoice',
      NEW.id,
      coalesce(NEW.created_at, now()),
      'PINV-' || NEW.id::text,
      'فاتورة مشتريات رقم ' || NEW.invoice_number || coalesce(' - ' || NEW.note, ''),
      NEW.created_by
    ) ON CONFLICT (source_key) DO NOTHING;

    -- إثبات السداد الفوري المرافق للفاتورة إن وُجد (Debit للمورد)
    IF coalesce(NEW.paid, 0) > 0 THEN
      INSERT INTO public.supplier_ledger (
        supplier_id, entry_type, debit, credit, balance_after,
        reference_type, reference_id, occurred_at, source_key, note, created_by
      ) VALUES (
        NEW.supplier_id,
        'PAYMENT',
        round(NEW.paid, 2),
        0,
        (SELECT balance FROM public.suppliers WHERE id = NEW.supplier_id),
        'purchase_invoice_payment',
        NEW.id,
        coalesce(NEW.created_at, now()),
        'PINV-PAID-' || NEW.id::text,
        'سداد فوري مرافق لفاتورة مشتريات ' || NEW.invoice_number,
        NEW.created_by
      ) ON CONFLICT (source_key) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 2. تحديث دالة إعادة احتساب رصيد المورد لضمان بقاء رصيد مورد النظام صفرًا دائمًا
CREATE OR REPLACE FUNCTION public.recalculate_supplier_balance(
  p_supplier_id uuid,
  p_reason text DEFAULT NULL::text
) RETURNS numeric
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'public'
AS $$
DECLARE
  v_ledger numeric(14,2);
  v_previous numeric(14,2);
  v_is_system boolean;
BEGIN
  IF p_supplier_id IS NULL THEN
    RAISE EXCEPTION 'A supplier ID is required';
  END IF;

  -- قفل صف المورد لمنع التضارب المتزامن
  SELECT balance, is_system INTO v_previous, v_is_system
    FROM public.suppliers
   WHERE id = p_supplier_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier % not found', p_supplier_id;
  END IF;

  -- المورد النقدي للنظام رصيده دائمًا صفر ولا يحمل مديونية
  IF coalesce(v_is_system, false) = true THEN
    UPDATE public.suppliers
       SET balance = 0.00,
           updated_at = now()
     WHERE id = p_supplier_id;
    RETURN 0.00;
  END IF;

  -- رصيد المورد = مجموع الدائن (الفواتير/الاستحقاقات) ناقص مجموع المدين (السدادات/السلف/المرتجعات)
  SELECT coalesce(round(sum(credit - debit), 2), 0.00)
    INTO v_ledger
    FROM public.supplier_ledger
   WHERE supplier_id = p_supplier_id;

  UPDATE public.suppliers
     SET balance = v_ledger,
         updated_at = now()
   WHERE id = p_supplier_id;

  RETURN v_ledger;
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_supplier_balance(uuid, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.recalculate_supplier_balance(uuid, text) TO authenticated;
GRANT ALL ON FUNCTION public.recalculate_supplier_balance(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.trg_purchase_invoice_to_supplier_ledger() FROM PUBLIC;
GRANT ALL ON FUNCTION public.trg_purchase_invoice_to_supplier_ledger() TO service_role;

COMMIT;
