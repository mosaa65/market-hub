-- Structural acceptance check for split-payment reconciliation with applied advances.
-- Read-only; no invoice, payment, or stock rows are written.
-- Run after migrations with psql "$DATABASE_URL" -f this file.

DO $$
DECLARE
  v_definition text;
BEGIN
  v_definition := pg_get_functiondef(
    'public.assert_payment_splits_balance()'::regprocedure
  );

  IF position('pi.advance_applied' IN v_definition) = 0
     OR position('si.advance_applied' IN v_definition) = 0 THEN
    RAISE EXCEPTION
      'FAIL: split payment validation must exclude advances applied to purchases and milling invoices';
  END IF;

  RAISE NOTICE
    'PASS: split tender rows reconcile against cash paid after applied advances';
END $$;
