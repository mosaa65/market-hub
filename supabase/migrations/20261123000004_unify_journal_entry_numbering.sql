-- Keep all journal-entry numbers on the shared, configurable document-numbering
-- sequence. Existing entry_number values remain untouched.
CREATE OR REPLACE FUNCTION public.next_journal_number(p_date date)
RETURNS text
LANGUAGE sql
SET search_path TO 'public'
AS $$
  SELECT public.fn_next_document_number(
    'journal_entry',
    NULL::uuid,
    NULL::uuid,
    NULL::uuid,
    p_date::timestamp with time zone
  )
$$;

COMMENT ON FUNCTION public.next_journal_number(date) IS
  'Generates journal entry numbers through the configured journal_entry document numbering and shared atomic sequence.';
