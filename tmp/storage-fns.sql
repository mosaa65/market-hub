-- storage helper functions expected by the app migrations and storage-api
SET ROLE supabase_storage_admin;

CREATE OR REPLACE FUNCTION storage.foldername(name text)
RETURNS text[] AS $$
  SELECT string_to_array(name, '/');
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION storage.filename(name text)
RETURNS text AS $$
  SELECT (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)];
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION storage.extension(name text)
RETURNS text AS $$
  SELECT ('f' || split_part(name, '.', array_length(string_to_array(name, '/'), 1) * 0 + (CASE WHEN position('.' in (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]) > 0 THEN 1 ELSE 0 END)))::text;
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION storage.get_size_limit(bucket_id text)
RETURNS bigint AS $$
  SELECT file_size_limit FROM storage.buckets WHERE id = bucket_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION storage.get_allowed_mime_types(bucket_id text)
RETURNS text[] AS $$
  SELECT allowed_mime_types FROM storage.buckets WHERE id = bucket_id;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION storage.add_prefix(old_path text, bucket_id text)
RETURNS text AS $$
  SELECT bucket_id || '/object/' || old_path;
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION storage.update_name(id uuid, name text)
RETURNS void AS $$
  UPDATE storage.objects SET name = $2 WHERE storage.objects.id = $1;
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION storage.update_size(id uuid, size bigint)
RETURNS void AS $$
  UPDATE storage.objects SET metadata = jsonb_set(metadata, '{size}', to_jsonb($2)) WHERE storage.objects.id = $1;
$$ LANGUAGE sql;

CREATE OR REPLACE FUNCTION storage.update_mtime(id uuid, mtime timestamptz)
RETURNS void AS $$
  UPDATE storage.objects SET metadata = jsonb_set(metadata, '{mtime}', to_jsonb($2)) WHERE storage.objects.id = $1;
$$ LANGUAGE sql;

RESET ROLE;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA storage TO postgres, anon, authenticated, service_role;
