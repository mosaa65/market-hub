import { supabase } from "@/integrations/supabase/client";
import { API_BASE_URL } from "@/lib/api/nest-client";
import { getDirectDriveAccessToken } from "./google-drive-direct";

export interface TableCategorySummary {
  core: number;
  productsAndStock: number;
  salesAndPurchases: number;
  financeAndLedgers: number;
  millingModule: number;
  expenseModule: number;
  systemAndAudit: number;
  totalRecords: number;
  totalTables: number;
}

export type DriveScheduleFrequency = "twice_daily" | "daily" | "weekly";
export type DriveRetentionPolicy = "all" | "30" | "15" | "7";

export interface GoogleDriveBackupLog {
  id: string;
  actor_name: string;
  action_type: string;
  storage_type: string;
  status: "success" | "failed" | "in_progress" | "pending";
  file_name: string;
  file_size_bytes: number;
  metadata: Record<string, unknown> | null;
  error_message: string | null;
  created_at: string;
}

export interface GoogleDriveBackupStatus {
  oauthConfigured: boolean;
  oauthClientId?: string | null;
  hasClientSecret?: boolean;
  oauthSource: "env" | "database" | "none";
  oauthClientIdMasked: string | null;
  redirectUri: string;
  canConfigureOAuthApp: boolean;
  connected: boolean;
  account: {
    email: string;
    name: string;
    avatarUrl?: string | null;
    connectedAt?: string | null;
    folderId?: string | null;
    folderName: string;
  } | null;
  schedule: {
    enabled: boolean;
    frequency: DriveScheduleFrequency;
    executionTime: string;
    timezone: string;
    weeklyDay: number;
    retentionCount: DriveRetentionPolicy;
    folderName: string;
    lastBackupAt: string | null;
    lastBackupStatus: "success" | "failed" | "in_progress" | null;
    lastBackupFileName: string | null;
    lastBackupFileId: string | null;
    lastBackupSizeBytes: number | null;
    lastError: string | null;
    nextRunAt: string | null;
  };
  logs: GoogleDriveBackupLog[];
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  sizeBytes: number;
  createdTime: string;
  modifiedTime: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
}

export interface GoogleDriveInspectResult {
  file: GoogleDriveFileItem;
  metadata: {
    backupId: string;
    createdAt: string;
    createdByEmail?: string;
    schemaVersion: string;
    engineVersion: string;
    checksumSha256: string;
    tablesCount: number;
  };
  categoryStats: TableCategorySummary;
  warnings: string[];
}

export interface GoogleDriveRestoreResult {
  ok: true;
  fileName: string;
  restoredTables: number;
  restoredRows: number;
  skippedTables: string[];
  safetyBackupFileName: string | null;
  restoredAt: string;
}

async function getAccessToken(): Promise<string> {
  const session = await supabase.auth.getSession();
  const token = session.data.session?.access_token;
  if (!token) {
    throw new Error("يرجى تسجيل الدخول أولاً");
  }
  return token;
}

