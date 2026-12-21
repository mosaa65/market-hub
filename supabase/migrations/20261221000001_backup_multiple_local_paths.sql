-- إضافة مسارات جهاز إضافية للنسخ الاحتياطي المحلي.
-- كل مسار يجب أن يكون مربوطًا بالحاوية في Compose عبر
-- BACKUP_ADDITIONAL_PATH_1 و BACKUP_ADDITIONAL_PATH_2 و BACKUP_ADDITIONAL_PATH_3.
ALTER TABLE public.backup_settings
  ADD COLUMN IF NOT EXISTS local_backup_paths jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'backup_settings_local_paths_check'
      AND conrelid = 'public.backup_settings'::regclass
  ) THEN
    ALTER TABLE public.backup_settings
      ADD CONSTRAINT backup_settings_local_paths_check
      CHECK (
        jsonb_typeof(local_backup_paths) = 'array'
        AND jsonb_array_length(local_backup_paths) <= 3
      );
  END IF;
END $$;

COMMENT ON COLUMN public.backup_settings.local_backup_paths IS
  'حتى ثلاثة مسارات مضيفة إضافية لحفظ النسخة نفسها؛ المسار الرئيسي يبقى BACKUP_HOST_PATH.';
