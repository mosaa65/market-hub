import { supabase } from "@/integrations/supabase/client";
import type { BackupJobKind, BackupJobRow } from "@/lib/backup/control-plane";

/** Queues a backup / verify / delete request for the backup worker. */
export async function requestBackupJob(input: {
  kind: BackupJobKind;
  targetFile?: string | null;
  note?: string | null;
}): Promise<BackupJobRow> {
  const { data, error } = await supabase.rpc("request_backup_job", {
    p_kind: input.kind,
    p_target_file: input.targetFile ?? undefined,
    p_note: input.note ?? undefined,
  });
  if (error) throw new Error(error.message);
  return data as unknown as BackupJobRow;
}

/** Cancels a request the worker has not picked up yet. */
export async function cancelBackupJob(jobId: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_backup_job", { p_job_id: jobId });
  if (error) throw new Error(error.message);
}

/** Queues an owner-only isolated staging restore; this never targets the live database. */
export async function requestBackupStagingRestore(input: {
  targetFile: string;
  note?: string | null;
}): Promise<BackupJobRow> {
  const { data, error } = await (supabase.rpc as any)("request_backup_staging_restore", {
    p_target_file: input.targetFile,
    p_note: input.note ?? null,
  });
  if (error) throw new Error(error.message);
  return data as unknown as BackupJobRow;
}
