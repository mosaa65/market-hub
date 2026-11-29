BEGIN;

UPDATE public.document_numbering
SET format_tokens = '{PREFIX}-{YYYY}{MM}{DD}-{SEQ}',
    date_part = 'full',
    updated_at = now()
WHERE document_type = 'opening_balance';

COMMIT;
