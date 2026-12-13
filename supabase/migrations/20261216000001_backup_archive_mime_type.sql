BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'tenant-backups') THEN
    RAISE EXCEPTION 'Required storage bucket tenant-backups does not exist';
  END IF;
END;
$$;

UPDATE storage.buckets
   SET allowed_mime_types = ARRAY['application/json', 'application/octet-stream']::text[]
 WHERE id = 'tenant-backups';

COMMIT;