BEGIN;

-- Keep opening-balance references consistent with invoices and vouchers:
-- separated date parts and a four-digit sequence.
UPDATE public.document_numbering
SET format_tokens = '{PREFIX}-{YYYY}-{MM}-{DD}-{SEQ}',
    padding = 4,
    date_part = 'full',
    separator = '-',
    updated_at = now()
WHERE document_type = 'opening_balance'
  AND scope = 'global';

COMMIT;
