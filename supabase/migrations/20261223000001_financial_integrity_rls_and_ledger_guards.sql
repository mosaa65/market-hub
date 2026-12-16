-- ============================================================================
-- 20261223000001_financial_integrity_rls_and_ledger_guards.sql
-- إصلاح ثغرات الكتابة المباشرة (C2, C3, C4, H6) والتحقق من الحسابات/التوازن (M1):
--   1) سحب صلاحيات الكتابة المباشرة لـ authenticated/anon/PUBLIC وإسقاط السياسات
--      المتساهلة عن الفواتير ودفاتر الذمم والقيود وسندات الصرف والقبض.
--   2) حارس عدم تعديل الأعمدة المالية للفواتير غير المسودة من غير دور الخادم.
--   3) حارس منع تعديل/حذف/إضافة سطور على قيود مُرحّلة أو معكوسة، ومنع الترحيل
--      لحسابات غير نشطة أو تجميعية (is_active AND is_postable).
--   4) مشغّل قيد مؤجّل (DEFERRABLE INITIALLY DEFERRED) يتحقق عند COMMIT من أن
--      مجموع مدين سطور كل قيد مُرحّل يساوي مجموعه الدائن وأكبر من صفر ويطابق الرأس.
-- ============================================================================

BEGIN;

-- 1) إسقاط سياسات الكتابة المباشرة المتساهلة (C2, C3, C4, H6) ----------------
DROP POLICY IF EXISTS "sale_staff_manage" ON public.sales_invoices;
DROP POLICY IF EXISTS "sale_staff_insert" ON public.sales_invoices;
DROP POLICY IF EXISTS "sale_staff_update" ON public.sales_invoices;

DROP POLICY IF EXISTS "sale_item_staff_insert" ON public.sales_invoice_items;
DROP POLICY IF EXISTS "sale_item_staff_update" ON public.sales_invoice_items;
DROP POLICY IF EXISTS "sale_item_staff_delete" ON public.sales_invoice_items;

DROP POLICY IF EXISTS pur_manage ON public.purchase_invoices;
DROP POLICY IF EXISTS pur_item_manage ON public.purchase_invoice_items;

DROP POLICY IF EXISTS supplier_ledger_insert ON public.supplier_ledger;
DROP POLICY IF EXISTS "customer_payment_splits staff write" ON public.customer_payment_splits;

DROP POLICY IF EXISTS journal_insert_system ON public.journal_entries;
DROP POLICY IF EXISTS journal_lines_insert_system ON public.journal_lines;

-- 2) حصر صلاحيات الدور authenticated في القراءة فقط (SELECT)؛ الكتابة عبر الخادم فقط
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'sales_invoices',
    'sales_invoice_items',
    'purchase_invoices',
    'purchase_invoice_items',
    'supplier_ledger',
    'customer_ledger',
    'customer_payment_splits',
    'supplier_payments',
    'customer_payments',
    'journal_entries',
    'journal_lines'
  ]
  LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC, anon, authenticated', v_table);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', v_table);
    EXECUTE format('GRANT ALL PRIVILEGES ON TABLE public.%I TO service_role', v_table);
  END LOOP;
END;
$$;

REVOKE ALL ON SEQUENCE public.journal_entry_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.journal_entry_seq TO service_role;

-- 3) C2 / H6: حارس منع تعديل الأعمدة المالية على الفواتير المؤكدة/الملغاة من غير الخادم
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

REVOKE ALL ON FUNCTION public.tg_guard_invoice_financial_immutability() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_guard_invoice_financial_immutability() TO service_role;

DROP TRIGGER IF EXISTS trg_sales_invoices_guard_immutability ON public.sales_invoices;
CREATE TRIGGER trg_sales_invoices_guard_immutability
  BEFORE UPDATE ON public.sales_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_guard_invoice_financial_immutability();

DROP TRIGGER IF EXISTS trg_purchase_invoices_guard_immutability ON public.purchase_invoices;
CREATE TRIGGER trg_purchase_invoices_guard_immutability
  BEFORE UPDATE ON public.purchase_invoices
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_guard_invoice_financial_immutability();

