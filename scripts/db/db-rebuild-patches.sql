-- إصلاحات هيكلية تطبقها إعادة البناء الجذرية بعد تهيئة صورة db الرسمية:
-- تُغطي كل ما تحتاجه بذور النظام وما تحتاجه ترحيلات التطبيق، بحيث تعمل
-- إعادة البناء كاملة من أول مرة بلا أي تدخل يدوي.
-- هذه الترقيعات تُطبق فقط على قاعدة فارغة (volumes/db/data جديدة) — لأنها
-- تُستدعى فقط من scripts/db/db-rebuild-local.mjs بعد إعادة إنشاء المجلد.

-- ═══ 0أ) الأدوار النظامية التي لا توفرها صورة db الحالية ═══
DO $$
BEGIN
  IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF to_regrole('service_role') IS NULL THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF to_regrole('supabase_auth_admin') IS NULL THEN CREATE ROLE supabase_auth_admin LOGIN;
  END IF;
  IF to_regrole('supabase_storage_admin') IS NULL THEN CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
  END IF;
END $$;
GRANT anon, authenticated, service_role TO supabase_admin;
GRANT supabase_auth_admin, supabase_storage_admin TO supabase_admin;

-- ═══ 0) مخطط auth و core roles (صورة db الحالية لا توفر مخطط auth إطلاقاً) ═══
GRANT supabase_auth_admin TO supabase_admin;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;
GRANT USAGE ON SCHEMA auth TO postgres, anon, authenticated, service_role, supabase_admin;

-- جدول users قد يكون موجودًا من الصورة مع تعريف مختلف؛ لا نلمسه هنا.
-- الأعمدة الناقصة تُضاف في القسم 1. نبنيه فقط إن كان المخطط فارغًا تمامًا.
DO $$
BEGIN
  IF to_regclass('auth.users') IS NULL THEN
    CREATE TABLE auth.users (
      instance_id uuid,
      id uuid NOT NULL PRIMARY KEY,
      aud varchar(255),
      role varchar(255),
      email varchar(255) UNIQUE,
      encrypted_password varchar(255),
      email_confirmed_at timestamptz,
      invited_at timestamptz,
      confirmation_token varchar(255),
      confirmation_sent_at timestamptz,
      recovery_token varchar(255),
      recovery_sent_at timestamptz,
      email_change varchar(255) NOT NULL DEFAULT '',
      email_change_token_new varchar(255) NOT NULL DEFAULT '',
      email_change_confirm_status smallint NOT NULL DEFAULT 0,
      email_change_sent_at timestamptz,
      new_email varchar(255),
      last_sign_in_at timestamptz,
      raw_app_meta_data jsonb NOT NULL DEFAULT '{}',
      raw_user_meta_data jsonb NOT NULL DEFAULT '{}',
      super_admin bool,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      phone varchar(15) UNIQUE,
      phone_confirm bool NOT NULL DEFAULT false,
      phone_change varchar(255) NOT NULL DEFAULT '',
      phone_change_token varchar(255) NOT NULL DEFAULT '',
      phone_change_sent_at timestamptz,
      new_phone varchar(255),
      confirmed_at timestamptz,
      email_change_token_global varchar(255) NOT NULL DEFAULT '',
      banned_until timestamptz,
      deleted_at timestamptz,
      reauthentication_token varchar(255) NOT NULL DEFAULT '',
      reauthentication_sent_at timestamptz,
      is_sso_user bool NOT NULL DEFAULT false,
      generation_link varchar(255) NOT NULL DEFAULT '',
      email_source text NOT NULL DEFAULT 'seed',
      action_link text
    );
    ALTER TABLE auth.users OWNER TO supabase_auth_admin;
    GRANT ALL ON auth.users TO supabase_auth_admin;
    GRANT SELECT ON auth.users TO postgres, anon, authenticated, service_role;
  END IF;
END $$;

