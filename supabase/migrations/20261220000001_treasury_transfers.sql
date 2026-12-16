-- ============================================================================
-- التحويلات المالية بين الأوعية (صندوق ↔ بنك ↔ محفظة)
-- ----------------------------------------------------------------------------
-- قبل هذا الترحيل لم يكن في النظام أي مستند لنقل النقدية بين الأوعية المالية،
-- وكان زر «التحويلات المالية» يفتح شاشة تحويل المخزون بالخطأ.
-- بعده:
--   • جدول treasury_transfers: مستند تحويل واحد = وعاء مصدر + وعاء وجهة + مبلغ.
--   • ترقيم مركزي treasury_transfer بصيغة {PREFIX}-{YYYY}-{MM}-{SEQ} (TRF).
--   • القيد المحاسبي (مدين الوجهة / دائن المصدر) يُنشئه الخادم ضمن نفس المعاملة.
-- ============================================================================
BEGIN;

CREATE SEQUENCE IF NOT EXISTS public.treasury_transfer_seq;

-- الدالة خاصة بتحويلات الخزينة ولا تعتمد على تغيير ملكية دوال الترقيم المشتركة.
-- تُنشأ بعد التسلسل مباشرة حتى يعمل الترحيل عند التثبيت الجديد من الصفر.
CREATE FUNCTION public.fn_next_treasury_transfer_number()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_cfg record;
  v_number bigint;
  v_result text;
BEGIN
  SELECT * INTO v_cfg
    FROM public.fn_resolve_document_numbering('treasury_transfer', NULL, NULL, NULL);

  v_number := nextval('public.treasury_transfer_seq'::regclass);

  IF NOT FOUND OR v_cfg.id IS NULL THEN
    RETURN v_number::text;
  END IF;

  v_result := public.fn_format_document_number(
    v_number, v_cfg.prefix, v_cfg.format_tokens, v_cfg.padding,
    v_cfg.separator, v_cfg.date_part, now()
  );

  UPDATE public.document_numbering
     SET current_value = GREATEST(current_value, v_number),
         updated_at = now()
   WHERE id = v_cfg.id;

  RETURN v_result;
END
$$;

-- This allocator is called by the Nest backend after SET LOCAL ROLE service_role.
-- Do not expose a SECURITY DEFINER sequence allocator to direct API callers.
REVOKE ALL ON FUNCTION public.fn_next_treasury_transfer_number() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_next_treasury_transfer_number() TO service_role;
REVOKE ALL ON SEQUENCE public.treasury_transfer_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.treasury_transfer_seq TO service_role;

INSERT INTO public.document_numbering
  (document_type, section, label_ar, label_en, prefix, separator, format_tokens, padding, date_part)
VALUES
  ('treasury_transfer', 'treasury', 'سند تحويل مالي', 'Treasury Transfer Voucher', 'TRF', '-', '{PREFIX}-{YYYY}-{MM}-{SEQ}', 4, 'year_month')
ON CONFLICT (document_type, scope, (coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)))
DO NOTHING;

CREATE TABLE IF NOT EXISTS public.treasury_transfers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_number       text NOT NULL UNIQUE,
  transfer_date         date NOT NULL DEFAULT current_date,
  amount                numeric(18,2) NOT NULL CHECK (amount > 0),
  from_cashbox_id       uuid REFERENCES public.cashboxes(id),
  from_bank_account_id  uuid REFERENCES public.company_bank_accounts(id),
  to_cashbox_id         uuid REFERENCES public.cashboxes(id),
  to_bank_account_id    uuid REFERENCES public.company_bank_accounts(id),
  reference             text,
  notes                 text,
  status                text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  journal_entry_id      uuid,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT treasury_transfers_one_source
    CHECK ((from_cashbox_id IS NULL) <> (from_bank_account_id IS NULL)),
  CONSTRAINT treasury_transfers_one_target
    CHECK ((to_cashbox_id IS NULL) <> (to_bank_account_id IS NULL)),
  CONSTRAINT treasury_transfers_distinct_vessels
    CHECK (
      from_cashbox_id IS DISTINCT FROM to_cashbox_id
      OR from_bank_account_id IS DISTINCT FROM to_bank_account_id
    )
);

CREATE INDEX IF NOT EXISTS treasury_transfers_date_idx
  ON public.treasury_transfers (transfer_date DESC, created_at DESC);

ALTER TABLE public.treasury_transfers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS treasury_transfers_read_finance ON public.treasury_transfers;
CREATE POLICY treasury_transfers_read_finance
  ON public.treasury_transfers FOR SELECT TO authenticated
  USING (public.can_read_finance(auth.uid()));

-- الكتابة حصراً عبر خادم Nest (endpoint treasury/transfers) لضمان القيد المحاسبي.
REVOKE ALL ON TABLE public.treasury_transfers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.treasury_transfers TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.treasury_transfers TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
