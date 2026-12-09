BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.backup_export_all(integer)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.backup_export_all(integer) FROM PUBLIC, anon, authenticated';
  END IF;

  IF to_regprocedure('public.backup_restore_all(jsonb)') IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.backup_restore_all(jsonb) FROM PUBLIC, anon, authenticated';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;