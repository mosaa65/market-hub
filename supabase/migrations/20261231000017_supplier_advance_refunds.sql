-- ============================================================================
-- 20261231000017_supplier_advance_refunds.sql
--
-- استرداد رصيد مدفوع مقدمًا من مورد (سند قبض من مورد).
--
-- عندما ندفع للمورد أكثر من مستحقاته يصبح رصيده مدينًا (له عندنا سلفة/دفعة
-- مقدمة، أي لنا عنده مبلغ). الاسترداد هو العكس المحاسبي لسند الصرف:
--   • القيد: مدين الصندوق/البنك / دائن ذمم الموردين 2111 (طرف: المورد).
--   • دفتر المورد: حركة دائنة بنفس المبلغ تُرجع الرصيد المدين نحو الصفر.
--   • الرقم: من تسلسل «سند قبض عام» (treasury_receipt_voucher) لأنه قبض فعلي.
--
-- جدول مستقل حتى لا تُحسب الاستردادات كسندات صرف في الشاشات والتقارير التي
-- تقرأ supplier_payments. الكتابة من الخادم فقط (service_role).
-- ============================================================================

BEGIN;

CREATE TABLE public.supplier_refunds (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_number    text NOT NULL,
  supplier_id       uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  amount            numeric(14,2) NOT NULL,
  refund_date       date NOT NULL DEFAULT CURRENT_DATE,
  payment_method    text NOT NULL DEFAULT 'cash',
  payment_method_id text,
  cashbox_id        uuid REFERENCES public.cashboxes(id) ON DELETE RESTRICT,
  bank_account_id   uuid REFERENCES public.company_bank_accounts(id) ON DELETE RESTRICT,
  payment_reference text,
  notes             text,
  journal_entry_id  uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  balance_before    numeric(14,2) NOT NULL,
  balance_after     numeric(14,2) NOT NULL,
  created_by        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_refunds_voucher_number_key UNIQUE (voucher_number),
  CONSTRAINT supplier_refunds_amount_check CHECK (amount > 0),
  CONSTRAINT supplier_refunds_balance_shape CHECK (
    balance_before < 0
    AND balance_after = round(balance_before + amount, 2)
    AND balance_after <= 0
  )
);

COMMENT ON TABLE public.supplier_refunds IS
  'سندات قبض من الموردين لاسترداد الدفعات المقدمة (الرصيد المدين لنا عند المورد).';

CREATE INDEX supplier_refunds_supplier_idx
  ON public.supplier_refunds (supplier_id, refund_date DESC, created_at DESC);
CREATE INDEX supplier_refunds_cashbox_idx
  ON public.supplier_refunds (cashbox_id) WHERE cashbox_id IS NOT NULL;
CREATE INDEX supplier_refunds_bank_idx
  ON public.supplier_refunds (bank_account_id) WHERE bank_account_id IS NOT NULL;

-- ── الحارس: لا استرداد من المورد النقدي، ولا استرداد يتجاوز الرصيد المقدم ──
CREATE OR REPLACE FUNCTION public.guard_supplier_refund()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_balance numeric(14,2);
BEGIN
  IF public.is_cash_supplier(NEW.supplier_id) THEN
    RAISE EXCEPTION 'لا يمكن استرداد رصيد من المورد النقدي؛ المورد النقدي لا يحمل رصيدًا'
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- قفل صف المورد ثم قراءة الرصيد من دفتره (دائن − مدين؛ السالب = دفعة مقدمة لدينا عنده).
  PERFORM 1 FROM public.suppliers WHERE id = NEW.supplier_id FOR UPDATE;
  SELECT coalesce(round(sum(credit - debit), 2), 0)
    INTO v_balance
    FROM public.supplier_ledger
   WHERE supplier_id = NEW.supplier_id;

  IF v_balance >= 0 THEN
    RAISE EXCEPTION 'لا يوجد رصيد مدفوع مقدمًا لدى هذا المورد لاسترداده'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.amount > -v_balance THEN
    RAISE EXCEPTION 'مبلغ الاسترداد (%) يتجاوز الرصيد المدفوع مقدمًا لدى المورد (%)',
      NEW.amount, -v_balance
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.balance_before <> v_balance THEN
    RAISE EXCEPTION 'تغيّر رصيد المورد أثناء إصدار السند؛ أعد المحاولة'
      USING ERRCODE = 'serialization_failure';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_supplier_refund() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_supplier_refund() TO service_role;

CREATE TRIGGER trg_guard_supplier_refund
  BEFORE INSERT ON public.supplier_refunds
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_supplier_refund();

-- السند المعتمد لا يُعدَّل ماليًا ولا يُحذف؛ التصحيح يكون بسند معاكس.
CREATE OR REPLACE FUNCTION public.guard_supplier_refund_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'لا يمكن حذف سند استرداد معتمد من مورد'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.refund_date IS DISTINCT FROM OLD.refund_date
     OR NEW.voucher_number IS DISTINCT FROM OLD.voucher_number
     OR NEW.cashbox_id IS DISTINCT FROM OLD.cashbox_id
     OR NEW.bank_account_id IS DISTINCT FROM OLD.bank_account_id
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR (OLD.journal_entry_id IS NOT NULL
         AND NEW.journal_entry_id IS DISTINCT FROM OLD.journal_entry_id) THEN
    RAISE EXCEPTION 'لا يمكن تعديل البيانات المالية لسند استرداد معتمد من مورد'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_supplier_refund_immutable() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_supplier_refund_immutable() TO service_role;

CREATE TRIGGER trg_guard_supplier_refund_immutable
  BEFORE UPDATE OR DELETE ON public.supplier_refunds
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_supplier_refund_immutable();

-- ── الصلاحيات: قراءة لمن يملك قراءة المالية، والكتابة من الخادم فقط ──
ALTER TABLE public.supplier_refunds ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS supplier_refunds_read_finance ON public.supplier_refunds;
CREATE POLICY supplier_refunds_read_finance ON public.supplier_refunds
  FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

REVOKE ALL PRIVILEGES ON TABLE public.supplier_refunds FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.supplier_refunds TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.supplier_refunds TO service_role;

-- Realtime بعد تفعيل RLS، فلا يصل إلا ما تسمح به سياسة القراءة.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'Publication supabase_realtime does not exist; skipping';
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'supplier_refunds'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.supplier_refunds;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
