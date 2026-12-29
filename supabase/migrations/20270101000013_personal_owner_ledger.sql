-- دفتر المالك الشخصي: سجل خاص بصاحب الحساب، منفصل عن دفاتر المنشأة.
-- لا ينشئ قيودًا محاسبية ولا يرتبط بخزائن الشركة أو العملاء أو الموردين.

CREATE TABLE public.personal_ledger_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  phone text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  request_key uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personal_ledger_parties_owner_pair UNIQUE (id, owner_user_id),
  CONSTRAINT personal_ledger_parties_request_key_unique UNIQUE (owner_user_id, request_key)
);

CREATE INDEX personal_ledger_parties_owner_name_idx
  ON public.personal_ledger_parties (owner_user_id, lower(name));

CREATE TABLE public.personal_ledger_vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  party_id uuid NOT NULL,
  voucher_number text NOT NULL,
  voucher_type text NOT NULL CHECK (voucher_type IN ('RECEIPT', 'PAYMENT', 'OPENING')),
  relation_type text NOT NULL CHECK (relation_type IN (
    'LOAN_GIVEN', 'LOAN_RECEIVED', 'FUNDS_HELD', 'REPAYMENT_RECEIVED', 'REPAYMENT_PAID', 'FUNDS_RETURNED',
    'OPENING_RECEIVABLE', 'OPENING_PAYABLE'
  )),
  voucher_date date NOT NULL,
  amount numeric(20,4) NOT NULL CHECK (amount > 0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  payment_method text CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'BANK', 'WALLET', 'OTHER')),
  reference_no text,
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  notes text CHECK (notes IS NULL OR length(notes) <= 2000),
  status text NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED', 'REVERSED')),
  request_key uuid,
  reversed_at timestamptz,
  reversed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  reversal_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personal_ledger_vouchers_party_owner_fk
    FOREIGN KEY (party_id, owner_user_id)
    REFERENCES public.personal_ledger_parties (id, owner_user_id) ON DELETE RESTRICT,
  CONSTRAINT personal_ledger_vouchers_owner_number_unique UNIQUE (owner_user_id, voucher_number),
  CONSTRAINT personal_ledger_vouchers_request_key_unique UNIQUE (owner_user_id, request_key),
  CONSTRAINT personal_ledger_vouchers_kind_consistency CHECK (
    (voucher_type = 'RECEIPT' AND relation_type IN ('LOAN_RECEIVED', 'FUNDS_HELD', 'REPAYMENT_RECEIVED')) OR
    (voucher_type = 'PAYMENT' AND relation_type IN ('LOAN_GIVEN', 'REPAYMENT_PAID', 'FUNDS_RETURNED')) OR
    (voucher_type = 'OPENING' AND relation_type IN ('OPENING_RECEIVABLE', 'OPENING_PAYABLE'))
  ),
  CONSTRAINT personal_ledger_vouchers_reversal_consistency CHECK (
    (status = 'POSTED' AND reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL) OR
    (status = 'REVERSED' AND reversed_at IS NOT NULL AND reversed_by IS NOT NULL
      AND reversal_reason IS NOT NULL AND length(btrim(reversal_reason)) >= 3)
  )
);

CREATE INDEX personal_ledger_vouchers_owner_date_idx
  ON public.personal_ledger_vouchers (owner_user_id, voucher_date DESC, created_at DESC);
CREATE INDEX personal_ledger_vouchers_party_currency_idx
  ON public.personal_ledger_vouchers (owner_user_id, party_id, currency_code, voucher_date DESC);

CREATE TABLE public.personal_ledger_number_counters (
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  voucher_kind text NOT NULL CHECK (voucher_kind IN ('RECEIPT', 'PAYMENT', 'OPENING')),
  period_key text NOT NULL CHECK (period_key ~ '^\d{6}$'),
  sequence_value bigint NOT NULL CHECK (sequence_value > 0),
  PRIMARY KEY (owner_user_id, voucher_kind, period_key)
);

ALTER TABLE public.personal_ledger_parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_ledger_parties FORCE ROW LEVEL SECURITY;
ALTER TABLE public.personal_ledger_vouchers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_ledger_vouchers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.personal_ledger_number_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.personal_ledger_number_counters FORCE ROW LEVEL SECURITY;

CREATE POLICY personal_ledger_parties_owner_read ON public.personal_ledger_parties
  FOR SELECT TO authenticated
  USING (owner_user_id = auth.uid() AND public.has_role(auth.uid(), 'owner'::public.app_role));
CREATE POLICY personal_ledger_vouchers_owner_read ON public.personal_ledger_vouchers
  FOR SELECT TO authenticated
  USING (owner_user_id = auth.uid() AND public.has_role(auth.uid(), 'owner'::public.app_role));

REVOKE ALL ON TABLE public.personal_ledger_parties FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.personal_ledger_vouchers FROM PUBLIC, anon;
REVOKE ALL ON TABLE public.personal_ledger_number_counters FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.personal_ledger_parties, public.personal_ledger_vouchers FROM authenticated;
GRANT SELECT ON TABLE public.personal_ledger_parties, public.personal_ledger_vouchers TO authenticated;
GRANT ALL ON TABLE public.personal_ledger_parties, public.personal_ledger_vouchers,
  public.personal_ledger_number_counters TO service_role;

COMMENT ON TABLE public.personal_ledger_parties IS
  'جهات الدفتر الشخصي للمالك فقط؛ لا تمثل عملاء أو موردين للمنشأة.';
COMMENT ON TABLE public.personal_ledger_vouchers IS
  'سندات قبض وصرف وأرصدة افتتاحية شخصية؛ لا تُرحّل إلى دفتر الأستاذ أو خزائن المنشأة.';
COMMENT ON TABLE public.personal_ledger_number_counters IS
  'تسلسل خاص بأرقام سندات الدفتر الشخصي لكل مالك ونوع وفترة.';

NOTIFY pgrst, 'reload schema';
