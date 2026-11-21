-- Migration: Add CURRENT_ASSET to opening_balance_lines section check constraint
ALTER TABLE public.opening_balance_lines
  DROP CONSTRAINT IF EXISTS opening_balance_lines_section_check;

ALTER TABLE public.opening_balance_lines
  ADD CONSTRAINT opening_balance_lines_section_check
  CHECK (section = ANY (ARRAY[
    'STOCK'::text,
    'RECEIVABLE'::text,
    'PAYABLE'::text,
    'CURRENT_ASSET'::text,
    'CASH'::text,
    'BANK'::text,
    'ASSET'::text,
    'LIABILITY'::text,
    'CAPITAL'::text
  ]));
