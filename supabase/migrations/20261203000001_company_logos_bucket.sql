-- ============================================================================
-- 20261203000001_company_logos_bucket.sql
-- Create public `company-logos` storage bucket and RLS policies so tenants
-- can upload and display their company logo in settings and printed receipts.
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'company-logos',
  'company-logos',
  true,
  3145728,
  ARRAY['image/png', 'image/jpeg', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'company_logos_public_read'
  ) THEN
    CREATE POLICY company_logos_public_read
      ON storage.objects FOR SELECT
      USING (bucket_id = 'company-logos');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'company_logos_auth_insert'
  ) THEN
    CREATE POLICY company_logos_auth_insert
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (bucket_id = 'company-logos');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'company_logos_auth_update'
  ) THEN
    CREATE POLICY company_logos_auth_update
      ON storage.objects FOR UPDATE
      TO authenticated
      USING (bucket_id = 'company-logos');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'company_logos_auth_delete'
  ) THEN
    CREATE POLICY company_logos_auth_delete
      ON storage.objects FOR DELETE
      TO authenticated
      USING (bucket_id = 'company-logos');
  END IF;
END $$;
