-- ============================================================================
-- 20261211000001_returns_settlement_integrity.sql
-- نطاق: المرتجعات — سلامة تسوية مرتجع المبيعات والمشتريات
-- ============================================================================
-- المرجع: docs/returns/RETURNS_LOGIC_AUDIT.md
--
-- ما الذي يتغير؟
--   1) عمودان على جدولي المرتجعات يوضحان كيف سُوّي المبلغ:
--        party_settled_amount  = ما خُصم من حساب العميل/المورد (ذمم أو رصيد دائن)
--        cash_refund_amount    = ما صُرف/قُبض فعلياً عبر صندوق أو بنك
--      ويُشترط أن مجموعهما = إجمالي المرتجع.
--   2) مشغّل دفتر المورد يسجّل فقط الجزء المسوّى على حساب المورد، لا كامل
--      الإجمالي. سابقاً كان المرتجع النقدي يُخفّض رصيد المورد رغم أن النقد
--      استُلم فعلاً (خصم مزدوج).
--   3) مرتجع المبيعات يقبل «آجل/رصيد دائن» كطريقة تسوية (كان المشغّل يرفضه
--      بينما الواجهة والخادم يعرضانه).
--   4) لا كتابة مباشرة من المتصفح على جداول المرتجعات وأسطرها. الإنشاء والتوجيه
--      يتمان في خادم NestJS داخل معاملة واحدة؛ حذف أو تعديل صف من المتصفح كان
--      يترك القيد وحركة المخزون وكشف الحساب يتيمة.
-- ============================================================================

BEGIN;

-- 1) أعمدة التسوية -----------------------------------------------------------
ALTER TABLE public.sales_returns
  ADD COLUMN IF NOT EXISTS party_settled_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS cash_refund_amount numeric(14,2);

ALTER TABLE public.purchase_returns
  ADD COLUMN IF NOT EXISTS party_settled_amount numeric(14,2),
  ADD COLUMN IF NOT EXISTS cash_refund_amount numeric(14,2);

COMMENT ON COLUMN public.sales_returns.party_settled_amount IS
  'الجزء من المرتجع الذي خُصم من ذمة العميل أو أُضيف لرصيده الدائن.';
COMMENT ON COLUMN public.sales_returns.cash_refund_amount IS
  'الجزء من المرتجع الذي صُرف فعلياً للعميل من صندوق أو بنك.';
COMMENT ON COLUMN public.purchase_returns.party_settled_amount IS
  'الجزء من المرتجع الذي خُصم من ذمة المورد أو أصبح رصيداً لنا لديه.';
COMMENT ON COLUMN public.purchase_returns.cash_refund_amount IS
  'الجزء من المرتجع الذي استُلم فعلياً من المورد إلى صندوق أو بنك.';

ALTER TABLE public.sales_returns
  DROP CONSTRAINT IF EXISTS sales_returns_settlement_sum_chk,
  ADD CONSTRAINT sales_returns_settlement_sum_chk CHECK (
    party_settled_amount IS NULL OR cash_refund_amount IS NULL
    OR (party_settled_amount >= 0 AND cash_refund_amount >= 0
        AND abs(party_settled_amount + cash_refund_amount - total) <= 0.01)
  );

ALTER TABLE public.purchase_returns
  DROP CONSTRAINT IF EXISTS purchase_returns_settlement_sum_chk,
  ADD CONSTRAINT purchase_returns_settlement_sum_chk CHECK (
    party_settled_amount IS NULL OR cash_refund_amount IS NULL
    OR (party_settled_amount >= 0 AND cash_refund_amount >= 0
        AND abs(party_settled_amount + cash_refund_amount - total) <= 0.01)
  );

-- 2) دفتر المورد: الجزء المسوّى على حسابه فقط -------------------------------
CREATE OR REPLACE FUNCTION public.trg_purchase_return_to_supplier_ledger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  -- الصفوف التاريخية (قبل هذا الترحيل) لا تحمل العمود → السلوك القديم (كامل الإجمالي).
  v_amount numeric := round(coalesce(NEW.party_settled_amount, NEW.total), 2);
BEGIN
  IF NEW.supplier_id IS NOT NULL AND v_amount > 0 THEN
    INSERT INTO public.supplier_ledger (
      supplier_id, entry_type, debit, credit, balance_after,
      reference_type, reference_id, occurred_at, source_key, note, created_by
    ) VALUES (
      NEW.supplier_id,
      'PURCHASE_RETURN',
      v_amount,
      0,
      (SELECT balance FROM public.suppliers WHERE id = NEW.supplier_id),
      'purchase_return',
      NEW.id,
      coalesce(NEW.created_at, now()),
      'PRET-' || NEW.id::text,
      'مرتجع مشتريات رقم ' || NEW.return_number || coalesce(' - ' || NEW.note, ''),
      NEW.created_by
    ) ON CONFLICT (source_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

-- 3) مرتجع المبيعات يقبل «آجل» كتسوية على حساب العميل -----------------------
DROP TRIGGER IF EXISTS trg_four_payment_methods_sales_return ON public.sales_returns;
CREATE TRIGGER trg_four_payment_methods_sales_return
  BEFORE INSERT OR UPDATE ON public.sales_returns
  FOR EACH ROW EXECUTE FUNCTION public.guard_four_payment_method_write(
    'refund_method', 'payment_method_id', 'sales_returns', 'false', 'true');

-- 4) القراءة فقط من المتصفح --------------------------------------------------
DROP POLICY IF EXISTS "staff write sret" ON public.sales_returns;
DROP POLICY IF EXISTS "staff write sret_i" ON public.sales_return_items;
DROP POLICY IF EXISTS "staff write pret" ON public.purchase_returns;
DROP POLICY IF EXISTS "staff write pret_i" ON public.purchase_return_items;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.sales_returns FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.sales_return_items FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.purchase_returns FROM authenticated, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.purchase_return_items FROM authenticated, anon;

COMMIT;
