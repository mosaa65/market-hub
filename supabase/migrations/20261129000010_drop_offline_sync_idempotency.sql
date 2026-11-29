-- ==============================================================================
-- 20261129000010_drop_offline_sync_idempotency.sql
--
-- Remove deprecated offline sync artifacts (public.sync_idempotency_keys and
-- public.sync_apply_operation if present) following the execution of
-- OFFLINE_PWA_REMOVAL_PLAN.md.
--
-- Safety verification:
-- 1. Full backup created: MarketHubBackups/20261129-212143 (database.dump)
-- 2. Audit confirmed sync_idempotency_keys row count = 0
-- 3. sync_apply_operation is already absent from pg_proc
-- ==============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.sync_apply_operation(
  text,
  text,
  text,
  text,
  jsonb
);

DROP TABLE IF EXISTS public.sync_idempotency_keys CASCADE;

COMMIT;

NOTIFY pgrst, 'reload schema';
