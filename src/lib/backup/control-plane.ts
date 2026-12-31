/**
 * Backup control plane — browser side.
 *
 * Backups are produced by the standalone Docker `backup-worker`. The browser
 * never dumps or restores data: it only
 *   - reads the worker heartbeat (`backup_worker_status`),
 *   - reads/updates the schedule row (`backup_settings`, owner only),
 *   - queues requests through `request_backup_job` (backup / verify / delete),
 *   - reads the history (`backup_logs`) and queue (`backup_jobs`).
 *
 * Everything in this file is pure (no React, no Supabase) so it can be unit
 * tested and reused by the settings screen, notifications and the top bar.
 */

export type BackupFrequency = "twice_daily" | "daily" | "weekly";
export type BackupDestination = "filesystem" | "storage" | "both";
export type BackupJobKind = "backup" | "verify" | "delete" | "restore_staging";
export type BackupJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type BackupPhase =
  | "idle"
  | "preparing"
  | "dumping_database"
  | "dumping_globals"
  | "snapshot_storage"
  | "packaging"
  | "encrypting"
  | "saving_filesystem"
  | "uploading_storage"
  | "retention"
  | "verifying"
  | "deleting"
  | "restoring_staging";

export interface BackupSettingsRow {
  schedule_enabled: boolean;
  frequency: BackupFrequency;
  execution_time: string;
  timezone: string;
  weekly_day: number;
  /** null = keep every package */
  retention_count: number | null;
  local_backup_paths: string[];
  destination: BackupDestination;
  alerts_enabled: boolean;
  stale_after_hours: number;
  updated_at?: string | null;
  updated_by?: string | null;
}

export interface WorkerEffectiveConfig {
  schedule_enabled?: boolean;
  frequency?: BackupFrequency;
  execution_time?: string;
  timezone?: string;
  weekly_day?: number;
  retention_count?: number | null;
  destination?: BackupDestination;
  local_backup_paths?: string[];
  storage_bucket?: string;
  storage_prefix?: string;
  work_dir?: string;
  host_path?: string | null;
  /** Exact host paths that Compose has bind-mounted into the worker. */
  mounted_local_backup_paths?: string[];
  /** Whether the worker has an administrative URL for isolated restores. */
  restore_staging_ready?: boolean;
}

export interface BackupWorkerStatus {
  worker_version: string | null;
  hostname: string | null;
  started_at: string | null;
  checked_at: string;
  running: boolean;
  current_job_id: string | null;
  phase: BackupPhase | null;
  phase_started_at: string | null;
  settings_source: "database" | "environment" | null;
  effective_config: WorkerEffectiveConfig;
  next_run_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string | null;
  package_count: number | null;
  package_bytes: number | null;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
  pg_dump_version: string | null;
  encryption_key_source: "explicit" | "derived" | null;
}

export interface BackupLogMetadata {
  backup_id?: string;
  destination?: BackupDestination;
  destinations?: Record<
    string,
    { ok: boolean; skipped?: boolean; location?: string; error?: string }
  >;
  sha256?: string;
  storage_object_count?: number;
  storage_bytes?: number;
  completed_at?: string;
  trigger?: "schedule" | "manual";
  job_id?: string | null;
  note?: string | null;
  deleted_at?: string;
  deleted_reason?: "manual" | "retention";
  deleted_by?: string;
  last_verified_at?: string;
  last_verify_ok?: boolean;
  last_verify_tables?: number | null;
}

export interface BackupLogRow {
  id: string;
  actor_id: string | null;
  actor_name: string;
  action_type: string;
  storage_type: string;
  status: "success" | "failed" | "in_progress" | "pending";
  file_name: string;
  file_size_bytes: number;
  metadata: BackupLogMetadata | null;
  error_message: string | null;
  created_at: string;
}

