import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api/nest-client";
import {
  cancelBackupJob,
  requestBackupJob,
  requestBackupStagingRestore,
} from "@/domains/backup/services/backup-jobs";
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

  const requestRestore = useMutation({
    mutationFn: (input: { targetFile: string; note?: string | null }) =>
      requestBackupStagingRestore(input),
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

  return { requestJob, requestRestore, cancelJob, saveSettings, refresh };
}

async function backupApiRequest(
  fileName: string,
  resource: "package" | "manifest",
): Promise<Response> {
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (!token)
    throw new Error(
      "\u064a\u0631\u062c\u0649 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644 \u0623\u0648\u0644\u0627\u064b",
    );
  const route =
    resource === "package"
      ? "backup-download/" + encodeURIComponent(fileName)
      : "backup-manifest/" + encodeURIComponent(fileName);
  const response = await fetch(API_BASE_URL.replace(/\/$/, "") + "/reports/" + route, {
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      body?.error?.message ||
        body?.message ||
        "\u062a\u0639\u0630\u0631 \u062a\u0646\u0632\u064a\u0644 \u0627\u0644\u0646\u0633\u062e\u0629",
    );
  }
  return response;
}

async function fetchBackupPackage(fileName: string): Promise<Blob> {
  return (await backupApiRequest(fileName, "package")).blob();
}

async function fetchBackupManifest(fileName: string): Promise<Blob> {
  const response = await backupApiRequest(fileName, "manifest");
  const body = (await response.json()) as { manifest?: unknown };
  if (!body?.manifest) {
    throw new Error(
      "\u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u062a\u062d\u0642\u0642 \u0627\u0644\u0645\u0631\u0627\u0641\u0642\u0629 \u0644\u0644\u0646\u0633\u062e\u0629 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f\u0629",
    );
  }
  return new Blob([JSON.stringify(body.manifest, null, 2)], { type: "application/json" });
}

/** Downloads an encrypted package through the API (host copy, then Storage). */
export async function downloadBackupPackage(fileName: string): Promise<void> {
  const blob = await fetchBackupPackage(fileName);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

interface BackupDirectoryHandle {
  name: string;
  queryPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "readwrite" }): Promise<PermissionState>;
  removeEntry?(name: string, options?: { recursive?: boolean }): Promise<void>;
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<{
    createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
  }>;
}

const BACKUP_DIRECTORY_DB = "vortex-backup-preferences";
const BACKUP_DIRECTORY_STORE = "directories";
const BACKUP_DIRECTORY_KEY = "manual-backup-target";

function openBackupDirectoryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BACKUP_DIRECTORY_DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(BACKUP_DIRECTORY_STORE)) {
        database.createObjectStore(BACKUP_DIRECTORY_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح إعداد وجهة النسخ"));
  });
}

async function withBackupDirectoryStore<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openBackupDirectoryDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BACKUP_DIRECTORY_STORE, mode);
    const request = action(transaction.objectStore(BACKUP_DIRECTORY_STORE));
    let result: T | undefined;
    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => reject(request.error ?? new Error("تعذر قراءة إعداد وجهة النسخ"));
    transaction.oncomplete = () => {
      database.close();
      resolve(result as T);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("تعذر حفظ إعداد وجهة النسخ"));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("أُلغي حفظ إعداد وجهة النسخ"));
    };
  });
}

async function getRememberedBackupDirectory(): Promise<BackupDirectoryHandle | null> {
  if (typeof indexedDB === "undefined") return null;
  return (
    (await withBackupDirectoryStore<BackupDirectoryHandle | undefined>("readonly", (store) =>
      store.get(BACKUP_DIRECTORY_KEY),
    )) ?? null
  );
}

async function requestDirectoryWritePermission(directory: BackupDirectoryHandle): Promise<void> {
  const permission = await directory.queryPermission?.({ mode: "readwrite" });
  if (!permission || permission === "granted") return;
  const requested = await directory.requestPermission?.({ mode: "readwrite" });
  if (requested !== "granted") {
    throw new Error("اسمح للتطبيق بالكتابة في المجلد المختار أو اختر مجلدًا آخر");
  }
}

/** Lets the user choose a host folder or USB once for this browser profile. */
export async function chooseBackupDirectory(): Promise<string> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (options?: { mode?: "readwrite" }) => Promise<BackupDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) {
    throw new Error(
      "\u0645\u062a\u0635\u0641\u062d\u0643 \u0644\u0627 \u064a\u062f\u0639\u0645 \u0627\u0644\u062d\u0641\u0638 \u0627\u0644\u0645\u0628\u0627\u0634\u0631 \u0625\u0644\u0649 \u0645\u062c\u0644\u062f\u061b \u0627\u0633\u062a\u062e\u062f\u0645 \u0627\u0644\u062a\u0646\u0632\u064a\u0644 \u0627\u0644\u0639\u0627\u062f\u064a",
    );
  }
  const directory = await picker.call(window, { mode: "readwrite" });
  await requestDirectoryWritePermission(directory);
  await withBackupDirectoryStore<IDBValidKey>("readwrite", (store) =>
    store.put(directory, BACKUP_DIRECTORY_KEY),
  );
  return directory.name;
}

export async function getBackupDirectoryName(): Promise<string | null> {
  const directory = await getRememberedBackupDirectory();
  return directory?.name ?? null;
}

async function writeBackupPackageToDirectory(
  directory: BackupDirectoryHandle,
  fileName: string,
): Promise<void> {
  await requestDirectoryWritePermission(directory);
  const manifestName = fileName + ".manifest.json";
  for (const name of [fileName, manifestName]) {
    try {
      await directory.getFileHandle(name);
      throw new Error(
        "\u0627\u0644\u0645\u0644\u0641 \u0645\u0648\u062c\u0648\u062f \u0645\u0633\u0628\u0642\u064b\u0627 \u0641\u064a \u0627\u0644\u0645\u062c\u0644\u062f \u0627\u0644\u0645\u062e\u062a\u0627\u0631: " +
          name,
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") continue;
      throw error;
    }
  }

  const [packageBlob, manifestBlob] = await Promise.all([
    fetchBackupPackage(fileName),
    fetchBackupManifest(fileName),
  ]);
  try {
    const packageHandle = await directory.getFileHandle(fileName, { create: true });
    const packageWriter = await packageHandle.createWritable();
    await packageWriter.write(packageBlob);
    await packageWriter.close();

    const manifestHandle = await directory.getFileHandle(manifestName, { create: true });
    const manifestWriter = await manifestHandle.createWritable();
    await manifestWriter.write(manifestBlob);
    await manifestWriter.close();
  } catch (error) {
    await directory.removeEntry?.(fileName).catch(() => undefined);
    await directory.removeEntry?.(manifestName).catch(() => undefined);
    throw error;
  }
}

/** Copies a completed package to the remembered browser folder or USB. */
export async function saveBackupPackageToRememberedDirectory(fileName: string): Promise<void> {
  const directory = await getRememberedBackupDirectory();
  if (!directory) throw new Error("اختر مجلدًا أو فلاشة لحفظ النسخ اليدوية أولًا");
  await writeBackupPackageToDirectory(directory, fileName);
}

/** Writes a package and its integrity manifest to the remembered or newly picked folder. */
export async function saveBackupPackageToDirectory(fileName: string): Promise<void> {
  let directory = await getRememberedBackupDirectory();
  if (!directory) {
    await chooseBackupDirectory();
    directory = await getRememberedBackupDirectory();
  }
  if (!directory) throw new Error("لم يتم حفظ مجلد وجهة النسخ");
  await writeBackupPackageToDirectory(directory, fileName);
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