-- 4) C4 / M1: حارس سطور القيود — دور الخادم فقط + منع المساس بقيد مرحّل/معكوس + الحساب نشط وقابل للترحيل
CREATE OR REPLACE FUNCTION public.tg_guard_journal_lines_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_entry_id uuid := COALESCE(NEW.entry_id, OLD.entry_id);
  v_status text;
  v_old_status text;
  v_acc_active boolean;
  v_acc_postable boolean;
  v_acc_code text;
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    RAISE EXCEPTION
      'Direct writes to journal_lines are forbidden for role %', current_user
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT status INTO v_status
    FROM public.journal_entries
   WHERE id = v_entry_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent journal entry % does not exist', v_entry_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_status IN ('POSTED', 'REVERSED') THEN
    RAISE EXCEPTION
      'Cannot modify lines of a % journal entry (%)', v_status, v_entry_id
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.entry_id IS DISTINCT FROM OLD.entry_id THEN
    SELECT status INTO v_old_status
      FROM public.journal_entries
     WHERE id = OLD.entry_id
     FOR UPDATE;
    IF v_old_status IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION
        'Cannot move lines out of a % journal entry (%)', v_old_status, OLD.entry_id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    SELECT code, is_active, is_postable
      INTO v_acc_code, v_acc_active, v_acc_postable
      FROM public.accounts
     WHERE id = NEW.account_id;

    IF NOT FOUND OR v_acc_active IS NOT TRUE OR v_acc_postable IS NOT TRUE THEN
      RAISE EXCEPTION
        'Account % (%) is inactive or non-postable and cannot be used in journal lines',
        COALESCE(v_acc_code, NEW.account_id::text), NEW.account_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_guard_journal_lines_integrity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_guard_journal_lines_integrity() TO service_role;

DROP TRIGGER IF EXISTS trg_journal_lines_guard_integrity ON public.journal_lines;
CREATE TRIGGER trg_journal_lines_guard_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_guard_journal_lines_integrity();

-- 5) C4: مشغّل مؤجّل (DEFERRABLE INITIALLY DEFERRED) لضمان توازن كل قيد مُرحّل على مستوى قاعدة البيانات
CREATE OR REPLACE FUNCTION public.tg_assert_posted_journal_balanced()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_entry_id uuid;
  v_entry record;
  v_line_count integer;
  v_sum_debit numeric(18,2);
  v_sum_credit numeric(18,2);
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    v_entry_id := NEW.id;
  ELSE
    v_entry_id := COALESCE(NEW.entry_id, OLD.entry_id);
  END IF;

  IF v_entry_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id, entry_number, status, total_debit, total_credit
    INTO v_entry
    FROM public.journal_entries
   WHERE id = v_entry_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_entry.status IN ('POSTED', 'REVERSED') THEN
    SELECT count(*)::integer,
           round(coalesce(sum(debit), 0), 2),
           round(coalesce(sum(credit), 0), 2)
      INTO v_line_count, v_sum_debit, v_sum_credit
      FROM public.journal_lines
     WHERE entry_id = v_entry_id;

    IF v_line_count < 2
       OR v_sum_debit <= 0
       OR v_sum_debit <> v_sum_credit
       OR v_sum_debit <> round(v_entry.total_debit, 2)
       OR v_sum_credit <> round(v_entry.total_credit, 2) THEN
      RAISE EXCEPTION
        'Journal entry % is unbalanced or inconsistent (lines=%, sum_debit=%, sum_credit=%, hdr_debit=%, hdr_credit=%)',
        v_entry.entry_number, v_line_count, v_sum_debit, v_sum_credit, v_entry.total_debit, v_entry.total_credit
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.tg_assert_posted_journal_balanced() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tg_assert_posted_journal_balanced() TO service_role;

DROP TRIGGER IF EXISTS trg_journal_entries_assert_balanced ON public.journal_entries;
CREATE CONSTRAINT TRIGGER trg_journal_entries_assert_balanced
  AFTER INSERT OR UPDATE ON public.journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_assert_posted_journal_balanced();

DROP TRIGGER IF EXISTS trg_journal_lines_assert_balanced ON public.journal_lines;
CREATE CONSTRAINT TRIGGER trg_journal_lines_assert_balanced
  AFTER INSERT OR UPDATE OR DELETE ON public.journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.tg_assert_posted_journal_balanced();

COMMIT;

NOTIFY pgrst, 'reload schema';