export interface BackupJobRow {
  id: string;
  kind: BackupJobKind;
  status: BackupJobStatus;
  target_file: string | null;
  note: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  phase: BackupPhase | null;
  backup_log_id: string | null;
  result: Record<string, unknown> | null;
  error_message: string | null;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettingsRow = {
  schedule_enabled: true,
  frequency: "daily",
  execution_time: "00:00",
  timezone: "Asia/Aden",
  weekly_day: 0,
  retention_count: 30,
  local_backup_paths: [],
  destination: "both",
  alerts_enabled: true,
  stale_after_hours: 36,
};

/** The worker writes a heartbeat every 10 s; 90 s without one = offline. */
const WORKER_HEARTBEAT_TIMEOUT_MS = 90_000;

export const WEEKDAYS_AR = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
export const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const TIMEZONE_OPTIONS: { value: string; ar: string; en: string }[] = [
  { value: "Asia/Aden", ar: "عدن / صنعاء", en: "Aden / Sana'a" },
  { value: "Asia/Riyadh", ar: "الرياض", en: "Riyadh" },
  { value: "Asia/Dubai", ar: "دبي", en: "Dubai" },
  { value: "Africa/Cairo", ar: "القاهرة", en: "Cairo" },
  { value: "Asia/Amman", ar: "عمّان", en: "Amman" },
  { value: "Europe/Istanbul", ar: "إسطنبول", en: "Istanbul" },
  { value: "UTC", ar: "التوقيت العالمي UTC", en: "UTC" },
];

/** Live phases of one backup run in display order (for the progress stepper). */
export const BACKUP_STEPS: { key: string; phases: BackupPhase[]; ar: string; en: string }[] = [
  { key: "prepare", phases: ["preparing"], ar: "التجهيز", en: "Prepare" },
  {
    key: "database",
    phases: ["dumping_database", "dumping_globals"],
    ar: "قاعدة البيانات",
    en: "Database",
  },
  { key: "files", phases: ["snapshot_storage"], ar: "الملفات", en: "Files" },
  { key: "encrypt", phases: ["packaging", "encrypting"], ar: "الضغط والتشفير", en: "Encrypt" },
  {
    key: "save",
    phases: ["uploading_storage", "saving_filesystem", "retention"],
    ar: "الحفظ والتحقق",
    en: "Save & verify",
  },
];

export const PHASE_LABELS: Record<BackupPhase, { ar: string; en: string }> = {
  idle: { ar: "في وضع الاستعداد", en: "Idle" },
  preparing: { ar: "تجهيز النسخة…", en: "Preparing…" },
  dumping_database: { ar: "تصدير قاعدة البيانات…", en: "Dumping database…" },
  dumping_globals: { ar: "تصدير الأدوار…", en: "Dumping roles…" },
  snapshot_storage: { ar: "نسخ ملفات التخزين…", en: "Copying storage files…" },
  packaging: { ar: "ضغط الحزمة…", en: "Packaging…" },
  encrypting: { ar: "تشفير الحزمة…", en: "Encrypting…" },
  saving_filesystem: { ar: "الحفظ على الجهاز…", en: "Saving to disk…" },
  uploading_storage: { ar: "الرفع للتخزين والتحقق…", en: "Uploading & verifying…" },
  retention: { ar: "تطبيق سياسة الاحتفاظ…", en: "Applying retention…" },
  verifying: { ar: "فحص سلامة نسخة…", en: "Verifying a package…" },
  deleting: { ar: "حذف نسخة…", en: "Deleting a package…" },
  restoring_staging: {
    ar: "استعادة نسخة إلى قاعدة تجريبية…",
    en: "Restoring a backup into a staging database…",
  },
};

export function stepIndexForPhase(phase: BackupPhase | null | undefined): number {
  if (!phase || phase === "idle") return -1;
  return BACKUP_STEPS.findIndex((step) => step.phases.includes(phase));
}

/* -------------------------------------------------------------------------- */
/*                             Schedule arithmetic                            */
/* -------------------------------------------------------------------------- */

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number;
}

