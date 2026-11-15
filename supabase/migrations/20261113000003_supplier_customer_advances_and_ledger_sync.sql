-- ============================================================================
-- 021_supplier_customer_advances_and_ledger_sync.sql
--
-- معالجة متطلبات المحاسبة المركزية المتبقية:
-- 1. إضافة وضمان حسابات السلف والدفعات المقدمة كأصول والتزامات مستقلة:
--    - 1132: سلف ودفعات مقدمة للموردين (أصل متداول ASSET) بدلاً من رصيد مدين في 2111.
--    - 2121: دفعات مقدمة من العملاء (التزام متداول LIABILITY) بدلاً من رصيد دائن في 1211.
-- 2. إنشاء دالة إعادة احتساب رصيد المورد ومطابقته مع دفتر أستاذ الموردين:
--    recalculate_supplier_balance ومُشغّل tg_supplier_ledger_sync_balance.
-- ============================================================================

BEGIN;

-- 0. إضافة أعمدة تخصيص السلف والدفعات المقدمة للفواتير وربط أوعية الخزينة بالأرصدة الافتتاحية
ALTER TABLE public.purchase_invoices
  ADD COLUMN IF NOT EXISTS advance_applied numeric(14,2) DEFAULT 0 NOT NULL;

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS advance_applied numeric(14,2) DEFAULT 0 NOT NULL;

ALTER TABLE public.opening_balance_lines
  ADD COLUMN IF NOT EXISTS cashbox_id uuid REFERENCES public.cashboxes(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bank_account_id uuid REFERENCES public.company_bank_accounts(id) ON DELETE SET NULL;

-- 1. غرس وتحديث حسابات السلف والدفعات المقدمة في شجرة الحسابات
INSERT INTO public.accounts (code, name_ar, account_type, parent_id, is_system, is_postable, notes)
VALUES
  (
    '1132',
    'سلف ودفعات مقدمة للموردين',
    'ASSET',
    (SELECT id FROM public.accounts WHERE code = '1200' OR code = '1100' LIMIT 1),
    true,
    true,
    'أصل متداول: دفعات وسلف مقدمة للموردين قبل استلام الفواتير والبضائع — يُفصل عن الذمم الدائنة.'
  ),
  (
    '2121',
    'دفعات مقدمة من العملاء',
    'LIABILITY',
    (SELECT id FROM public.accounts WHERE code = '2100' OR code = '2000' LIMIT 1),
    true,
    true,
    'التزام متداول: مقبوضات ودفعات مقدمة من العملاء قبل تسليم البضاعة أو الفوترة.'
  )
ON CONFLICT (code) DO UPDATE SET
  name_ar = EXCLUDED.name_ar,
  account_type = EXCLUDED.account_type,
  is_postable = true,
  is_active = true;

-- 2. الدالة المركزية لإعادة احتساب رصيد المورد من حركات دفتر الأستاذ (supplier_ledger)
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
BEGIN
  IF p_supplier_id IS NULL THEN
    RAISE EXCEPTION 'A supplier ID is required';
  END IF;

  -- قفل صف المورد لمنع التضارب المتزامن
  SELECT balance INTO v_previous
    FROM public.suppliers
   WHERE id = p_supplier_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Supplier % not found', p_supplier_id;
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

COMMENT ON FUNCTION public.recalculate_supplier_balance(uuid, text) IS
  'الدالة المركزية لتحديث ومزامنة رصيد المورد المخزن في suppliers.balance من واقع دفتر أستاذ الموردين مباشرة.';

-- 3. مُشغّل المزامنة التلقائية لدفتر الموردين (tg_supplier_ledger_sync_balance)
CREATE OR REPLACE FUNCTION public.tg_supplier_ledger_sync_balance()
  RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
    PERFORM public.recalculate_supplier_balance(NEW.supplier_id, 'مزامنة تلقائية من دفتر المورد');
    IF TG_OP = 'UPDATE' AND OLD.supplier_id IS DISTINCT FROM NEW.supplier_id THEN
      PERFORM public.recalculate_supplier_balance(OLD.supplier_id, 'مزامنة تلقائية من دفتر المورد');
    END IF;
    RETURN NULL;
  END IF;

  -- عند الحذف
  IF TG_OP = 'DELETE' THEN
    PERFORM public.recalculate_supplier_balance(OLD.supplier_id, 'إعادة احتساب بعد حذف حركة من دفتر المورد');
    RETURN NULL;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_supplier_ledger_sync_balance() FROM PUBLIC;
GRANT ALL ON FUNCTION public.tg_supplier_ledger_sync_balance() TO service_role;

DROP TRIGGER IF EXISTS tg_supplier_ledger_sync_balance ON public.supplier_ledger;
CREATE TRIGGER tg_supplier_ledger_sync_balance
  AFTER INSERT OR DELETE OR UPDATE ON public.supplier_ledger
  FOR EACH ROW EXECUTE FUNCTION public.tg_supplier_ledger_sync_balance();

COMMENT ON TRIGGER tg_supplier_ledger_sync_balance ON public.supplier_ledger IS
  'مصدر الحقيقة: كل حركة في دفتر الموردين تُعيد احتساب الرصيد المخزَّن ذريًا في نفس المعاملة.';

COMMIT;
