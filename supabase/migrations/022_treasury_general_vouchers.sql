-- ============================================================================
-- 022_treasury_general_vouchers.sql
--
-- المرحلة الثالثة: سندات القبض والصرف العامة
-- شاشة وسجلات مستقلة داخل مجموعة الصناديق والخزينة لإصدار وإدارة سندات
-- القبض والصرف العامة وترحيلها محاسبياً مع القيود المتوازنة ومنع التداخل
-- مع فواتير العملاء أو الموردين أو المصروفات التشغيلية المخصصة.
-- ============================================================================

BEGIN;

-- 1. جدول سندات القبض والصرف العامة
CREATE TABLE IF NOT EXISTS public.treasury_vouchers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    voucher_number varchar(64) NOT NULL,
    voucher_type varchar(20) NOT NULL,
    voucher_date date DEFAULT CURRENT_DATE NOT NULL,
    status varchar(20) DEFAULT 'DRAFT'::varchar NOT NULL,
    vessel_type varchar(20) DEFAULT 'cashbox'::varchar NOT NULL,
    cashbox_id uuid REFERENCES public.cashboxes(id) ON DELETE SET NULL,
    bank_account_id uuid REFERENCES public.company_bank_accounts(id) ON DELETE SET NULL,
    payment_method varchar(50) DEFAULT 'CASH'::varchar NOT NULL,
    payment_reference varchar(100),
    counter_account_id uuid REFERENCES public.accounts(id) ON DELETE RESTRICT,
    counter_account_code varchar(50),
    party_name varchar(255) NOT NULL,
    amount numeric(18,2) NOT NULL,
    description text NOT NULL,
    attachment_url text,
    notes text,
    journal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE SET NULL,
    reverses_voucher_id uuid REFERENCES public.treasury_vouchers(id) ON DELETE SET NULL,
    reversal_reason text,
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT timezone('utc'::text, now()) NOT NULL,
    posted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    posted_at timestamptz,
    reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    reversed_at timestamptz,
    CONSTRAINT treasury_vouchers_pkey PRIMARY KEY (id),
    CONSTRAINT treasury_vouchers_number_key UNIQUE (voucher_number),
    CONSTRAINT treasury_vouchers_type_check CHECK (voucher_type IN ('RECEIPT', 'PAYMENT')),
    CONSTRAINT treasury_vouchers_status_check CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
    CONSTRAINT treasury_vouchers_vessel_check CHECK (vessel_type IN ('cashbox', 'bank', 'wallet')),
    CONSTRAINT treasury_vouchers_amount_check CHECK (amount > 0)
);

-- 2. الفهارس لتسريع الاستعلام والفرز
CREATE INDEX IF NOT EXISTS idx_treasury_vouchers_date
  ON public.treasury_vouchers (voucher_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_treasury_vouchers_type_status
  ON public.treasury_vouchers (voucher_type, status);

CREATE INDEX IF NOT EXISTS idx_treasury_vouchers_vessel
  ON public.treasury_vouchers (cashbox_id, bank_account_id);

CREATE INDEX IF NOT EXISTS idx_treasury_vouchers_counter_account
  ON public.treasury_vouchers (counter_account_id);

-- 3. تفعيل الأمان RLS والصلاحيات
ALTER TABLE public.treasury_vouchers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS treasury_vouchers_select ON public.treasury_vouchers;
CREATE POLICY treasury_vouchers_select
  ON public.treasury_vouchers FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS treasury_vouchers_insert ON public.treasury_vouchers;
CREATE POLICY treasury_vouchers_insert
  ON public.treasury_vouchers FOR INSERT TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role) OR
    public.has_role(auth.uid(), 'manager'::public.app_role) OR
    public.has_role(auth.uid(), 'accountant'::public.app_role) OR
    public.has_role(auth.uid(), 'cashier'::public.app_role)
  );

DROP POLICY IF EXISTS treasury_vouchers_update ON public.treasury_vouchers;
CREATE POLICY treasury_vouchers_update
  ON public.treasury_vouchers FOR UPDATE TO authenticated
  USING (
    public.has_role(auth.uid(), 'owner'::public.app_role) OR
    public.has_role(auth.uid(), 'manager'::public.app_role) OR
    public.has_role(auth.uid(), 'accountant'::public.app_role) OR
    public.has_role(auth.uid(), 'cashier'::public.app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'owner'::public.app_role) OR
    public.has_role(auth.uid(), 'manager'::public.app_role) OR
    public.has_role(auth.uid(), 'accountant'::public.app_role) OR
    public.has_role(auth.uid(), 'cashier'::public.app_role)
  );

GRANT ALL ON TABLE public.treasury_vouchers TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.treasury_vouchers TO authenticated;

-- 4. دالة توليد رقم السند التالي التتابعي
CREATE OR REPLACE FUNCTION public.next_treasury_voucher_number(p_type text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_prefix text;
  v_year text;
  v_count integer;
  v_number text;
BEGIN
  IF p_type = 'RECEIPT' THEN
    v_prefix := 'RV';
  ELSIF p_type = 'PAYMENT' THEN
    v_prefix := 'PV';
  ELSE
    RAISE EXCEPTION 'Invalid voucher type: %', p_type;
  END IF;

  v_year := to_char(CURRENT_DATE, 'YYYY');

  -- عد السندات المسجلة لهذا النوع في السنة الحالية لتوليد الرقم التالي
  SELECT count(*) + 1 INTO v_count
    FROM public.treasury_vouchers
   WHERE voucher_type = p_type
     AND voucher_number LIKE (v_prefix || '-' || v_year || '-%');

  v_number := v_prefix || '-' || v_year || '-' || lpad(v_count::text, 4, '0');

  -- التأكد من عدم التكرار إن وُجد رقم بنفس الاسم
  WHILE EXISTS (SELECT 1 FROM public.treasury_vouchers WHERE voucher_number = v_number) LOOP
    v_count := v_count + 1;
    v_number := v_prefix || '-' || v_year || '-' || lpad(v_count::text, 4, '0');
  END LOOP;

  RETURN v_number;
END;
$$;

REVOKE ALL ON FUNCTION public.next_treasury_voucher_number(text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.next_treasury_voucher_number(text) TO authenticated;
GRANT ALL ON FUNCTION public.next_treasury_voucher_number(text) TO service_role;

COMMENT ON TABLE public.treasury_vouchers IS
  'T-30: سندات القبض والصرف العامة المستقلة لغير العملاء والموردين مع ترحيل محاسبي متوازن وربط بالخزينة.';

COMMENT ON FUNCTION public.next_treasury_voucher_number(text) IS
  'توليد رقم تسلسلي فريد لسندات القبض (RV-YYYY-0001) وسندات الصرف (PV-YYYY-0001).';

COMMIT;

NOTIFY pgrst, 'reload schema';
