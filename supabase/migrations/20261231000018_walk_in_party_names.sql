-- الاسم العابر على فواتير البيع والشراء النقدية.
--
-- يكتب الكاشير اسماً حراً (مثلاً «أبو أحمد») على فاتورة نقدية دون فتح حساب
-- في الدليل. المستند يبقى محجوزاً على الجهة النقدية النظامية، فلا تتغير القيود
-- ولا الأرصدة، والاسم لافتة عرض واقتراح فقط.
BEGIN;

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS walk_in_name text;
ALTER TABLE public.purchase_invoices
  ADD COLUMN IF NOT EXISTS walk_in_name text;

ALTER TABLE public.sales_invoices
  DROP CONSTRAINT IF EXISTS sales_invoices_walk_in_name_len;
ALTER TABLE public.sales_invoices
  ADD CONSTRAINT sales_invoices_walk_in_name_len
  CHECK (walk_in_name IS NULL OR char_length(walk_in_name) BETWEEN 1 AND 80);

ALTER TABLE public.purchase_invoices
  DROP CONSTRAINT IF EXISTS purchase_invoices_walk_in_name_len;
ALTER TABLE public.purchase_invoices
  ADD CONSTRAINT purchase_invoices_walk_in_name_len
  CHECK (walk_in_name IS NULL OR char_length(walk_in_name) BETWEEN 1 AND 80);

COMMENT ON COLUMN public.sales_invoices.walk_in_name IS
  'اسم عابر مكتوب على فاتورة العميل النقدي؛ لا حساب ولا رصيد له.';
COMMENT ON COLUMN public.purchase_invoices.walk_in_name IS
  'اسم عابر مكتوب على فاتورة المورد النقدي؛ لا حساب ولا رصيد له.';

-- الحارس: الاسم العابر مسموح فقط مع الجهة النقدية النظامية (أو بلا جهة للمبيعات).
CREATE OR REPLACE FUNCTION public.guard_sales_invoice_walk_in_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.walk_in_name := nullif(btrim(regexp_replace(coalesce(NEW.walk_in_name, ''), '\s+', ' ', 'g')), '');
  IF NEW.walk_in_name IS NOT NULL
     AND NEW.customer_id IS NOT NULL
     AND NOT public.is_system_customer(NEW.customer_id) THEN
    RAISE EXCEPTION 'الاسم العابر يُستخدم مع العميل النقدي فقط'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_purchase_invoice_walk_in_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.walk_in_name := nullif(btrim(regexp_replace(coalesce(NEW.walk_in_name, ''), '\s+', ' ', 'g')), '');
  IF NEW.walk_in_name IS NOT NULL
     AND NEW.supplier_id IS NOT NULL
     AND NOT coalesce((SELECT s.is_system FROM public.suppliers s WHERE s.id = NEW.supplier_id), false) THEN
    RAISE EXCEPTION 'الاسم العابر يُستخدم مع المورد النقدي فقط'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sales_invoice_walk_in_name ON public.sales_invoices;
CREATE TRIGGER trg_sales_invoice_walk_in_name
  BEFORE INSERT OR UPDATE OF walk_in_name, customer_id ON public.sales_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_sales_invoice_walk_in_name();

DROP TRIGGER IF EXISTS trg_purchase_invoice_walk_in_name ON public.purchase_invoices;
CREATE TRIGGER trg_purchase_invoice_walk_in_name
  BEFORE INSERT OR UPDATE OF walk_in_name, supplier_id ON public.purchase_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_invoice_walk_in_name();

-- فهارس اقتراح الأسماء السابقة (الأحدث أولاً).
CREATE INDEX IF NOT EXISTS ix_sales_invoices_walk_in_name
  ON public.sales_invoices (created_at DESC) WHERE walk_in_name IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_purchase_invoices_walk_in_name
  ON public.purchase_invoices (created_at DESC) WHERE walk_in_name IS NOT NULL;

-- دوال المشغّل لا تُنفَّذ مباشرة من anon/PUBLIC؛ تبقى لـ service_role فقط.
REVOKE ALL ON FUNCTION public.guard_sales_invoice_walk_in_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_purchase_invoice_walk_in_name() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.guard_sales_invoice_walk_in_name() TO service_role;
GRANT ALL ON FUNCTION public.guard_purchase_invoice_walk_in_name() TO service_role;

COMMIT;
