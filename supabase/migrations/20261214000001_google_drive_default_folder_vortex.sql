-- النسخ الاحتياطية في Google Drive تُحفظ داخل مجلد باسم "vortex".
-- يغيّر الافتراضي وينقل الإعدادات التي ما زالت على الاسم القديم الافتراضي.
-- عند أول نسخة بعد التغيير يُنشأ/يُستخدم مجلد "vortex" تلقائياً.
ALTER TABLE public.google_drive_backup_configs
  ALTER COLUMN drive_folder_name SET DEFAULT 'vortex';

UPDATE public.google_drive_backup_configs
   SET drive_folder_name = 'vortex',
       updated_at = now()
 WHERE drive_folder_name = 'Vortex ERP Backups';
