-- Supabase storage schema baseline (matches supabase/storage-api v1.81.0 expectations)
SET ROLE supabase_storage_admin;

CREATE TABLE IF NOT EXISTS storage.buckets (
  id text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  owner uuid NULL,
  public bool NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  file_size_limit bigint NULL,
  allowed_mime_types text[] NULL,
  owner_id text NULL,
  type text NOT NULL DEFAULT 'STANDARD' CHECK (type IN ('STANDARD','ANALYTICS'))
);

CREATE TABLE IF NOT EXISTS storage.objects (
  id uuid NOT NULL DEFAULT extensions.uuid_generate_v4() PRIMARY KEY,
  bucket_id text NOT NULL REFERENCES storage.buckets(id) ON DELETE CASCADE,
  name text NOT NULL,
  owner uuid NULL,
  metadata jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  path_tokens text[] GENERATED ALWAYS AS (string_to_array(name, '/')) STORED,
  version text,
  owner_id text,
  user_metadata jsonb,
  UNIQUE (bucket_id, name)
);

CREATE INDEX IF NOT EXISTS bname ON storage.objects (bucket_id);
CREATE INDEX IF NOT EXISTS name_prefix ON storage.objects (bucket_id, name text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_frozen_objects ON storage.objects (bucket_id) WHERE version IS NOT NULL;

CREATE TABLE IF NOT EXISTS storage.migrations (
  id integer PRIMARY KEY,
  name text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO storage.migrations (id, name)
SELECT 0, 'baseline'
WHERE NOT EXISTS (SELECT 1 FROM storage.migrations);

CREATE OR REPLACE FUNCTION storage.add_prefix(old_path text, bucket_id text)
RETURNS text AS $$
  SELECT bucket_id || '/object/' || old_path;
$$ LANGUAGE sql;

RESET ROLE;

GRANT USAGE ON SCHEMA storage TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA storage TO supabase_storage_admin;
GRANT ALL ON ALL SEQUENCES IN SCHEMA storage TO supabase_storage_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA storage TO postgres, anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
