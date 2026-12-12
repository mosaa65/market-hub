-- =============================================================================
-- Backup control plane for the Docker backup-worker
-- -----------------------------------------------------------------------------
-- The browser export/restore engine was disabled (20261209000001) because it
-- read tenant data with the user's session and produced incomplete snapshots.
-- Backups are now produced by the standalone `backup-worker` container. These
-- tables let the web UI drive and observe that worker WITHOUT giving the
-- browser any database-dump capability:
--
--   backup_settings       singleton schedule/destination/retention chosen in
--                         the UI. The worker reads it every poll; when the row
--                         is absent the worker keeps its environment defaults.
--   backup_jobs           queue of explicit requests (backup now, verify a
--                         package, delete a package) claimed by the worker.
--   backup_worker_status  singleton heartbeat + live phase published by the
--                         worker (effective config, next run, disk, versions).
--
-- Only owners/managers can read. Only owners can change settings or delete
-- packages. The browser never writes to jobs/status directly: requests go
-- through SECURITY DEFINER RPCs that validate role, kind and file name.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Settings (singleton)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.backup_settings (
  id smallint PRIMARY KEY DEFAULT 1,
  schedule_enabled boolean NOT NULL DEFAULT true,
  frequency text NOT NULL DEFAULT 'daily',
  execution_time text NOT NULL DEFAULT '00:00',
  timezone text NOT NULL DEFAULT 'Asia/Aden',
  weekly_day smallint NOT NULL DEFAULT 0,
  retention_count integer,
  destination text NOT NULL DEFAULT 'both',
  alerts_enabled boolean NOT NULL DEFAULT true,
  stale_after_hours integer NOT NULL DEFAULT 36,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT backup_settings_singleton CHECK (id = 1),
  CONSTRAINT backup_settings_frequency_check CHECK (frequency IN ('twice_daily', 'daily', 'weekly')),
  CONSTRAINT backup_settings_time_check CHECK (execution_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT backup_settings_timezone_check CHECK (length(timezone) BETWEEN 1 AND 64),
  CONSTRAINT backup_settings_weekday_check CHECK (weekly_day BETWEEN 0 AND 6),
  CONSTRAINT backup_settings_retention_check CHECK (retention_count IS NULL OR retention_count BETWEEN 1 AND 365),
  CONSTRAINT backup_settings_destination_check CHECK (destination IN ('filesystem', 'storage', 'both')),
  CONSTRAINT backup_settings_stale_check CHECK (stale_after_hours BETWEEN 1 AND 720)
);

COMMENT ON TABLE public.backup_settings IS
  'إعدادات عامل النسخ الاحتياطي الخادمي (صف واحد). يقرؤها backup-worker دورياً؛ غياب الصف يعني استخدام متغيرات البيئة.';
COMMENT ON COLUMN public.backup_settings.retention_count IS 'NULL = الاحتفاظ بكل النسخ';

CREATE OR REPLACE FUNCTION public.backup_settings_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Rejects unknown IANA zones with a clear message instead of a worker crash.
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'المنطقة الزمنية غير معروفة: %', NEW.timezone USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_backup_settings_before_write ON public.backup_settings;
CREATE TRIGGER trg_backup_settings_before_write
  BEFORE INSERT OR UPDATE ON public.backup_settings
  FOR EACH ROW EXECUTE FUNCTION public.backup_settings_before_write();

ALTER TABLE public.backup_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_settings_staff_read ON public.backup_settings;
CREATE POLICY backup_settings_staff_read ON public.backup_settings
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role)
      OR public.has_role(auth.uid(), 'manager'::public.app_role));

DROP POLICY IF EXISTS backup_settings_owner_insert ON public.backup_settings;
CREATE POLICY backup_settings_owner_insert ON public.backup_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

DROP POLICY IF EXISTS backup_settings_owner_update ON public.backup_settings;
CREATE POLICY backup_settings_owner_update ON public.backup_settings
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'owner'::public.app_role));

REVOKE ALL ON public.backup_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.backup_settings TO authenticated;
GRANT ALL ON public.backup_settings TO service_role;

-- ---------------------------------------------------------------------------
-- 2. backup_logs: allow worker-run manual backups
-- ---------------------------------------------------------------------------
ALTER TABLE public.backup_logs DROP CONSTRAINT IF EXISTS backup_logs_action_type_check;
ALTER TABLE public.backup_logs ADD CONSTRAINT backup_logs_action_type_check
  CHECK (action_type IN (
    'manual_local', 'manual_cloud', 'auto_scheduled', 'pre_restore_safety', 'manual_server',
    -- Google Drive backups (20261211000002_google_drive_backups.sql) share this log.
    'google_drive_manual', 'google_drive_scheduled', 'google_drive_restore'
  ));

CREATE INDEX IF NOT EXISTS idx_backup_logs_created ON public.backup_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_backup_logs_file_name ON public.backup_logs (file_name);

