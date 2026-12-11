-- ============================================================================
-- Migration: Google Drive Per-User Backup Integration, Scheduling & Logs
-- ============================================================================
-- 1) Extends public.backup_logs CHECK constraints to record Google Drive
--    manual backups, scheduled backups, and Drive restore operations.
-- 2) Adds public.google_drive_oauth_app_settings (singleton) so the owner can
--    optionally store encrypted Google OAuth Client credentials in the DB when
--    environment variables are not injected.
-- 3) Adds public.google_drive_backup_configs (per user_id) so each authorized
--    user connects their Google Drive account once and maintains their own
--    automated schedule, folder, retention policy, and execution state.
-- ============================================================================

BEGIN;

-- 1) Extend backup_logs action_type & storage_type constraints safely
ALTER TABLE public.backup_logs
  DROP CONSTRAINT IF EXISTS backup_logs_action_type_check;

ALTER TABLE public.backup_logs
  ADD CONSTRAINT backup_logs_action_type_check CHECK (
    action_type = ANY (
      ARRAY[
        'manual_local'::text,
        'manual_cloud'::text,
        'auto_scheduled'::text,
        'pre_restore_safety'::text,
        'google_drive_manual'::text,
        'google_drive_scheduled'::text,
        'google_drive_restore'::text
      ]
    )
  );

ALTER TABLE public.backup_logs
  DROP CONSTRAINT IF EXISTS backup_logs_storage_type_check;

ALTER TABLE public.backup_logs
  ADD CONSTRAINT backup_logs_storage_type_check CHECK (
    storage_type = ANY (
      ARRAY[
        'local'::text,
        'cloud'::text,
        'both'::text,
        'google_drive'::text
      ]
    )
  );

-- 2) Optional DB-stored Google OAuth Client config (fallback when env vars absent)
CREATE TABLE IF NOT EXISTS public.google_drive_oauth_app_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  client_id text NOT NULL,
  client_secret_encrypted text NOT NULL,
  redirect_uri_override text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT google_drive_oauth_app_settings_singleton CHECK (id = 1)
);

ALTER TABLE public.google_drive_oauth_app_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.google_drive_oauth_app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.google_drive_oauth_app_settings TO service_role;

-- 3) Per-user Google Drive backup connection & schedule configuration
CREATE TABLE IF NOT EXISTS public.google_drive_backup_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  user_email text,
  google_account_id text,
  google_email text,
  google_name text,
  google_avatar_url text,
  refresh_token_encrypted text,
  drive_folder_id text,
  drive_folder_name text NOT NULL DEFAULT 'Vortex ERP Backups',
  enabled boolean NOT NULL DEFAULT false,
  frequency text NOT NULL DEFAULT 'daily',
  execution_time text NOT NULL DEFAULT '00:00',
  timezone text NOT NULL DEFAULT 'Asia/Aden',
  weekly_day smallint NOT NULL DEFAULT 0,
  retention_count text NOT NULL DEFAULT 'all',
  last_backup_at timestamp with time zone,
  last_backup_status text,
  last_backup_file_name text,
  last_backup_file_id text,
  last_backup_size_bytes bigint,
  last_error text,
  next_run_at timestamp with time zone,
  last_scheduled_slot text,
  connected_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT google_drive_backup_configs_frequency_check
    CHECK (frequency IN ('twice_daily', 'daily', 'weekly')),
  CONSTRAINT google_drive_backup_configs_execution_time_check
    CHECK (execution_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT google_drive_backup_configs_weekly_day_check
    CHECK (weekly_day BETWEEN 0 AND 6),
  CONSTRAINT google_drive_backup_configs_retention_check
    CHECK (retention_count IN ('all', '30', '15', '7')),
  CONSTRAINT google_drive_backup_configs_status_check
    CHECK (last_backup_status IS NULL OR last_backup_status IN ('success', 'failed', 'in_progress'))
);

CREATE INDEX IF NOT EXISTS idx_google_drive_backup_configs_due
  ON public.google_drive_backup_configs (enabled, next_run_at)
  WHERE enabled = true AND refresh_token_encrypted IS NOT NULL;

ALTER TABLE public.google_drive_backup_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS google_drive_backup_configs_own_select ON public.google_drive_backup_configs;
CREATE POLICY google_drive_backup_configs_own_select
  ON public.google_drive_backup_configs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.google_drive_backup_configs TO service_role;
GRANT SELECT ON TABLE public.google_drive_backup_configs TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