-- ═══ 0أ) الأدوار النظامية التي لا توفرها صورة db الحالية ═══
DO $$
BEGIN
  IF to_regrole('anon') IS NULL THEN CREATE ROLE anon NOLOGIN NOINHERIT;
  END IF;
  IF to_regrole('authenticated') IS NULL THEN CREATE ROLE authenticated NOLOGIN NOINHERIT;
  END IF;
  IF to_regrole('service_role') IS NULL THEN CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
  END IF;
  IF to_regrole('supabase_auth_admin') IS NULL THEN CREATE ROLE supabase_auth_admin LOGIN;
  END IF;
  IF to_regrole('supabase_storage_admin') IS NULL THEN CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
  END IF;
END $$;
GRANT anon, authenticated, service_role TO supabase_admin;
GRANT supabase_auth_admin, supabase_storage_admin TO supabase_admin;

-- ═══ 0ب) مخطط graphql — التسلسل المطلوب من ترحيلات التطبيق. يُحذف بواسطة
-- clean-public ثم يُعاد إنشاؤه هنا في كل جولة قبل الترحيلات.
CREATE SCHEMA IF NOT EXISTS graphql AUTHORIZATION postgres;
CREATE SEQUENCE IF NOT EXISTS graphql.seq_schema_version;
CREATE OR REPLACE FUNCTION graphql.increment_schema_version()
RETURNS void LANGUAGE plpgsql AS $$
DECLARE _seq text;
BEGIN
  SELECT relname INTO _seq
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'graphql' AND relname = 'seq_schema_version'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e');
  IF _seq IS NOT NULL THEN
    PERFORM pg_catalog.nextval('graphql.seq_schema_version');
  END IF;
END $$;
GRANT USAGE ON SCHEMA graphql TO postgres, anon, authenticated, service_role;

-- ═══ 0ج) عمود email_confirmed_at الذي تفتقده صورة db (ترقيع 002 يحتاجه) ═══
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS phone_confirmed_at timestamptz;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_change_confirm_status smallint NOT NULL DEFAULT 0;
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS new_email varchar(255);
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS new_phone varchar(255);
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_change_token_global varchar(255) NOT NULL DEFAULT '';

-- ═══ 1) أعمدة إضافية على auth.users (إن وفرتها الصورة جزئيًا) ═══
ALTER TABLE auth.users
  ADD COLUMN IF NOT EXISTS phone varchar(15),
  ADD COLUMN IF NOT EXISTS phone_change varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone_change_token varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS phone_confirm bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS phone_change_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_change_token_new varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS banned_until timestamptz,
  ADD COLUMN IF NOT EXISTS confirmation_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS recovery_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS email_change_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS invited_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_super_admin bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_sso_user bool NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reauthentication_token varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS reauthentication_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS generation_link varchar(255) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS email_source text NOT NULL DEFAULT 'seed',
  ADD COLUMN IF NOT EXISTS action_link text;

-- ═══ 2) auth.identities بالشكل الكامل لـ GoTrue ═══
CREATE TABLE IF NOT EXISTS auth.identities (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider_id text NOT NULL,
  provider text NOT NULL,
  identity_data jsonb NOT NULL DEFAULT '{}',
  last_sign_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  email text GENERATED ALWAYS AS (lower(identity_data ->> 'email')) STORED,
  UNIQUE (provider, provider_id)
);
ALTER TABLE auth.identities OWNER TO supabase_auth_admin;
CREATE INDEX IF NOT EXISTS identities_user_id_idx ON auth.identities (user_id);
GRANT ALL ON auth.identities TO supabase_auth_admin;

-- ═══ 3) مخطط storage كامل (جداول + دوال + ترحيلات) ═══
DO $$ BEGIN
  IF to_regrole('supabase_storage_admin') IS NULL THEN CREATE ROLE supabase_storage_admin LOGIN NOINHERIT;
  END IF;
