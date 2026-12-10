-- ============================================================================
-- 20261210000001_payment_due_reminders.sql
-- نطاق: المبيعات — تذكيرات استحقاق السداد (وعد العميل بالسداد في تاريخ محدد)
-- ============================================================================
-- ما هذا الملف؟
--   جدول واحد يحفظ «موعد السداد المتفق عليه» لمتبقي فاتورة مبيعات آجلة أو
--   مدفوعة جزئياً، سواء صدرت من شاشة فاتورة المبيعات أو نقطة البيع أو أجور
--   استلام الحبوب (أجور الطحن تُفوتر كفاتورة مبيعات، لذا المرجع واحد).
--
-- قرارات غير بديهية:
--   * التذكير لا يمس المال: لا قيود ولا أرصدة ولا تخصيصات. السداد الفعلي يبقى
--     في سندات القبض كما هو، ولذلك يُسمح بالكتابة من المتصفح بسياسات RLS.
--   * التقدم محسوب لا مخزّن: `baseline_paid` = المدفوع على الفاتورة لحظة إنشاء
--     التذكير؛ ما حُصّل بعده = paid الحالي − baseline_paid. هكذا يعرف السجل أن
--     الوعد تحقق (كلياً أو جزئياً) من سندات القبض نفسها دون مزامنة إضافية.
--   * المشغّل يأخذ العميل والإجمالي والمدفوع من الفاتورة نفسها (لا يثق بما
--     يرسله المتصفح)، ويرفض العميل النقدي النظامي ومبلغاً يتجاوز المتبقي.
--   * أكثر من تذكير للفاتورة الواحدة مسموح (دفعات على مواعيد مختلفة).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_due_reminders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sales_invoice_id uuid NOT NULL
      REFERENCES public.sales_invoices(id) ON DELETE CASCADE,
    customer_id uuid NOT NULL
      REFERENCES public.customers(id) ON DELETE CASCADE,
    source_kind text NOT NULL DEFAULT 'sales_invoice',
    source_document_id uuid,
    source_document_number text,
    amount_mode text NOT NULL DEFAULT 'full',
    amount numeric(14,2) NOT NULL,
    invoice_total numeric(14,2) NOT NULL DEFAULT 0,
    baseline_paid numeric(14,2) NOT NULL DEFAULT 0,
    due_date date NOT NULL,
    note text,
    status text NOT NULL DEFAULT 'pending',
    reminded_count integer NOT NULL DEFAULT 0,
    last_reminded_at timestamp with time zone,
    rescheduled_count integer NOT NULL DEFAULT 0,
    completed_at timestamp with time zone,
    completed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    cancelled_at timestamp with time zone,
    created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT payment_due_reminders_source_kind_check
      CHECK (source_kind IN ('sales_invoice', 'pos', 'milling')),
    CONSTRAINT payment_due_reminders_amount_mode_check
      CHECK (amount_mode IN ('full', 'partial')),
    CONSTRAINT payment_due_reminders_amount_positive CHECK (amount > 0),
    CONSTRAINT payment_due_reminders_status_check
      CHECK (status IN ('pending', 'completed', 'cancelled')),
    CONSTRAINT payment_due_reminders_note_length CHECK (note IS NULL OR length(note) <= 500)
);

COMMENT ON TABLE public.payment_due_reminders IS
  'موعد سداد متفق عليه لمتبقي فاتورة مبيعات (فاتورة/نقطة بيع/أجور طحن). لا أثر مالي؛ التقدم يُشتق من sales_invoices.paid - baseline_paid.';

CREATE INDEX IF NOT EXISTS payment_due_reminders_open_due_idx
  ON public.payment_due_reminders (due_date)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS payment_due_reminders_customer_idx
  ON public.payment_due_reminders (customer_id, due_date);
CREATE INDEX IF NOT EXISTS payment_due_reminders_invoice_idx
  ON public.payment_due_reminders (sales_invoice_id);