function zonedParts(date: Date, timezone: string): ZonedParts {
  const values = new Map(
    new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    year: Number(values.get("year")),
    month: Number(values.get("month")),
    day: Number(values.get("day")),
    hour: Number(values.get("hour")),
    minute: Number(values.get("minute")),
    weekday: WEEKDAYS_EN.indexOf(values.get("weekday") || "Sun"),
  };
}

function zonedToUtc(parts: Omit<ZonedParts, "weekday">, timezone: string): Date {
  const target = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  let guess = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const seen = zonedParts(new Date(guess), timezone);
    const correction =
      target - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute);
    if (correction === 0) break;
    guess += correction;
  }
  return new Date(guess);
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

/** Same rule as the worker: next `count` run instants strictly after `now`. */
export function upcomingRuns(
  settings: Pick<BackupSettingsRow, "frequency" | "execution_time" | "timezone" | "weekly_day">,
  now: Date = new Date(),
  count = 3,
): Date[] {
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC";
  const [baseHour, minute] = settings.execution_time.split(":").map(Number);
  if (!Number.isFinite(baseHour) || !Number.isFinite(minute)) return [];
  const result: Date[] = [];
  for (let offset = 0; offset <= 22 && result.length < count * 2; offset += 1) {
    const day = zonedParts(new Date(now.getTime() + offset * 86_400_000), timezone);
    if (settings.frequency === "weekly" && day.weekday !== settings.weekly_day) continue;
    const hours =
      settings.frequency === "twice_daily" ? [baseHour, (baseHour + 12) % 24] : [baseHour];
    for (const hour of hours) {
      const instant = zonedToUtc(
        { year: day.year, month: day.month, day: day.day, hour, minute },
        timezone,
      );
      if (instant > now) result.push(instant);
    }
  }
  return result
    .sort((left, right) => left.getTime() - right.getTime())
    .filter((value, index, list) => index === 0 || value.getTime() !== list[index - 1].getTime())
    .slice(0, count);
}

/** "12:00 ص" style clock text for an `HH:mm` value. */
export function formatClock(value: string, isAr: boolean): string {
  const [hour, minute] = value.split(":").map(Number);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value;
  const period = hour < 12 ? (isAr ? "ص" : "AM") : isAr ? "م" : "PM";
  const display = hour % 12 || 12;
  return `${display}:${String(minute).padStart(2, "0")} ${period}`;
}