async function requestDriveApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await getAccessToken();
  const base = API_BASE_URL.replace(/\/$/, "");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  const directDriveToken = getDirectDriveAccessToken();
  if (directDriveToken && !headers.has("X-GDrive-Access-Token")) {
    headers.set("X-GDrive-Access-Token", directDriveToken);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${base}/backups/google-drive${path}`, {
    ...init,
    headers,
  });

  const body = (await response.json().catch(() => ({}))) as Record<string, any>;
  if (!response.ok) {
    throw new Error(
      body?.error?.message || body?.message || `فشل طلب Google Drive (${response.status})`,
    );
  }
  return body as T;
}

export async function fetchGoogleDriveBackupStatus(): Promise<GoogleDriveBackupStatus> {
  const res = await requestDriveApi<{ ok: true; status: GoogleDriveBackupStatus }>("/status");
  return res.status;
}

export async function saveGoogleDriveOAuthAppConfig(input: {
  clientId: string;
  clientSecret?: string;
  redirectUriOverride?: string;
}): Promise<{ saved: boolean; oauthClientIdMasked: string | null }> {
  return requestDriveApi("/oauth/config", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function connectDirectGoogleDrive(input: {
  accessToken: string;
  folderName?: string;
}): Promise<{
  connected: boolean;
  account: {
    email: string;
    name: string;
    avatarUrl?: string | null;
    folderId: string;
    folderName: string;
  };
}> {
  return requestDriveApi("/direct/connect", {
    method: "POST",
    headers: {
      "X-GDrive-Access-Token": input.accessToken,
    },
    body: JSON.stringify({ folderName: input.folderName }),
  });
}

export async function startGoogleDriveOAuth(
  origin: string,
): Promise<{ authUrl: string; redirectUri: string }> {
  return requestDriveApi("/oauth/start", {
    method: "POST",
    body: JSON.stringify({ origin }),
  });
}

export async function disconnectGoogleDrive(): Promise<{ disconnected: boolean }> {
  return requestDriveApi("/disconnect", {
    method: "POST",
  });
}

export async function updateGoogleDriveSchedule(input: {
  enabled: boolean;
  frequency: DriveScheduleFrequency;
  executionTime: string;
  timezone: string;
  weeklyDay: number;
  retentionCount: DriveRetentionPolicy;
  folderName: string;
}): Promise<{ saved: boolean; nextRunAt: string; folderId: string | null; folderName: string }> {
  return requestDriveApi("/schedule", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export async function downloadLocalSnapshotBackup(): Promise<string> {
  const token = await getAccessToken();
  const base = API_BASE_URL.replace(/\/$/, "");
  const response = await fetch(`${base}/backups/google-drive/export-local`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      body?.error?.message || body?.message || "تعذر إنشاء النسخة الاحتياطية المحلية",
    );
  }
  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  const fileName = match ? decodeURIComponent(match[1]) : `vortex_backup_${Date.now()}.vortexbak`;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return fileName;
}

export async function runGoogleDriveBackupNow(): Promise<{
  ok: true;
  fileId: string;
  fileName: string;
  sizeBytes: number;
  tableCount: number;
  totalRows: number;
  createdAt: string;
  nextRunAt: string;
}> {
  return requestDriveApi("/run-now", {
    method: "POST",
  });
}

export async function listGoogleDriveBackups(): Promise<GoogleDriveFileItem[]> {
  const res = await requestDriveApi<{ ok: true; files: GoogleDriveFileItem[] }>("/files");
  return res.files ?? [];
}

export async function downloadGoogleDriveBackup(fileId: string, fileName: string): Promise<void> {
  const token = await getAccessToken();
  const base = API_BASE_URL.replace(/\/$/, "");
  const directDriveToken = getDirectDriveAccessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (directDriveToken) {
    headers["X-GDrive-Access-Token"] = directDriveToken;
  }
  const response = await fetch(
    `${base}/backups/google-drive/files/${encodeURIComponent(fileId)}/download`,
    {
      headers,
    },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.error?.message || body?.message || "تعذر تنزيل النسخة من Google Drive");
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

export async function deleteGoogleDriveBackup(fileId: string): Promise<void> {
  await requestDriveApi(`/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
  });
}

export async function inspectGoogleDriveBackup(
  fileId: string,
  passphrase?: string,
): Promise<GoogleDriveInspectResult> {
  const res = await requestDriveApi<{ ok: true; inspection: GoogleDriveInspectResult }>(
    `/files/${encodeURIComponent(fileId)}/inspect`,
    {
      method: "POST",
      body: JSON.stringify(passphrase ? { passphrase } : {}),
    },
  );
  return res.inspection;
}

export async function restoreFromGoogleDriveBackup(
  fileId: string,
  input: {
    confirmPhrase: string;
    passphrase?: string;
    createSafetyBackup?: boolean;
  },
): Promise<GoogleDriveRestoreResult> {
  return requestDriveApi<GoogleDriveRestoreResult>(`/files/${encodeURIComponent(fileId)}/restore`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
