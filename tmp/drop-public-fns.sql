DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid AS fnoid FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' LOOP
    EXECUTE 'DROP FUNCTION ' || r.fnoid::regprocedure::text;
  END LOOP;
END $$;
