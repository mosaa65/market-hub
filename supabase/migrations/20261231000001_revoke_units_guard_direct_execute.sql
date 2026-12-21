BEGIN;

-- Trigger functions run through the trigger and do not need direct RPC access.
-- PostgreSQL grants EXECUTE to PUBLIC by default, so keep the guard off the
-- exposed RPC surface while preserving the service-role default contract.
REVOKE ALL ON FUNCTION public.units_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.units_guard() TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
