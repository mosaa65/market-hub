-- الدفتر الشخصي: سندات قبض/صرف بلا تصنيف «طبيعة الحركة»، وطريقة دفع من الكتالوج الموحّد.
--
-- ترحيل أمامي فوق 20270101000014 (مطبّق). لا يعدّل السجلات القائمة:
--   • relation_type يصبح اختياريًا لسندات القبض والصرف فقط؛ التصنيفات القديمة
--     تبقى صالحة ومقروءة، والرصيد الافتتاحي يبقى مُلزَمًا باتجاهه.
--   • payment_method_id + payment_method_name: معرّف طريقة الدفع من
--     public.payment_methods ولقطة اسمها لحظة الحفظ. لا مفتاح أجنبي حتى لا
--     يمنع أرشفة طريقة أو تعديل الكتالوج؛ اللقطة تحفظ ما رآه المالك.
--   • لا ربط بصناديق المنشأة أو حساباتها أو قيودها.

ALTER TABLE public.personal_ledger_vouchers
  ALTER COLUMN relation_type DROP NOT NULL;

ALTER TABLE public.personal_ledger_vouchers
  DROP CONSTRAINT personal_ledger_vouchers_kind_consistency;

ALTER TABLE public.personal_ledger_vouchers
  ADD CONSTRAINT personal_ledger_vouchers_kind_consistency CHECK (
    (voucher_type = 'RECEIPT' AND (relation_type IS NULL
      OR relation_type IN ('LOAN_RECEIVED', 'FUNDS_HELD', 'REPAYMENT_RECEIVED'))) OR
    (voucher_type = 'PAYMENT' AND (relation_type IS NULL
      OR relation_type IN ('LOAN_GIVEN', 'REPAYMENT_PAID', 'FUNDS_RETURNED'))) OR
    (voucher_type = 'OPENING' AND relation_type IS NOT NULL
      AND relation_type IN ('OPENING_RECEIVABLE', 'OPENING_PAYABLE'))
  );

ALTER TABLE public.personal_ledger_vouchers
  ADD COLUMN payment_method_id text,
  ADD COLUMN payment_method_name text;

ALTER TABLE public.personal_ledger_vouchers
  ADD CONSTRAINT personal_ledger_vouchers_payment_method_id_valid CHECK (
    payment_method_id IS NULL
    OR (payment_method_id = lower(btrim(payment_method_id)) AND payment_method_id <> '')
  ),
  ADD CONSTRAINT personal_ledger_vouchers_payment_method_name_len CHECK (
    payment_method_name IS NULL OR length(payment_method_name) <= 200
  ),
  ADD CONSTRAINT personal_ledger_vouchers_opening_no_method CHECK (
    voucher_type <> 'OPENING' OR payment_method_id IS NULL
  );

COMMENT ON COLUMN public.personal_ledger_vouchers.relation_type IS
  'اتجاه الرصيد الافتتاحي (إلزامي للافتتاحي). لسندات القبض/الصرف: تصنيف قديم اختياري؛ السندات الجديدة بلا تصنيف ويُشتق أثرها من نوع السند.';
COMMENT ON COLUMN public.personal_ledger_vouchers.payment_method_id IS
  'معرّف طريقة الدفع من public.payment_methods لحظة الحفظ؛ لا يربط السند بصندوق أو حساب للمنشأة.';
COMMENT ON COLUMN public.personal_ledger_vouchers.payment_method_name IS
  'لقطة اسم طريقة الدفع لحظة الحفظ.';

NOTIFY pgrst, 'reload schema';