END $$;
GRANT supabase_storage_admin TO supabase_admin;
CREATE SCHEMA IF NOT EXISTS storage AUTHORIZATION supabase_storage_admin;
GRANT USAGE ON SCHEMA extensions TO supabase_storage_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA extensions TO supabase_storage_admin;
SET ROLE supabase_storage_admin;
CREATE TABLE IF NOT EXISTS storage.buckets (
  id text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  owner uuid,
  public bool NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  file_size_limit bigint,
  allowed_mime_types text[],
  owner_id text,
  type text NOT NULL DEFAULT 'STANDARD' CHECK (type IN ('STANDARD','ANALYTICS'))
);
CREATE TABLE IF NOT EXISTS storage.objects (
  id uuid NOT NULL DEFAULT extensions.uuid_generate_v4() PRIMARY KEY,
  bucket_id text NOT NULL REFERENCES storage.buckets(id) ON DELETE CASCADE,
  name text NOT NULL,
  owner uuid,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_accessed_at timestamptz,
  path_tokens text[] GENERATED ALWAYS AS (string_to_array(name, '/')) STORED,
  version text,
  owner_id text,
  user_metadata jsonb,
  UNIQUE (bucket_id, name)
);
-- صورة storage-api الحديثة تتوقع last_accessed_at؛ نضمن وجوده على القواعد القديمة أيضاً.
ALTER TABLE storage.objects ADD COLUMN IF NOT EXISTS last_accessed_at timestamptz;
CREATE INDEX IF NOT EXISTS bname ON storage.objects (bucket_id);
CREATE INDEX IF NOT EXISTS name_prefix ON storage.objects (bucket_id, name text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_frozen_objects ON storage.objects (bucket_id) WHERE version IS NOT NULL;
CREATE TABLE IF NOT EXISTS storage.migrations (
  id integer PRIMARY KEY,
  name text NOT NULL,
  hash text,
  applied_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO storage.migrations (id, name)
SELECT 0, 'baseline' WHERE NOT EXISTS (SELECT 1 FROM storage.migrations);

CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/') $$;

CREATE OR REPLACE FUNCTION storage.filename(name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)]
$$;

CREATE OR REPLACE FUNCTION storage.extension(name text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(NULLIF(split_part(name, '.', array_length(string_to_array(name, '.'), 1)), ''), '')
$$;

CREATE OR REPLACE FUNCTION storage.get_size_limit(bucket_id text) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT file_size_limit FROM storage.buckets WHERE id = bucket_id
$$;

CREATE OR REPLACE FUNCTION storage.get_allowed_mime_types(bucket_id text) RETURNS text[]
LANGUAGE sql STABLE AS $$
  SELECT allowed_mime_types FROM storage.buckets WHERE id = bucket_id
$$;

CREATE OR REPLACE FUNCTION storage.add_prefix(old_path text, bucket_id text) RETURNS text
LANGUAGE sql AS $$ SELECT bucket_id || '/object/' || old_path $$;

CREATE OR REPLACE FUNCTION storage.update_name(id uuid, name text) RETURNS void
LANGUAGE sql AS $$ UPDATE storage.objects SET name = $2 WHERE storage.objects.id = $1 $$;

CREATE OR REPLACE FUNCTION storage.update_size(id uuid, size bigint) RETURNS void
LANGUAGE sql AS $$
  UPDATE storage.objects SET metadata = jsonb_set(metadata, '{size}', to_jsonb($2)) WHERE storage.objects.id = $1
$$;

CREATE OR REPLACE FUNCTION storage.update_mtime(id uuid, mtime timestamptz) RETURNS void
LANGUAGE sql AS $$
  UPDATE storage.objects SET metadata = jsonb_set(metadata, '{mtime}', to_jsonb($2)) WHERE storage.objects.id = $1
$$;
RESET ROLE;

GRANT USAGE ON SCHEMA storage TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA storage TO supabase_storage_admin;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA storage TO postgres, anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA storage TO postgres, anon, authenticated, service_role;

-- ═══ 4) ترقيع علوي الهويات المفقودة من صورة db القديمة ═══
-- (تُطبق دفعة واحدة ثم تُترك؛ لا تتكرر لأنها كلها IF NOT EXISTS)

