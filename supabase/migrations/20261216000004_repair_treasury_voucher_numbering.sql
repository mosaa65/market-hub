BEGIN;

-- تثبيت إعدادات سندات القبض والصرف العامة على محرك الترقيم المركزي.
-- لا نعيد كتابة أرقام المستندات الموجودة؛ الإعدادات تؤثر في الأرقام الجديدة فقط.
UPDATE public.document_numbering
SET prefix = CASE document_type
               WHEN 'treasury_receipt_voucher' THEN 'RV'
               WHEN 'treasury_payment_voucher' THEN 'PV'
             END,
    separator = '-',
    format_tokens = '{PREFIX}-{YYYY}-{SEQ}',
    padding = 4,
    date_part = 'year',
    reset_policy = 'never',
    is_active = true,
    updated_at = now()
WHERE document_type IN ('treasury_receipt_voucher', 'treasury_payment_voucher')
  AND scope = 'global';

COMMIT;
