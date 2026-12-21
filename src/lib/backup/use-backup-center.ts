import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api/nest-client";
import { cancelBackupJob, requestBackupJob } from "@/domains/backup/services/backup-jobs";
import {
  DEFAULT_BACKUP_SETTINGS,
  computeProtectionState,
  type BackupJobKind,
  type BackupJobRow,
  type BackupLogRow,
  type BackupSettingsRow,
  type BackupWorkerStatus,
  type ProtectionState,
} from "./control-plane";

const BACKUP_CENTER_QUERY_KEY = ["backup-center"] as const;

export interface BackupCenterData {
  /** false when migration 20261211000001 is not applied yet. */
  controlPlaneReady: boolean;
  status: BackupWorkerStatus | null;
  /** null = the owner never saved settings; the worker runs on its environment. */
  settings: BackupSettingsRow | null;
  logs: BackupLogRow[];
  jobs: BackupJobRow[];
}

function isMissingRelation(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    error.code === "PGRST202" ||
    /does not exist|could not find the table/i.test(error.message ?? "")
  );
}

async function fetchBackupCenter(): Promise<BackupCenterData> {
  const [statusRes, settingsRes, logsRes, jobsRes] = await Promise.all([
    supabase.from("backup_worker_status").select("*").eq("id", 1).maybeSingle(),
    supabase.from("backup_settings").select("*").eq("id", 1).maybeSingle(),
    supabase
      .from("backup_logs")
      .select(
        "id, actor_id, actor_name, action_type, storage_type, status, file_name, file_size_bytes, metadata, error_message, created_at",
      )
      // Google Drive uploads have their own panel and are not server packages.
      .neq("storage_type", "google_drive")
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("backup_jobs").select("*").order("requested_at", { ascending: false }).limit(40),
  ]);

  if (isMissingRelation(statusRes.error) || isMissingRelation(jobsRes.error)) {
    return {
      controlPlaneReady: false,
      status: null,
      settings: null,
      logs: (logsRes.data ?? []) as unknown as BackupLogRow[],
      jobs: [],
    };
  }
  const firstError = statusRes.error || settingsRes.error || logsRes.error || jobsRes.error;
  if (firstError) throw new Error(firstError.message);

  return {
    controlPlaneReady: true,
    status: (statusRes.data ?? null) as unknown as BackupWorkerStatus | null,
    settings: (settingsRes.data ?? null) as unknown as BackupSettingsRow | null,
    logs: (logsRes.data ?? []) as unknown as BackupLogRow[],
    jobs: (jobsRes.data ?? []) as unknown as BackupJobRow[],
  };
}

export function useBackupCenter(enabled = true, options: { background?: boolean } = {}) {
  return useQuery({
    queryKey: BACKUP_CENTER_QUERY_KEY,
    queryFn: fetchBackupCenter,
    enabled,
    staleTime: 2_000,
    // Poll fast while the worker is busy or a request waits, slowly otherwise.
    refetchInterval: (query) => {
      const data = query.state.data as BackupCenterData | undefined;
      if (!data?.controlPlaneReady) return 60_000;
      const busy =
        data.status?.running ||
        data.jobs.some((job) => job.status === "queued" || job.status === "running");
      if (options.background) return busy ? 15_000 : 120_000;
      return busy ? 3_000 : 20_000;
    },
    refetchOnWindowFocus: true,
  });
}

export function useBackupCenterActions() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: BACKUP_CENTER_QUERY_KEY });

  const requestJob = useMutation({
    mutationFn: (input: {
      kind: BackupJobKind;
      targetFile?: string | null;
      note?: string | null;
    }) => requestBackupJob(input),
    onSettled: refresh,
  });

  const cancelJob = useMutation({
    mutationFn: (jobId: string) => cancelBackupJob(jobId),
    onSettled: refresh,
  });

  const saveSettings = useMutation({
    mutationFn: async (settings: BackupSettingsRow) => {
      const payload = {
        id: 1,
        schedule_enabled: settings.schedule_enabled,
        frequency: settings.frequency,
        execution_time: settings.execution_time,
        timezone: settings.timezone,
        weekly_day: settings.weekly_day,
        retention_count: settings.retention_count,
        local_backup_paths: (settings.local_backup_paths ?? []).slice(0, 3),
        destination: settings.destination,
        alerts_enabled: settings.alerts_enabled,
        stale_after_hours: settings.stale_after_hours,
      };
      const { error } = await supabase
        .from("backup_settings")
        .upsert(payload as never, { onConflict: "id" });
      if (error) throw new Error(error.message);
    },
    onSettled: refresh,
  });

  return { requestJob, cancelJob, saveSettings, refresh };
}

/** Downloads an encrypted package through the API (host copy, then Storage). */
export async function downloadBackupPackage(fileName: string): Promise<void> {
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (!token) throw new Error("يرجى تسجيل الدخول أولاً");
  const response = await fetch(
    `${API_BASE_URL.replace(/\/$/, "")}/reports/backup-download/${encodeURIComponent(fileName)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.error?.message || body?.message || "تعذر تنزيل النسخة");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Backup health for the notification centre and the top-bar bell. Only
 * owners/managers query it (RLS hides the tables from everyone else).
 */
export function useBackupHealth(): ProtectionState | null {
  const { hasRole } = useAuth();
  const canSee = hasRole("owner") || hasRole("manager");
  const query = useBackupCenter(canSee, { background: true });
  if (!canSee || !query.data?.controlPlaneReady) return null;
  return computeProtectionState({
    status: query.data.status,
    logs: query.data.logs,
    settings: query.data.settings ?? DEFAULT_BACKUP_SETTINGS,
  });
}
