-- The system cash supplier is an aggregate counterparty for immediate purchases,
-- not a real supplier account that can carry an opening payable or advance.
-- Keep this invariant in the database as well as in the application layer.
CREATE OR REPLACE FUNCTION public.reject_cash_supplier_opening_balance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  IF NEW.section = 'PAYABLE'
     AND NEW.supplier_id IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.opening_balance_documents d
        WHERE d.id = NEW.document_id
          AND d.reverses_document_id IS NULL
     )
     AND EXISTS (
       SELECT 1
         FROM public.suppliers s
        WHERE s.id = NEW.supplier_id
          AND s.is_system
     ) THEN
    RAISE EXCEPTION
      'Opening balances cannot be assigned to the system cash supplier; record balances against the actual suppliers'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS opening_balance_lines_reject_cash_supplier ON public.opening_balance_lines;
CREATE TRIGGER opening_balance_lines_reject_cash_supplier
  BEFORE INSERT OR UPDATE OF section, supplier_id
  ON public.opening_balance_lines
  FOR EACH ROW
  EXECUTE FUNCTION public.reject_cash_supplier_opening_balance();

COMMENT ON FUNCTION public.reject_cash_supplier_opening_balance() IS
  'Prevents opening payable/advance lines from being assigned to the aggregate system cash supplier.';