export function describeSchedule(
  settings: Pick<
    BackupSettingsRow,
    "schedule_enabled" | "frequency" | "execution_time" | "weekly_day"
  >,
  isAr: boolean,
): string {
  if (!settings.schedule_enabled) {
    return isAr ? "الجدولة التلقائية متوقفة" : "Automatic schedule is off";
  }
  const time = formatClock(settings.execution_time, isAr);
  const [hour, minute] = settings.execution_time.split(":").map(Number);
  const second = formatClock(
    `${String((hour + 12) % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    isAr,
  );
  if (settings.frequency === "twice_daily") {
    return isAr ? `مرتين يومياً: ${time} و ${second}` : `Twice daily: ${time} and ${second}`;
  }
  if (settings.frequency === "weekly") {
    const day = (isAr ? WEEKDAYS_AR : WEEKDAYS_EN)[settings.weekly_day] ?? "";
    return isAr ? `أسبوعياً كل ${day} الساعة ${time}` : `Weekly on ${day} at ${time}`;
  }
  return isAr ? `يومياً الساعة ${time}` : `Daily at ${time}`;
}

/** Expected gap between two scheduled backups, in hours. */
function scheduleIntervalHours(frequency: BackupFrequency): number {
  return frequency === "twice_daily" ? 12 : frequency === "weekly" ? 168 : 24;
}

/** A sensible staleness threshold: one missed run plus a 50 % grace. */
export function suggestedStaleHours(frequency: BackupFrequency): number {
  return Math.round(scheduleIntervalHours(frequency) * 1.5);
}

/* -------------------------------------------------------------------------- */
/*                              Protection state                              */
/* -------------------------------------------------------------------------- */

export type ProtectionLevel =
  | "setup" // control plane / worker never connected
  | "offline" // worker heartbeat lost
  | "running" // a backup is being written right now
  | "protected" // recent successful backup
  | "stale" // last success older than the threshold
  | "failing" // last run failed
  | "never"; // worker online but no successful backup yet

export interface ProtectionState {
  level: ProtectionLevel;
  tone: "success" | "warning" | "danger" | "info" | "neutral";
  workerOnline: boolean;
  lastSuccessAt: string | null;
  hoursSinceSuccess: number | null;
  /** Should the notification centre raise an alert? */
  alert: boolean;
}

export function isWorkerOnline(
  status: Pick<BackupWorkerStatus, "checked_at"> | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!status?.checked_at) return false;
  const checked = Date.parse(status.checked_at);
  return Number.isFinite(checked) && now - checked < WORKER_HEARTBEAT_TIMEOUT_MS;
}

export function latestSuccess(logs: BackupLogRow[]): BackupLogRow | null {
  return (
    logs
      .filter((log) => log.status === "success")
      .sort((left, right) => right.created_at.localeCompare(left.created_at))[0] ?? null
  );
}

export function computeProtectionState(input: {
  status: BackupWorkerStatus | null;
  logs: BackupLogRow[];
  settings: Pick<BackupSettingsRow, "stale_after_hours" | "alerts_enabled">;
  now?: number;
}): ProtectionState {
  const now = input.now ?? Date.now();
  const online = isWorkerOnline(input.status, now);
  const success = latestSuccess(input.logs);
  const lastSuccessAt =
    [success?.metadata?.completed_at ?? success?.created_at, input.status?.last_success_at]
      .filter((value): value is string => Boolean(value))
      .sort()
      .pop() ?? null;
  const hoursSinceSuccess = lastSuccessAt ? (now - Date.parse(lastSuccessAt)) / 3_600_000 : null;
  const latest = [...input.logs].sort((left, right) =>
    right.created_at.localeCompare(left.created_at),
  )[0];

  const base = { workerOnline: online, lastSuccessAt, hoursSinceSuccess };

  if (!input.status) {
    return { ...base, level: "setup", tone: "neutral", alert: input.settings.alerts_enabled };
  }
  if (!online) {
    return { ...base, level: "offline", tone: "danger", alert: input.settings.alerts_enabled };
  }
  if (
    input.status.running &&
    input.status.phase &&
    input.status.phase !== "verifying" &&
    input.status.phase !== "deleting"
  ) {
    return { ...base, level: "running", tone: "info", alert: false };
  }
  if (!lastSuccessAt) {
    return { ...base, level: "never", tone: "warning", alert: input.settings.alerts_enabled };
  }
  if (latest && latest.status === "failed") {
    return { ...base, level: "failing", tone: "danger", alert: input.settings.alerts_enabled };
  }
  if (hoursSinceSuccess !== null && hoursSinceSuccess > input.settings.stale_after_hours) {
    return { ...base, level: "stale", tone: "warning", alert: input.settings.alerts_enabled };
  }
  return { ...base, level: "protected", tone: "success", alert: false };
}

/* -------------------------------------------------------------------------- */
/*                                 Formatting                                 */
/* -------------------------------------------------------------------------- */

export function formatBytes(bytes: number | null | undefined, isAr = true): string {
  const value = Number(bytes || 0);
  if (value <= 0) return isAr ? "0 ب" : "0 B";
  const units = isAr ? ["ب", "ك.ب", "م.ب", "ج.ب", "ت.ب"] : ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const scaled = value / 1024 ** exponent;
  const digits = scaled >= 100 || exponent === 0 ? 0 : scaled >= 10 ? 1 : 2;
  return `${Number(scaled.toFixed(digits)).toLocaleString("en-US")} ${units[exponent]}`;
}

export function formatRelative(
  value: string | Date | null | undefined,
  isAr: boolean,
  now = Date.now(),
): string {
  if (!value) return "—";
  const time = typeof value === "string" ? Date.parse(value) : value.getTime();
  if (!Number.isFinite(time)) return "—";
  const diff = time - now;
  const abs = Math.abs(diff);
  const formatter = new Intl.RelativeTimeFormat(isAr ? "ar" : "en", { numeric: "auto" });
  if (abs < 60_000)
    return isAr ? (diff >= 0 ? "خلال لحظات" : "الآن") : diff >= 0 ? "in a moment" : "just now";
  if (abs < 3_600_000) return formatter.format(Math.round(diff / 60_000), "minute");
  if (abs < 86_400_000) return formatter.format(Math.round(diff / 3_600_000), "hour");
  return formatter.format(Math.round(diff / 86_400_000), "day");
}

export function formatDuration(ms: number, isAr: boolean): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return isAr ? `${seconds} ث` : `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes < 60) return isAr ? `${minutes} د` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return isAr
    ? `${hours} س` + (rest > 0 ? ` ${rest} ث` : "")
    : `${hours}h` + (rest > 0 ? ` ${rest}sec` : "");
}