-- ---------------------------------------------------------------------------
-- 3. Job queue
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.backup_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  target_file text,
  note text,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by_name text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz,
  phase text,
  backup_log_id uuid REFERENCES public.backup_logs(id) ON DELETE SET NULL,
  result jsonb,
  error_message text,
  CONSTRAINT backup_jobs_kind_check CHECK (kind IN ('backup', 'verify', 'delete')),
  CONSTRAINT backup_jobs_status_check CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  CONSTRAINT backup_jobs_note_check CHECK (note IS NULL OR length(note) <= 300),
  CONSTRAINT backup_jobs_target_check CHECK (
    target_file IS NULL
    OR target_file ~ '^VortexERP - Backup - [0-9]{4}-[0-9]{2}-[0-9]{2} - [A-Za-z0-9 -]+\.vortexbak$'
  ),
  CONSTRAINT backup_jobs_target_required CHECK ((kind = 'backup') = (target_file IS NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS backup_jobs_one_active_backup
  ON public.backup_jobs (kind) WHERE kind = 'backup' AND status IN ('queued', 'running');
CREATE UNIQUE INDEX IF NOT EXISTS backup_jobs_one_active_per_file
  ON public.backup_jobs (kind, target_file) WHERE kind <> 'backup' AND status IN ('queued', 'running');
CREATE INDEX IF NOT EXISTS backup_jobs_queue_idx
  ON public.backup_jobs (requested_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS backup_jobs_recent_idx ON public.backup_jobs (requested_at DESC);

ALTER TABLE public.backup_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_jobs_staff_read ON public.backup_jobs;
CREATE POLICY backup_jobs_staff_read ON public.backup_jobs
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role)
      OR public.has_role(auth.uid(), 'manager'::public.app_role));

REVOKE ALL ON public.backup_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.backup_jobs TO authenticated;
GRANT ALL ON public.backup_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.request_backup_job(
  p_kind text,
  p_target_file text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS public.backup_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text;
  v_job public.backup_jobs;
  v_latest text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'المصادقة مطلوبة' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_kind NOT IN ('backup', 'verify', 'delete') THEN
    RAISE EXCEPTION 'نوع طلب النسخ غير معروف' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF p_kind = 'delete' THEN
    IF NOT public.has_role(v_uid, 'owner'::public.app_role) THEN
      RAISE EXCEPTION 'حذف النسخ الاحتياطية متاح للمالك فقط' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT (public.has_role(v_uid, 'owner'::public.app_role)
          OR public.has_role(v_uid, 'manager'::public.app_role)) THEN
    RAISE EXCEPTION 'حقوق المالك أو المدير مطلوبة' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_kind = 'backup' THEN
    p_target_file := NULL;
  ELSE
    IF p_target_file IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.backup_logs
       WHERE file_name = p_target_file
         AND status = 'success'
         AND storage_type <> 'google_drive'
         AND COALESCE(metadata->>'deleted_at', '') = ''
    ) THEN
      RAISE EXCEPTION 'النسخة المطلوبة غير موجودة في السجل' USING ERRCODE = 'no_data_found';
    END IF;

    IF p_kind = 'delete' THEN
      -- Never let the UI delete the only proof that the system is protected.
      SELECT file_name INTO v_latest
        FROM public.backup_logs
       WHERE status = 'success'
         AND storage_type <> 'google_drive'
         AND COALESCE(metadata->>'deleted_at', '') = ''
       ORDER BY created_at DESC
       LIMIT 1;
      IF v_latest = p_target_file THEN
        RAISE EXCEPTION 'لا يمكن حذف أحدث نسخة ناجحة' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  SELECT COALESCE(NULLIF(trim(p.full_name), ''), u.email, 'مستخدم')
    INTO v_name
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
   WHERE u.id = v_uid;

  BEGIN
    INSERT INTO public.backup_jobs (kind, target_file, note, requested_by, requested_by_name)
    VALUES (p_kind, p_target_file, NULLIF(trim(COALESCE(p_note, '')), ''), v_uid, v_name)
    RETURNING * INTO v_job;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'يوجد طلب مماثل بانتظار التنفيذ بالفعل' USING ERRCODE = 'unique_violation';
  END;

  RETURN v_job;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_backup_job(p_job_id uuid)
RETURNS public.backup_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.backup_jobs;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'owner'::public.app_role)
       OR public.has_role(auth.uid(), 'manager'::public.app_role)) THEN
    RAISE EXCEPTION 'حقوق المالك أو المدير مطلوبة' USING ERRCODE = 'insufficient_privilege';
  END IF;

  UPDATE public.backup_jobs
     SET status = 'cancelled', finished_at = now()
   WHERE id = p_job_id AND status = 'queued'
  RETURNING * INTO v_job;

  IF v_job.id IS NULL THEN
    RAISE EXCEPTION 'لا يمكن إلغاء طلب بدأ تنفيذه أو انتهى' USING ERRCODE = 'check_violation';
  END IF;
  RETURN v_job;
END;
$$;

REVOKE ALL ON FUNCTION public.request_backup_job(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_backup_job(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_backup_job(text, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_backup_job(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Worker heartbeat / live status (singleton, written by the worker only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.backup_worker_status (
  id smallint PRIMARY KEY DEFAULT 1,
  worker_version text,
  hostname text,
  started_at timestamptz,
  checked_at timestamptz NOT NULL DEFAULT now(),
  running boolean NOT NULL DEFAULT false,
  current_job_id uuid,
  phase text,
  phase_started_at timestamptz,
  settings_source text,
  effective_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  next_run_at timestamptz,
  last_success_at timestamptz,
  last_failure_at timestamptz,
  last_error text,
  package_count integer,
  package_bytes bigint,
  disk_free_bytes bigint,
  disk_total_bytes bigint,
  pg_dump_version text,
  encryption_key_source text,
  capabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT backup_worker_status_singleton CHECK (id = 1)
);

ALTER TABLE public.backup_worker_status ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_worker_status_staff_read ON public.backup_worker_status;
CREATE POLICY backup_worker_status_staff_read ON public.backup_worker_status
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'owner'::public.app_role)
      OR public.has_role(auth.uid(), 'manager'::public.app_role));

REVOKE ALL ON public.backup_worker_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.backup_worker_status TO authenticated;
GRANT ALL ON public.backup_worker_status TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