-- ── تحقق وتعبئة من الفاتورة ─────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.payment_due_reminders_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_invoice record;
  v_remaining numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT id, customer_id, total, paid, status
      INTO v_invoice
      FROM public.sales_invoices
     WHERE id = NEW.sales_invoice_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'الفاتورة المرتبطة بالتذكير غير موجودة' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF v_invoice.customer_id IS NULL OR public.is_system_customer(v_invoice.customer_id) THEN
      RAISE EXCEPTION 'تذكير الاستحقاق يحتاج عميلاً مسجلاً؛ العميل النقدي لا يحمل ديناً'
        USING ERRCODE = 'check_violation';
    END IF;
    IF v_invoice.status::text IN ('cancelled', 'returned') THEN
      RAISE EXCEPTION 'لا يمكن جدولة تذكير لفاتورة ملغاة أو مرتجعة' USING ERRCODE = 'check_violation';
    END IF;

    v_remaining := round(coalesce(v_invoice.total, 0) - coalesce(v_invoice.paid, 0), 2);
    IF v_remaining <= 0 THEN
      RAISE EXCEPTION 'الفاتورة مسددة بالكامل؛ لا يوجد مبلغ لتذكير العميل به'
        USING ERRCODE = 'check_violation';
    END IF;

    NEW.customer_id := v_invoice.customer_id;
    NEW.invoice_total := round(coalesce(v_invoice.total, 0), 2);
    NEW.baseline_paid := round(coalesce(v_invoice.paid, 0), 2);
    IF NEW.amount_mode = 'full' OR NEW.amount > v_remaining THEN
      -- «كامل المتبقي» يُثبت من الخادم، والمبلغ المحدد لا يتجاوز المتبقي.
      IF NEW.amount_mode = 'partial' AND NEW.amount > v_remaining + 0.01 THEN
        RAISE EXCEPTION 'مبلغ التذكير (%) أكبر من المتبقي على الفاتورة (%)', NEW.amount, v_remaining
          USING ERRCODE = 'check_violation';
      END IF;
      NEW.amount := v_remaining;
    END IF;
    NEW.status := 'pending';
    NEW.created_by := coalesce(auth.uid(), NEW.created_by);
    NEW.created_at := now();
  ELSE
    -- ما يُثبت من الفاتورة لا يتغير بعد الإنشاء.
    NEW.sales_invoice_id := OLD.sales_invoice_id;
    NEW.customer_id := OLD.customer_id;
    NEW.invoice_total := OLD.invoice_total;
    NEW.baseline_paid := OLD.baseline_paid;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
    IF NEW.due_date IS DISTINCT FROM OLD.due_date THEN
      NEW.rescheduled_count := OLD.rescheduled_count + 1;
    END IF;
    IF NEW.status = 'completed' AND OLD.status <> 'completed' THEN
      NEW.completed_at := now();
      NEW.completed_by := auth.uid();
    ELSIF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
      NEW.cancelled_at := now();
    ELSIF NEW.status = 'pending' AND OLD.status <> 'pending' THEN
      NEW.completed_at := NULL;
      NEW.completed_by := NULL;
      NEW.cancelled_at := NULL;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.payment_due_reminders_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_due_reminders_guard_trg ON public.payment_due_reminders;
CREATE TRIGGER payment_due_reminders_guard_trg
  BEFORE INSERT OR UPDATE ON public.payment_due_reminders
  FOR EACH ROW EXECUTE FUNCTION public.payment_due_reminders_guard();

-- ── Row Level Security ──────────────────────────────────────────────────────

ALTER TABLE public.payment_due_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS payment_due_reminders_staff_read ON public.payment_due_reminders;
CREATE POLICY payment_due_reminders_staff_read ON public.payment_due_reminders
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS payment_due_reminders_staff_insert ON public.payment_due_reminders;
CREATE POLICY payment_due_reminders_staff_insert ON public.payment_due_reminders
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS payment_due_reminders_staff_update ON public.payment_due_reminders;
CREATE POLICY payment_due_reminders_staff_update ON public.payment_due_reminders
  FOR UPDATE TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

-- الحذف الفعلي لا يُتاح للمتصفح: الإلغاء حالة تحفظ الأثر.
REVOKE ALL ON TABLE public.payment_due_reminders FROM anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_due_reminders TO authenticated;
GRANT ALL ON TABLE public.payment_due_reminders TO service_role;

-- ── Realtime: السجل وشارة الإشعارات يتحدثان فوراً ────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'payment_due_reminders'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.payment_due_reminders;
  END IF;
END $$;

COMMIT;