/* -------------------------------------------------------------------------- */
/*                                    Diff                                    */
/* -------------------------------------------------------------------------- */

export function diffBackupSettings(
  left: BackupSettingsRow,
  right: BackupSettingsRow,
): Partial<BackupSettingsRow> {
  const result: Partial<BackupSettingsRow> = {};
  if (left.schedule_enabled !== right.schedule_enabled)
    result.schedule_enabled = right.schedule_enabled;
  if (left.frequency !== right.frequency) result.frequency = right.frequency;
  if (left.execution_time !== right.execution_time) result.execution_time = right.execution_time;
  if (left.timezone !== right.timezone) result.timezone = right.timezone;
  if (left.weekly_day !== right.weekly_day) result.weekly_day = right.weekly_day;
  if (left.retention_count !== right.retention_count)
    result.retention_count = right.retention_count;
  if (left.destination !== right.destination) result.destination = right.destination;
  if (left.alerts_enabled !== right.alerts_enabled) result.alerts_enabled = right.alerts_enabled;
  if (left.stale_after_hours !== right.stale_after_hours)
    result.stale_after_hours = right.stale_after_hours;
  return result;
}

export function diffWorkerEffectiveConfig(
  left: WorkerEffectiveConfig,
  right: WorkerEffectiveConfig,
): Partial<WorkerEffectiveConfig> {
  const result: Partial<WorkerEffectiveConfig> = {};
  if (left.schedule_enabled !== right.schedule_enabled)
    result.schedule_enabled = right.schedule_enabled;
  if (left.frequency !== right.frequency) result.frequency = right.frequency;
  if (left.execution_time !== right.execution_time) result.execution_time = right.execution_time;
  if (left.timezone !== right.timezone) result.timezone = right.timezone;
  if (left.weekly_day !== right.weekly_day) result.weekly_day = right.weekly_day;
  if (left.retention_count !== right.retention_count)
    result.retention_count = right.retention_count;
  if (left.destination !== right.destination) result.destination = right.destination;
  if (left.local_backup_paths && right.local_backup_paths) {
    const leftSet = new Set(left.local_backup_paths);
    const rightSet = new Set(right.local_backup_paths);
    if (leftSet.size !== rightSet.size) {
      result.local_backup_paths = right.local_backup_paths;
    } else {
      let equal = true;
      leftSet.forEach((path) => {
        if (!rightSet.has(path)) equal = false;
      });
      if (!equal) result.local_backup_paths = right.local_backup_paths;
    }
  } else if (left.local_backup_paths !== right.local_backup_paths) {
    result.local_backup_paths = right.local_backup_paths;
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*                                    Misc                                    */
/* -------------------------------------------------------------------------- */

export function isBackupJobPending(job: BackupJobRow): boolean {
  return job.status === "queued" || job.status === "running";
}

export function isBackupJobFinished(job: BackupJobRow): boolean {
  return job.status === "succeeded" || job.status === "failed" || job.status === "cancelled";
}

export function isBackupLogRow(row: BackupLogRow): row is BackupLogRow {
  return typeof row.id === "string" && typeof row.actor_id === "string";
}

export function isBackupJobRow(row: BackupJobRow): row is BackupJobRow {
  return (
    typeof row.id === "string" && typeof row.kind === "string" && typeof row.status === "string"
  );
}

export function settingsEqual(left: BackupSettingsRow, right: BackupSettingsRow): boolean {
  return (
    left.schedule_enabled === right.schedule_enabled &&
    left.frequency === right.frequency &&
    left.execution_time === right.execution_time &&
    left.timezone === right.timezone &&
    left.weekly_day === right.weekly_day &&
    (left.retention_count ?? null) === (right.retention_count ?? null) &&
    left.destination === right.destination &&
    JSON.stringify(left.local_backup_paths ?? []) ===
      JSON.stringify(right.local_backup_paths ?? []) &&
    left.alerts_enabled === right.alerts_enabled &&
    left.stale_after_hours === right.stale_after_hours
  );
}

export function workerApplied(
  settings: BackupSettingsRow | null,
  status: BackupWorkerStatus | null,
): boolean {
  if (!settings || !status) return false;
  const effective = status.effective_config ?? {};
  return (
    status.settings_source === "database" &&
    effective.schedule_enabled === settings.schedule_enabled &&
    effective.frequency === settings.frequency &&
    effective.execution_time === settings.execution_time &&
    effective.timezone === settings.timezone &&
    effective.weekly_day === settings.weekly_day &&
    (effective.retention_count ?? null) === (settings.retention_count ?? null) &&
    effective.destination === settings.destination &&
    JSON.stringify(effective.local_backup_paths ?? []) ===
      JSON.stringify(settings.local_backup_paths ?? [])
  );
}

export function settingsFromWorker(status: BackupWorkerStatus | null): BackupSettingsRow {
  const effective = status?.effective_config ?? {};
  return {
    ...DEFAULT_BACKUP_SETTINGS,
    schedule_enabled: effective.schedule_enabled ?? DEFAULT_BACKUP_SETTINGS.schedule_enabled,
    frequency: effective.frequency ?? DEFAULT_BACKUP_SETTINGS.frequency,
    execution_time: effective.execution_time ?? DEFAULT_BACKUP_SETTINGS.execution_time,
    timezone: effective.timezone ?? DEFAULT_BACKUP_SETTINGS.timezone,
    weekly_day: effective.weekly_day ?? DEFAULT_BACKUP_SETTINGS.weekly_day,
    retention_count: effective.retention_count ?? DEFAULT_BACKUP_SETTINGS.retention_count,
    destination: effective.destination ?? DEFAULT_BACKUP_SETTINGS.destination,
    local_backup_paths: Array.isArray(effective.local_backup_paths)
      ? effective.local_backup_paths
      : DEFAULT_BACKUP_SETTINGS.local_backup_paths,
  };
}

export function packageDateFromName(fileName: string): Date | null {
  const match = fileName.match(
    / - ([0-9]{4}-[0-9]{2}-[0-9]{2}) - ([0-9]{2})-([0-9]{2})-([0-9]{2})-(AM|PM)-UTC - /,
  );
  if (!match) return null;
  const [year, month, day] = match[1].split("-").map(Number);
  let hour = Number(match[2]);
  if (match[5] === "PM" && hour < 12) hour += 12;
  if (match[5] === "AM" && hour === 12) hour = 0;
  const date = new Date(Date.UTC(year, month - 1, day, hour, Number(match[3]), Number(match[4])));
  return Number.isFinite(date.getTime()) ? date : null;
}

export function packageSequence(fileName: string): string | null {
  return fileName.match(/ - ([0-9]{6})\.vortexbak$/)?.[1] ?? null;
}

export const START_WORKER_COMMAND = "docker compose --profile backup up -d backup-worker";

export function stagingRestoreCommand(fileName: string): string {
  return `npm --prefix backend run backup-restore-staging -- --package "/backups/${fileName}"`;
}
