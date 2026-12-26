BEGIN;

-- Staging restore requests are deliberately separate from live database restore.
ALTER TABLE public.backup_jobs
  DROP CONSTRAINT IF EXISTS backup_jobs_kind_check;

ALTER TABLE public.backup_jobs
  ADD CONSTRAINT backup_jobs_kind_check
  CHECK (kind IN ('backup', 'verify', 'delete', 'restore_staging'));

CREATE OR REPLACE FUNCTION public.request_backup_staging_restore(
  p_target_file text,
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
BEGIN
  IF v_uid IS NULL OR NOT public.has_role(v_uid, 'owner'::public.app_role) THEN
    RAISE EXCEPTION 'استعادة النسخ إلى قاعدة تجريبية متاحة للمالك فقط'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_target_file IS NULL OR p_target_file !~ '^VortexERP - Backup - [0-9]{4}-[0-9]{2}-[0-9]{2} - [A-Za-z0-9 -]+\.vortexbak$' THEN
    RAISE EXCEPTION 'اسم ملف النسخة غير صالح'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.backup_logs
     WHERE file_name = p_target_file
       AND status = 'success'
       AND storage_type <> 'google_drive'
       AND COALESCE(metadata->>'deleted_at', '') = ''
  ) THEN
    RAISE EXCEPTION 'النسخة المطلوبة غير موجودة أو محذوفة'
      USING ERRCODE = 'no_data_found';
  END IF;

  IF p_note IS NOT NULL AND length(p_note) > 300 THEN
    RAISE EXCEPTION 'ملاحظة الاستعادة أطول من الحد المسموح'
      USING ERRCODE = 'string_data_right_truncation';
  END IF;

  SELECT COALESCE(NULLIF(trim(p.full_name), ''), u.email, 'مالك')
    INTO v_name
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
   WHERE u.id = v_uid;

  BEGIN
    INSERT INTO public.backup_jobs (
      kind, target_file, note, requested_by, requested_by_name
    )
    VALUES (
      'restore_staging', p_target_file, NULLIF(trim(COALESCE(p_note, '')), ''), v_uid, v_name
    )
    RETURNING * INTO v_job;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'توجد استعادة تجريبية معلقة لهذه النسخة بالفعل'
      USING ERRCODE = 'unique_violation';
  END;

  RETURN v_job;
END;
$$;

REVOKE ALL ON FUNCTION public.request_backup_staging_restore(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_backup_staging_restore(text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.request_backup_staging_restore(text, text) IS
  'Queues an owner-only restore into a new isolated staging database. It never replaces the live database.';

COMMIT;
