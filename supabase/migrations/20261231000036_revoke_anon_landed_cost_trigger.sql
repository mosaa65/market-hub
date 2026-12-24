-- Trigger functions are invoked by PostgreSQL and must not be callable through
-- the public API. Keep the service-role grant for the local migration security contract.
BEGIN;

REVOKE ALL ON FUNCTION public.tg_landed_cost_items_currency_guard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tg_landed_cost_items_currency_guard() TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
