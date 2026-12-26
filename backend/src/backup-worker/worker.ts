import { randomBytes, randomUUID, createCipheriv, createDecipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, copyFile } from "node:fs";
import {
  appendFile,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { hostname } from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";

const PACKAGE_MAGIC = Buffer.from("VTXDBAK1");
/** How often the worker wakes up: heartbeat, settings refresh, job queue, schedule. */
const SCHEDULE_POLL_MS = 10_000;
const WORKER_VERSION = process.env.BACKUP_WORKER_VERSION?.trim() || "3.2.0";
const BACKUP_FILE_PATTERN =
  /^VortexERP - Backup - [0-9]{4}-[0-9]{2}-[0-9]{2} - [A-Za-z0-9 -]+\.vortexbak$/;
const RETRY_DELAY_MS = 5 * 60_000;
const ADVISORY_LOCK_NAMESPACE = 1_187_204;
const ADVISORY_LOCK_ID = 1;

export type BackupDestination = "filesystem" | "storage" | "both";
export type BackupFrequency = "twice_daily" | "daily" | "weekly";

export interface BackupWorkerConfig {
  databaseUrl: string;
  supabaseUrl: string;
  supabaseSecretKey: string;
  encryptionKey: Buffer;
  /** `explicit` = BACKUP_ENCRYPTION_KEY_BASE64, `derived` = hashed from the Supabase secret. */
  encryptionKeySource: "explicit" | "derived";
  workDir: string;
  destination: BackupDestination;
  storageBucket: string;
  storagePrefix: string;
  frequency: BackupFrequency;
  executionTime: string;
  timezone: string;
  weeklyDay: number;
  retentionCount: number | "all";
  /** Host paths that Compose actually bind-mounts into the worker. */
  mountedBackupPaths: Array<{ hostPath: string; mountPath: string; slot: number }>;
  /** Mounted paths selected in backup_settings for additional copies. */
  localBackupPaths: Array<{ hostPath: string; mountPath: string; slot: number }>;
}

export interface ScheduledSlot {
  id: string;
  instant: Date;
}

interface StorageObject {
  bucket: string;
  name: string;
  updatedAt: string;
  size: number;
}

interface DestinationResult {
  ok: boolean;
  skipped?: boolean;
  location?: string;
  error?: string;
}

interface BackupLogState {
  id: string;
  backupId: string;
  fileName: string;
  status: "in_progress" | "success" | "failed";
  createdAt: string;
  completedAt?: string;
  destination: BackupDestination;
  destinations: Record<string, DestinationResult>;
  sizeBytes?: number;
  sha256?: string;
  storageObjectCount?: number;
  storageBytes?: number;
  error?: string;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function normalizeHostPath(value: string): string {
  return value.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function configuredAdditionalPaths(env: NodeJS.ProcessEnv) {
  return [
    env.BACKUP_ADDITIONAL_PATH_1?.trim(),
    env.BACKUP_ADDITIONAL_PATH_2?.trim(),
    env.BACKUP_ADDITIONAL_PATH_3?.trim(),
  ]
    .map((hostPath, index) =>
      hostPath
        ? { hostPath, mountPath: `/var/lib/vortex-backups-${index + 1}`, slot: index + 1 }
        : null,
    )
    .filter((item): item is { hostPath: string; mountPath: string; slot: number } => item !== null);
}

export function readWorkerConfig(env: NodeJS.ProcessEnv = process.env): BackupWorkerConfig {
  const supabaseSecretKey = required(env, "SUPABASE_SECRET_KEY");
  const explicitKey = env.BACKUP_ENCRYPTION_KEY_BASE64?.trim();
  const encryptionKey = explicitKey
    ? Buffer.from(explicitKey, "base64")
    : createHash("sha256").update(`vortex-backup:${supabaseSecretKey}`).digest();
  if (encryptionKey.length !== 32) {
    throw new Error("BACKUP_ENCRYPTION_KEY_BASE64 must decode to exactly 32 bytes");
  }

  const databaseUrl =
    env.BACKUP_DATABASE_URL?.trim() ||
    env.SERVER_DATABASE_URL?.trim() ||
    env.SUPABASE_DB_URL?.trim() ||
    env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "Missing required database URL: set BACKUP_DATABASE_URL or SERVER_DATABASE_URL",
    );
  }

  const destination = (env.BACKUP_DESTINATION || "both") as BackupDestination;
  if (!["filesystem", "storage", "both"].includes(destination)) {
    throw new Error("BACKUP_DESTINATION must be filesystem, storage, or both");
  }

  const frequency = (env.BACKUP_FREQUENCY || "daily") as BackupFrequency;
  if (!["twice_daily", "daily", "weekly"].includes(frequency)) {
    throw new Error("BACKUP_FREQUENCY must be twice_daily, daily, or weekly");
  }

  const executionTime = env.BACKUP_EXECUTION_TIME || "00:00";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(executionTime)) {
    throw new Error("BACKUP_EXECUTION_TIME must use 24-hour HH:mm format");
  }

  const weeklyDay = Number(env.BACKUP_WEEKLY_DAY ?? "0");
  if (!Number.isInteger(weeklyDay) || weeklyDay < 0 || weeklyDay > 6) {
    throw new Error("BACKUP_WEEKLY_DAY must be 0 (Sunday) through 6 (Saturday)");
  }

  const retention = env.BACKUP_RETENTION_COUNT || "all";
  const retentionCount = retention === "all" ? "all" : Number(retention);
  if (retentionCount !== "all" && (!Number.isInteger(retentionCount) || retentionCount < 1)) {
    throw new Error("BACKUP_RETENTION_COUNT must be all or a positive integer");
  }

  const timezone = env.BACKUP_TIMEZONE || "Asia/Aden";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
  } catch {
    throw new Error(`Invalid IANA timezone: ${timezone}`);
  }

  const mountedBackupPaths = configuredAdditionalPaths(env);
  return {
    databaseUrl,
    supabaseUrl: required(env, "SUPABASE_URL").replace(/\/$/, ""),
    supabaseSecretKey,
    encryptionKey,
    encryptionKeySource: explicitKey ? "explicit" : "derived",
    workDir: path.resolve(required(env, "BACKUP_WORK_DIR")),
    destination,
    storageBucket: env.BACKUP_STORAGE_BUCKET || "tenant-backups",
    storagePrefix: (env.BACKUP_STORAGE_PREFIX || "system/").replace(/^\/+|\/+$/g, "") + "/",
    frequency,
    executionTime,
    timezone,
    weeklyDay,
    retentionCount,
    mountedBackupPaths,
    localBackupPaths: mountedBackupPaths,
  };
}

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
  const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return {
    year: Number(values.get("year")),
    month: Number(values.get("month")),
    day: Number(values.get("day")),
    hour: Number(values.get("hour")),
    minute: Number(values.get("minute")),
    weekday: weekdays.indexOf(values.get("weekday") || "Sun"),
  };
}

function zonedDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone: string,
): Date {
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let guess = target;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(guess), timezone);
    const seen = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    const correction = target - seen;
    if (correction === 0) break;
    guess += correction;
  }
  return new Date(guess);
}

function dateKey(parts: ZonedParts): string {
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function getMostRecentDueSlot(
  now: Date,
  options: Pick<BackupWorkerConfig, "frequency" | "executionTime" | "timezone" | "weeklyDay">,
): ScheduledSlot | null {
  const [baseHour, minute] = options.executionTime.split(":").map(Number);
  const candidates: ScheduledSlot[] = [];

  for (let offset = 0; offset <= 8; offset += 1) {
    const calendarDay = zonedParts(
      new Date(now.getTime() - offset * 24 * 60 * 60 * 1000),
      options.timezone,
    );
    const hours =
      options.frequency === "twice_daily" ? [baseHour, (baseHour + 12) % 24] : [baseHour];

    if (options.frequency === "weekly" && calendarDay.weekday !== options.weeklyDay) continue;

    for (const hour of hours) {
      const instant = zonedDateTimeToUtc(
        calendarDay.year,
        calendarDay.month,
        calendarDay.day,
        hour,
        minute,
        options.timezone,
      );
      if (instant <= now) {
        candidates.push({ id: instant.toISOString(), instant });
      }
    }
  }

  candidates.sort((left, right) => right.instant.getTime() - left.instant.getTime());
  return candidates[0] ?? null;
}

export function buildBackupFileName(createdAt: Date, sequence: number): string {
  const year = createdAt.getUTCFullYear();
  const month = String(createdAt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(createdAt.getUTCDate()).padStart(2, "0");
  let hour = createdAt.getUTCHours();
  const minute = String(createdAt.getUTCMinutes()).padStart(2, "0");
  const second = String(createdAt.getUTCSeconds()).padStart(2, "0");
  const period = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  const time = `${String(hour).padStart(2, "0")}-${minute}-${second}-${period}-UTC`;
  return `VortexERP - Backup - ${year}-${month}-${day} - ${time} - ${String(sequence).padStart(6, "0")}.vortexbak`;
}

function safeObjectPath(root: string, bucket: string, objectName: string): string {
  const segments = [bucket, ...objectName.split("/")];
  if (segments.some((part) => !part || part === "." || part === ".." || part.includes("\0"))) {
    throw new Error(`Unsafe Storage object key rejected: ${bucket}/${objectName}`);
  }
  const resolved = path.resolve(root, ...segments);
  if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) {
    throw new Error(`Storage object key escaped the snapshot directory: ${bucket}/${objectName}`);
  }
  return resolved;
}

function encodeObjectPath(value: string): string {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function sanitizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[redacted database URL]")
    .slice(0, 2000);
}

async function runCommand(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    const maxOutputBytes = 8 * 1024 * 1024;
    child.stdout.on("data", (chunk: Buffer) => {
      outputBytes += chunk.length;
      if (outputBytes <= maxOutputBytes) stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (Buffer.concat(stderr).length < 128 * 1024) stderr.push(chunk);
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else
        reject(
          new Error(
            `${command} exited with code ${code}: ${Buffer.concat(stderr).toString("utf8")}`,
          ),
        );
    });
  });
}

function postgresClientEnvironment(connectionString: string): NodeJS.ProcessEnv {
  const parsed = new URL(connectionString);
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new Error("BACKUP_DATABASE_URL must use the postgres or postgresql protocol");
  }
  const query = parsed.searchParams;
  return {
    ...process.env,
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    ...(query.get("sslmode") ? { PGSSLMODE: query.get("sslmode")! } : {}),
    ...(query.get("application_name") ? { PGAPPNAME: query.get("application_name")! } : {}),
  };
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function encryptFile(sourcePath: string, outputPath: string, key: Buffer): Promise<void> {
  const iv = randomBytes(12);
  const cipherPath = `${outputPath}.ciphertext`;
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  try {
    await pipeline(
      createReadStream(sourcePath),
      cipher,
      createWriteStream(cipherPath, { flags: "wx" }),
    );
    const tag = cipher.getAuthTag();
    await writeFile(outputPath, Buffer.concat([PACKAGE_MAGIC, iv, tag]), { flag: "wx" });
    await pipeline(createReadStream(cipherPath), createWriteStream(outputPath, { flags: "a" }));
  } finally {
    await rm(cipherPath, { force: true });
  }
}

export function getNextDueSlot(
  now: Date,
  options: Pick<BackupWorkerConfig, "frequency" | "executionTime" | "timezone" | "weeklyDay">,
): ScheduledSlot | null {
  const [baseHour, minute] = options.executionTime.split(":").map(Number);
  let best: ScheduledSlot | null = null;
  for (let offset = 0; offset <= 8; offset += 1) {
    const calendarDay = zonedParts(
      new Date(now.getTime() + offset * 24 * 60 * 60 * 1000),
      options.timezone,
    );
    if (options.frequency === "weekly" && calendarDay.weekday !== options.weeklyDay) continue;
    const hours =
      options.frequency === "twice_daily" ? [baseHour, (baseHour + 12) % 24] : [baseHour];
    for (const hour of hours) {
      const instant = zonedDateTimeToUtc(
        calendarDay.year,
        calendarDay.month,
        calendarDay.day,
        hour,
        minute,
        options.timezone,
      );
      if (instant > now && (!best || instant < best.instant)) {
        best = { id: instant.toISOString(), instant };
      }
    }
  }
  return best;
}

/** Row of `public.backup_settings` as read by the worker. */
export interface DatabaseBackupSettings {
  schedule_enabled?: unknown;
  frequency?: unknown;
  execution_time?: unknown;
  timezone?: unknown;
  weekly_day?: unknown;
  retention_count?: unknown;
  destination?: unknown;
  local_backup_paths?: unknown;
}

export interface EffectiveSettings {
  config: BackupWorkerConfig;
  scheduleEnabled: boolean;
  source: "database" | "environment";
}

function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

/**
 * Overlays the UI-managed settings row on top of the environment config.
 * Every field is validated on its own: an invalid value keeps the environment
 * default instead of stopping the worker, so a bad row can never disable backups.
 */
export function mergeDatabaseSettings(
  base: BackupWorkerConfig,
  row: DatabaseBackupSettings | null | undefined,
): EffectiveSettings {
  if (!row) return { config: { ...base }, scheduleEnabled: true, source: "environment" };
  const config: BackupWorkerConfig = { ...base };

  if (row.frequency === "twice_daily" || row.frequency === "daily" || row.frequency === "weekly") {
    config.frequency = row.frequency;
  }
  if (
    typeof row.execution_time === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(row.execution_time)
  ) {
    config.executionTime = row.execution_time;
  }
  if (typeof row.timezone === "string" && row.timezone && isValidTimezone(row.timezone)) {
    config.timezone = row.timezone;
  }
  const weekday = Number(row.weekly_day);
  if (
    row.weekly_day !== null &&
    row.weekly_day !== undefined &&
    Number.isInteger(weekday) &&
    weekday >= 0 &&
    weekday <= 6
  ) {
    config.weeklyDay = weekday;
  }
  if (row.retention_count === null) {
    config.retentionCount = "all";
  } else {
    const keep = Number(row.retention_count);
    if (Number.isInteger(keep) && keep >= 1) config.retentionCount = keep;
  }
  if (
    row.destination === "filesystem" ||
    row.destination === "storage" ||
    row.destination === "both"
  ) {
    config.destination = row.destination;
  }
  if (Array.isArray(row.local_backup_paths)) {
    const selectedPaths = new Set(
      row.local_backup_paths
        .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
        .map(normalizeHostPath),
    );
    // A browser cannot create a Docker bind mount. Only permit destinations
    // already mounted by Compose; this prevents reporting a path while writing
    // into an unrelated default folder inside the Docker VM.
    config.localBackupPaths = base.mountedBackupPaths.filter((item) =>
      selectedPaths.has(normalizeHostPath(item.hostPath)),
    );
  }
  return {
    config,
    scheduleEnabled: row.schedule_enabled !== false,
    source: "database",
  };
}

export function isBackupFileName(value: string): boolean {
  return BACKUP_FILE_PATTERN.test(value);
}

async function decryptFileTo(packagePath: string, key: Buffer, outputPath: string): Promise<void> {
  const file = await open(packagePath, "r");
  const handle = Buffer.alloc(36);
  let read = 0;
  try {
    read = (await file.read(handle, 0, 36, 0)).bytesRead;
  } finally {
    await file.close();
  }
  if (read < 36) throw new Error("Backup package is too short");
  if (!handle.subarray(0, 8).equals(PACKAGE_MAGIC))
    throw new Error("Backup package magic is invalid");
  const decipher = createDecipheriv("aes-256-gcm", key, handle.subarray(8, 20));
  decipher.setAuthTag(handle.subarray(20, 36));
  await pipeline(
    createReadStream(packagePath, { start: 36 }),
    decipher,
    createWriteStream(outputPath, { flags: "wx" }),
  );
}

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

interface BackupJobRow {
  id: string;
  kind: "backup" | "verify" | "delete" | "restore_staging";
  target_file: string | null;
  requested_by: string | null;
  requested_by_name: string | null;
  note: string | null;
}

interface RunContext {
  trigger: "schedule" | "manual";
  actionType: "auto_scheduled" | "manual_server";
  actorId?: string | null;
  actorName?: string | null;
  jobId?: string | null;
  note?: string | null;
}

interface BackupOutcome {
  ok: boolean;
  logId?: string | null;
  fileName?: string;
  sizeBytes?: number;
  sha256?: string;
  error?: string;
}

interface WorkerState {
  lastSuccessfulSlot?: string;
  lastSuccessAt?: string;
  lastFailureAt?: string;
  lastError?: string;
}

export class BackupWorker {
  private readonly baseConfig: BackupWorkerConfig;
  /** Environment config with the UI-managed `backup_settings` row applied on top. */
  private config: BackupWorkerConfig;
  private scheduleEnabled = true;
  private settingsSource: "database" | "environment" = "environment";
  private readonly log = (message: string) => console.log(`[backup-worker] ${message}`);
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private retryAfter = 0;
  private statePath = "";
  private healthPath = "";
  private state: WorkerState = {};
  private readonly startedAt = new Date();
  private control: Client | null = null;
  private controlWarned = false;
  private phase: BackupPhase = "idle";
  private phaseStartedAt: Date | null = null;
  private currentJobId: string | null = null;
  private pgDumpVersion: string | null = null;

  constructor(config: BackupWorkerConfig) {
    this.baseConfig = config;
    this.config = { ...config };
  }

  async start(): Promise<void> {
    await mkdir(this.config.workDir, { recursive: true, mode: 0o700 });
    this.statePath = path.join(this.config.workDir, ".backup-worker-state.json");
    this.healthPath = path.join(this.config.workDir, ".backup-worker-health.json");
    try {
      this.state = JSON.parse(await readFile(this.statePath, "utf8")) as WorkerState;
    } catch {
      this.state = {};
    }
    this.pgDumpVersion = await runCommand("pg_dump", ["--version"], process.env)
      .then((value) => value.trim())
      .catch(() => null);

    // A job left "running" means the previous container stopped mid-way.
    await this.controlQuery(
      `UPDATE public.backup_jobs
          SET status = 'failed', finished_at = now(), phase = NULL,
              error_message = COALESCE(error_message, 'توقف عامل النسخ أثناء التنفيذ؛ أعد الطلب.')
        WHERE status = 'running'`,
    );

    await this.writeHealth();
    this.timer = setInterval(() => void this.tick(), SCHEDULE_POLL_MS);
    await this.tick();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.running) await this.running;
    await this.publishStatus().catch(() => undefined);
    await this.control?.end().catch(() => undefined);
    this.control = null;
  }

  /* ------------------------------------------------------------------ */
  /* Control-plane connection (settings, jobs, live status)              */
  /* ------------------------------------------------------------------ */

  private controlChain: Promise<unknown> = Promise.resolve();

  /**
   * One shared control connection; calls are serialized so the heartbeat,
   * the job queue and the phase updates never overlap on the same client.
   */
  private controlQuery<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<T[] | null> {
    const run = () => this.runControlQuery<T>(sql, params);
    const next = this.controlChain.then(run, run);
    this.controlChain = next.catch(() => undefined);
    return next;
  }

  private async runControlQuery<T extends Record<string, unknown>>(
    sql: string,
    params: unknown[],
  ): Promise<T[] | null> {
    try {
      if (!this.control) {
        const client = new Client({
          connectionString: this.baseConfig.databaseUrl,
          application_name: "vortex-backup-worker-control",
        });
        client.on("error", () => {
          this.control = null;
        });
        await client.connect();
        this.control = client;
      }
      const result = await this.control.query<T>(sql, params);
      this.controlWarned = false;
      return result.rows;
    } catch (error) {
      if (!this.controlWarned) {
        this.log(
          `control plane unavailable (apply migration 20261215000001_backup_control_plane.sql): ${sanitizeError(error)}`,
        );
        this.controlWarned = true;
      }
      const stale = this.control;
      this.control = null;
      await stale?.end().catch(() => undefined);
      return null;
    }
  }

  private async refreshSettings(): Promise<void> {
    const rows = await this.controlQuery<DatabaseBackupSettings & Record<string, unknown>>(
      `SELECT schedule_enabled, frequency, execution_time, timezone, weekly_day, retention_count, destination, local_backup_paths
         FROM public.backup_settings WHERE id = 1`,
    );
    // Database unreachable → keep the last known effective settings.
    if (rows === null) return;
    const effective = mergeDatabaseSettings(this.baseConfig, rows[0] ?? null);
    this.config = effective.config;
    this.scheduleEnabled = effective.scheduleEnabled;
    this.settingsSource = effective.source;
  }

  private async packageInventory(): Promise<{ count: number; bytes: number }> {
    let count = 0;
    let bytes = 0;
    try {
      for (const entry of await readdir(this.config.workDir, { withFileTypes: true })) {
        if (!entry.isFile() || !isBackupFileName(entry.name)) continue;
        count += 1;
        bytes += (await stat(path.join(this.config.workDir, entry.name))).size;
      }
    } catch {
      /* directory not readable yet */
    }
    return { count, bytes };
  }

  private async publishStatus(): Promise<void> {
    const inventory = await this.packageInventory();
    let diskFree: number | null = null;
    let diskTotal: number | null = null;
    try {
      const fsStats = await statfs(this.config.workDir);
      diskFree = Number(fsStats.bavail) * Number(fsStats.bsize);
      diskTotal = Number(fsStats.blocks) * Number(fsStats.bsize);
    } catch {
      /* statfs unsupported */
    }
    const next = this.scheduleEnabled ? getNextDueSlot(new Date(), this.config) : null;
    const effective = {
      schedule_enabled: this.scheduleEnabled,
      frequency: this.config.frequency,
      execution_time: this.config.executionTime,
      timezone: this.config.timezone,
      weekly_day: this.config.weeklyDay,
      retention_count: this.config.retentionCount === "all" ? null : this.config.retentionCount,
      destination: this.config.destination,
      storage_bucket: this.config.storageBucket,
      storage_prefix: this.config.storagePrefix,
      work_dir: this.config.workDir,
      host_path: process.env.BACKUP_HOST_PATH?.trim() || null,
      mounted_local_backup_paths: this.baseConfig.mountedBackupPaths.map((item) => item.hostPath),
      local_backup_paths: this.config.localBackupPaths.map((item) => item.hostPath),
      restore_staging_ready: Boolean(process.env.RESTORE_ADMIN_DATABASE_URL?.trim()),
    };
    await this.controlQuery(
      `INSERT INTO public.backup_worker_status AS s (
         id, worker_version, hostname, started_at, checked_at, running, current_job_id, phase,
         phase_started_at, settings_source, effective_config, next_run_at, last_success_at,
         last_failure_at, last_error, package_count, package_bytes, disk_free_bytes,
         disk_total_bytes, pg_dump_version, encryption_key_source, capabilities)
       VALUES (1, $1, $2, $3, now(), $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15,
               $16, $17, $18, $19, $20::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         worker_version = EXCLUDED.worker_version, hostname = EXCLUDED.hostname,
         started_at = EXCLUDED.started_at, checked_at = now(), running = EXCLUDED.running,
         current_job_id = EXCLUDED.current_job_id, phase = EXCLUDED.phase,
         phase_started_at = EXCLUDED.phase_started_at, settings_source = EXCLUDED.settings_source,
         effective_config = EXCLUDED.effective_config, next_run_at = EXCLUDED.next_run_at,
         last_success_at = EXCLUDED.last_success_at, last_failure_at = EXCLUDED.last_failure_at,
         last_error = EXCLUDED.last_error, package_count = EXCLUDED.package_count,
         package_bytes = EXCLUDED.package_bytes, disk_free_bytes = EXCLUDED.disk_free_bytes,
         disk_total_bytes = EXCLUDED.disk_total_bytes, pg_dump_version = EXCLUDED.pg_dump_version,
         encryption_key_source = EXCLUDED.encryption_key_source,
         capabilities = EXCLUDED.capabilities`,
      [
        WORKER_VERSION,
        hostname(),
        this.startedAt.toISOString(),
        Boolean(this.running),
        this.currentJobId,
        this.phase,
        this.phaseStartedAt?.toISOString() ?? null,
        this.settingsSource,
        JSON.stringify(effective),
        next?.instant.toISOString() ?? null,
        this.state.lastSuccessAt ?? null,
        this.state.lastFailureAt ?? null,
        this.state.lastError ?? null,
        inventory.count,
        inventory.bytes,
        diskFree,
        diskTotal,
        this.pgDumpVersion,
        this.config.encryptionKeySource,
        JSON.stringify({ manual: true, verify: true, delete: true, live_phase: true }),
      ],
    );
  }

  private setPhase(phase: BackupPhase): void {
    this.phase = phase;
    this.phaseStartedAt = phase === "idle" ? null : new Date();
    void this.publishStatus().catch(() => undefined);
    if (this.currentJobId) {
      void this.controlQuery(`UPDATE public.backup_jobs SET phase = $2 WHERE id = $1`, [
        this.currentJobId,
        phase === "idle" ? null : phase,
      ]);
    }
  }

  private async saveState(): Promise<void> {
    await writeFile(this.statePath, JSON.stringify(this.state));
  }

  private async writeHealth(): Promise<void> {
    await writeFile(
      this.healthPath,
      JSON.stringify({
        checked_at: new Date().toISOString(),
        running: Boolean(this.running),
        phase: this.phase,
      }),
    );
  }

  /* ------------------------------------------------------------------ */
  /* Main loop                                                           */
  /* ------------------------------------------------------------------ */

  private async tick(): Promise<void> {
    if (this.stopping) return;
    await this.writeHealth().catch(() => undefined);
    if (this.running) {
      await this.publishStatus().catch(() => undefined);
      return;
    }

    await this.refreshSettings();

    const job = await this.claimJob();
    if (job) {
      this.running = this.processJob(job)
        .catch((error) => this.log(`job ${job.id} crashed: ${sanitizeError(error)}`))
        .finally(() => {
          this.running = null;
          this.currentJobId = null;
          this.setPhase("idle");
          void this.writeHealth();
        });
      await this.running;
      return;
    }

    await this.publishStatus().catch(() => undefined);
    if (!this.scheduleEnabled) return;

    const slot = getMostRecentDueSlot(new Date(), this.config);
    if (!slot || slot.id <= (this.state.lastSuccessfulSlot || "")) return;
    // A backup (manual or scheduled) that finished after this slot already covers it.
    if (
      this.state.lastSuccessAt &&
      Date.parse(this.state.lastSuccessAt) >= slot.instant.getTime()
    ) {
      this.state.lastSuccessfulSlot = slot.id;
      await this.saveState().catch(() => undefined);
      return;
    }
    if (Date.now() < this.retryAfter) return;

    this.running = this.runBackup(slot, { trigger: "schedule", actionType: "auto_scheduled" })
      .then(async (outcome) => {
        if (outcome.ok) {
          this.state.lastSuccessfulSlot = slot.id;
          this.retryAfter = 0;
        } else {
          this.retryAfter = Date.now() + RETRY_DELAY_MS;
        }
        await this.saveState();
      })
      .catch((error) => {
        this.retryAfter = Date.now() + RETRY_DELAY_MS;
        this.log(`scheduled run failed: ${sanitizeError(error)}`);
      })
      .finally(() => {
        this.running = null;
        this.setPhase("idle");
        void this.writeHealth();
      });
    await this.running;
  }

  /** Used by BACKUP_RUN_ONCE=true (one-shot container / CLI). */
  async runNow(): Promise<boolean> {
    if (this.running) return false;
    await this.refreshSettings();
    const instant = new Date();
    let success = false;
    this.running = this.runBackup(
      { id: `manual:${instant.toISOString()}`, instant },
      { trigger: "manual", actionType: "manual_server", actorName: "backup-run-once" },
    )
      .then(async (outcome) => {
        success = outcome.ok;
        await this.saveState();
      })
      .finally(() => {
        this.running = null;
        this.setPhase("idle");
        void this.writeHealth();
      });
    await this.running;
    return success;
  }

  /* ------------------------------------------------------------------ */
  /* Job queue                                                           */
  /* ------------------------------------------------------------------ */

  private async claimJob(): Promise<BackupJobRow | null> {
    const rows = await this.controlQuery<BackupJobRow & Record<string, unknown>>(
      `UPDATE public.backup_jobs
          SET status = 'running', started_at = now(), phase = 'preparing'
        WHERE id = (
          SELECT id FROM public.backup_jobs
           WHERE status = 'queued'
           ORDER BY requested_at
           LIMIT 1
           FOR UPDATE SKIP LOCKED)
        RETURNING id, kind, target_file, requested_by, requested_by_name, note`,
    );
    return rows?.[0] ?? null;
  }

  private async finishJob(
    jobId: string,
    status: "succeeded" | "failed",
    result: Record<string, unknown> | null,
    error: string | null,
    backupLogId: string | null = null,
  ): Promise<void> {
    await this.controlQuery(
      `UPDATE public.backup_jobs
          SET status = $2, finished_at = now(), phase = NULL, result = $3::jsonb,
              error_message = $4, backup_log_id = COALESCE($5, backup_log_id)
        WHERE id = $1`,
      [jobId, status, result ? JSON.stringify(result) : null, error, backupLogId],
    );
  }

  private async processJob(job: BackupJobRow): Promise<void> {
    this.currentJobId = job.id;
    this.log(`processing ${job.kind} job ${job.id}`);
    try {
      if (job.kind === "backup") {
        const instant = new Date();
        const outcome = await this.runBackup(
          { id: `manual:${job.id}`, instant },
          {
            trigger: "manual",
            actionType: "manual_server",
            actorId: job.requested_by,
            actorName: job.requested_by_name,
            jobId: job.id,
            note: job.note,
          },
        );
        await this.saveState().catch(() => undefined);
        await this.finishJob(
          job.id,
          outcome.ok ? "succeeded" : "failed",
          outcome.ok
            ? { file_name: outcome.fileName, size_bytes: outcome.sizeBytes, sha256: outcome.sha256 }
            : null,
          outcome.ok ? null : outcome.error || "فشلت النسخة",
          outcome.logId ?? null,
        );
        return;
      }

      if (!job.target_file || !isBackupFileName(job.target_file)) {
        throw new Error("اسم ملف النسخة غير صالح");
      }

      if (job.kind === "verify") {
        this.setPhase("verifying");
        const result = await this.verifyPackage(job.target_file);
        await this.controlQuery(
          `UPDATE public.backup_logs
              SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                    'last_verified_at', now(), 'last_verify_ok', $2::boolean,
                    'last_verify_tables', $3::int)
            WHERE file_name = $1
              AND storage_type <> 'google_drive'`,
          [job.target_file, result.ok, result.table_data_entries ?? null],
        );
        await this.finishJob(
          job.id,
          result.ok ? "succeeded" : "failed",
          result,
          result.ok ? null : String(result.error || "فشل فحص السلامة"),
        );
        return;
      }

      if (job.kind === "restore_staging") {
        this.setPhase("restoring_staging");
        const adminUrl = process.env.RESTORE_ADMIN_DATABASE_URL?.trim();
        if (!adminUrl) {
          throw new Error(
            "استعادة النسخ التجريبية غير مهيأة: اضبط RESTORE_ADMIN_DATABASE_URL على اتصال إداري مخصص لقاعدة staging",
          );
        }

        const stageDir = path.join(this.config.workDir, ".restore-staging", job.id);
        await mkdir(stageDir, { recursive: true, mode: 0o700 });
        try {
          let packagePath = path.join(this.config.workDir, job.target_file);
          let manifestPath = packagePath + ".manifest.json";
          const packageExists = await stat(packagePath).then(
            (info) => info.isFile(),
            () => false,
          );
          if (!packageExists) {
            packagePath = path.join(stageDir, job.target_file);
            manifestPath = packagePath + ".manifest.json";
            const remoteKey = this.config.storagePrefix + job.target_file;
            if (!(await this.downloadStorageObject(remoteKey, packagePath))) {
              throw new Error("تعذر العثور على ملف النسخة في مسار الجهاز أو Supabase Storage");
            }
            if (!(await this.downloadStorageObject(remoteKey + ".manifest.json", manifestPath))) {
              throw new Error("ملف بيانات التحقق المرافق للنسخة غير موجود");
            }
          } else {
            const manifestExists = await stat(manifestPath).then(
              (info) => info.isFile(),
              () => false,
            );
            if (!manifestExists) throw new Error("ملف بيانات التحقق المرافق للنسخة غير موجود");
          }

          const stagingDatabase = "vortex_restore_" + job.id.replace(/-/g, "").slice(0, 12);
          const restoreScript = path.join(__dirname, "restore.js");
          const output = await runCommand(
            process.execPath,
            [
              restoreScript,
              "--file",
              packagePath,
              "--manifest",
              manifestPath,
              "--staging-db",
              stagingDatabase,
              "--work-dir",
              path.join(this.config.workDir, ".restore-work", job.id),
            ],
            {
              ...process.env,
              RESTORE_ADMIN_DATABASE_URL: adminUrl,
              RESTORE_ALLOW_PRODUCTION: "false",
            },
          );
          await this.finishJob(
            job.id,
            "succeeded",
            { staging_database: stagingDatabase, output: output.trim() },
            null,
          );
          return;
        } finally {
          await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      this.setPhase("deleting");
      const removed = await this.deletePackage(job.target_file);
      await this.controlQuery(
        `UPDATE public.backup_logs
            SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                  'deleted_at', now(), 'deleted_reason', 'manual', 'deleted_by', $2::text)
          WHERE file_name = $1`,
        [job.target_file, job.requested_by_name || "owner"],
      );
      await this.finishJob(job.id, "succeeded", removed, null);
    } catch (error) {
      await this.finishJob(job.id, "failed", null, sanitizeError(error));
    }
  }

  /* ------------------------------------------------------------------ */
  /* Backup run                                                          */
  /* ------------------------------------------------------------------ */

  private async appendDurableLog(record: BackupLogState): Promise<void> {
    const filePath = path.join(this.config.workDir, "backup-worker.jsonl");
    await appendFile(filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  }

  private async writeDatabaseLog(
    client: Client,
    record: BackupLogState,
    context: RunContext,
    existingId?: string,
  ): Promise<string | null> {
    try {
      const metadata = {
        backup_id: record.backupId,
        destination: record.destination,
        destinations: record.destinations,
        sha256: record.sha256,
        storage_object_count: record.storageObjectCount,
        storage_bytes: record.storageBytes,
        completed_at: record.completedAt,
        trigger: context.trigger,
        job_id: context.jobId ?? null,
        note: context.note ?? null,
        worker_version: WORKER_VERSION,
      };
      if (existingId) {
        await client.query(
          `UPDATE public.backup_logs
              SET status = $2, file_size_bytes = $3, metadata = $4::jsonb, error_message = $5
            WHERE id = $1`,
          [
            existingId,
            record.status,
            record.sizeBytes || 0,
            JSON.stringify(metadata),
            record.error || null,
          ],
        );
        return existingId;
      }
      const result = await client.query<{ id: string }>(
        `INSERT INTO public.backup_logs
          (tenant_id, actor_id, actor_name, action_type, storage_type, status, file_name, file_size_bytes, metadata, error_message, created_at)
         VALUES ('system', $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
         RETURNING id`,
        [
          context.actorId ?? null,
          context.actorName || "backup-worker",
          context.actionType,
          this.logStorageType(record.destination),
          record.status,
          record.fileName,
          record.sizeBytes || 0,
          JSON.stringify(metadata),
          record.error || null,
          record.createdAt,
        ],
      );
      return result.rows[0]?.id ?? null;
    } catch (error) {
      this.log(`database backup log unavailable: ${sanitizeError(error)}`);
      return null;
    }
  }

  private logStorageType(destination: BackupDestination): "local" | "cloud" | "both" {
    return destination === "filesystem" ? "local" : destination === "storage" ? "cloud" : "both";
  }

  private async runBackup(slot: ScheduledSlot, context: RunContext): Promise<BackupOutcome> {
    const client = new Client({
      connectionString: this.config.databaseUrl,
      application_name: "vortex-backup-worker",
    });
    let locked = false;
    this.setPhase("preparing");
    try {
      await client.connect();
      const lock = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1, $2) AS locked",
        [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_ID],
      );
      locked = Boolean(lock.rows[0]?.locked);
      if (!locked) {
        this.log("another worker holds the backup advisory lock; skipping this slot");
        return { ok: false, error: "عامل آخر ينفّذ نسخة الآن؛ أعد المحاولة بعد انتهائه." };
      }
      return await this.runLockedBackup(slot, client, context);
    } catch (error) {
      const message = sanitizeError(error);
      this.log(`backup setup failed: ${message}`);
      this.state.lastFailureAt = new Date().toISOString();
      this.state.lastError = message;
      return { ok: false, error: message };
    } finally {
      if (locked) {
        await client
          .query("SELECT pg_advisory_unlock($1, $2)", [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_ID])
          .catch(() => undefined);
      }
      await client.end().catch(() => undefined);
    }
  }

  private async runLockedBackup(
    slot: ScheduledSlot,
    client: Client,
    context: RunContext,
  ): Promise<BackupOutcome> {
    const startedAt = new Date();
    const backupId = randomUUID();
    const sequence = await this.nextSequence();
    const fileName = buildBackupFileName(startedAt, sequence);
    const manifestName = `${fileName}.manifest.json`;
    const stageDir = path.join(this.config.workDir, ".staging", backupId);
    const finalPath = path.join(this.config.workDir, fileName);
    const finalManifestPath = path.join(this.config.workDir, manifestName);
    const databaseEnv = postgresClientEnvironment(this.config.databaseUrl);
    const destinations: Record<string, DestinationResult> = {};
    const record: BackupLogState = {
      id: randomUUID(),
      backupId,
      fileName,
      status: "in_progress",
      createdAt: startedAt.toISOString(),
      destination: this.config.destination,
      destinations,
    };
    let dbLogId: string | null = null;
    let committedLocal = false;

    try {
      await mkdir(stageDir, { recursive: true, mode: 0o700 });
      await this.appendDurableLog(record);
      dbLogId = await this.writeDatabaseLog(client, record, context);

      const dbDumpPath = path.join(stageDir, "database.dump");
      const globalsPath = path.join(stageDir, "globals.sql");
      const storageArchivePath = path.join(stageDir, "storage.tar.gz");
      const archivePath = path.join(stageDir, "snapshot.tar.gz");
      const pgVersion = (await runCommand("pg_dump", ["--version"], databaseEnv)).trim();
      if (!pgVersion.includes("17."))
        throw new Error(`PostgreSQL 17 client required, found: ${pgVersion}`);
      this.pgDumpVersion = pgVersion;

      const storageInventoryBeforeDump = await this.storageInventory();
      this.setPhase("dumping_database");
      await runCommand(
        "pg_dump",
        ["--no-password", "--format=custom", "--file", dbDumpPath],
        databaseEnv,
      );
      const archiveList = await runCommand("pg_restore", ["--list", dbDumpPath], databaseEnv);
      const dumpEntries = archiveList.split(/\r?\n/).filter((line) => /^\s*\d+;/.test(line)).length;
      if (dumpEntries === 0) throw new Error("pg_restore found no entries in the database archive");
      const tableDataEntries = archiveList
        .split(/\r?\n/)
        .filter((line) => / TABLE DATA /.test(line)).length;
      this.setPhase("dumping_globals");
      await runCommand(
        "pg_dumpall",
        ["--no-password", "--globals-only", "--no-role-passwords", "--file", globalsPath],
        databaseEnv,
      );

      this.setPhase("snapshot_storage");
      const storageResult = await this.snapshotStorage(
        stageDir,
        storageArchivePath,
        storageInventoryBeforeDump,
      );
      record.storageObjectCount = storageResult.objectCount;
      record.storageBytes = storageResult.bytes;

      this.setPhase("packaging");
      const sourceManifest = {
        backup_id: backupId,
        sequence,
        created_at: startedAt.toISOString(),
        schedule_slot: slot.id,
        trigger: context.trigger,
        timezone: this.config.timezone,
        scope: "complete_database_and_storage_objects",
        database: {
          format: "postgresql-custom",
          pg_dump_version: pgVersion,
          archive_entries: dumpEntries,
          table_data_entries: tableDataEntries,
          includes_globals_sql: true,
          no_role_passwords: true,
          sha256: await sha256File(dbDumpPath),
        },
        storage: {
          source: "supabase-storage-api",
          excluded_bucket: this.config.storageBucket,
          object_count: storageResult.objectCount,
          total_bytes: storageResult.bytes,
          sha256: await sha256File(storageArchivePath),
          captured_at: storageResult.capturedAt,
        },
      };
      const internalManifestPath = path.join(stageDir, "manifest.json");
      await writeFile(internalManifestPath, JSON.stringify(sourceManifest, null, 2), {
        flag: "wx",
      });
      await runCommand(
        "tar",
        [
          "-czf",
          archivePath,
          "-C",
          stageDir,
          "database.dump",
          "globals.sql",
          "storage.tar.gz",
          "manifest.json",
        ],
        process.env,
      );
      const archiveEntries = await runCommand("tar", ["-tzf", archivePath], process.env);
      if (!archiveEntries.split(/\r?\n/).some((entry) => entry === "database.dump")) {
        throw new Error("Snapshot archive verification did not find database.dump");
      }

      this.setPhase("encrypting");
      const encryptedPath = path.join(stageDir, fileName);
      await encryptFile(archivePath, encryptedPath, this.config.encryptionKey);
      record.sizeBytes = (await stat(encryptedPath)).size;
      record.sha256 = await sha256File(encryptedPath);

      const manifest = {
        ...sourceManifest,
        file_name: fileName,
        file_size_bytes: record.sizeBytes,
        package_sha256: record.sha256,
        encryption: {
          algorithm: "AES-256-GCM",
          key_env: "BACKUP_ENCRYPTION_KEY_BASE64",
          key_source: this.config.encryptionKeySource,
          version: 1,
        },
        destinations: this.config.destination,
      };
      const sidecarPath = path.join(stageDir, manifestName);
      await writeFile(sidecarPath, JSON.stringify(manifest, null, 2), { flag: "wx" });

      if (this.config.destination === "storage" || this.config.destination === "both") {
        this.setPhase("uploading_storage");
        try {
          await this.assertDestinationBucket();
          const remotePackage = `${this.config.storagePrefix}${fileName}`;
          await this.uploadStorageFile(encryptedPath, remotePackage, "application/octet-stream");
          await this.verifyStorageFile(remotePackage, record.sha256!, record.sizeBytes!);
          const remoteManifest = `${remotePackage}.manifest.json`;
          await this.uploadStorageFile(sidecarPath, remoteManifest, "application/json");
          await this.verifyStorageFile(
            remoteManifest,
            await sha256File(sidecarPath),
            (await stat(sidecarPath)).size,
          );
          destinations.storage = {
            ok: true,
            location: `${this.config.storageBucket}/${remotePackage}`,
          };
        } catch (error) {
          destinations.storage = { ok: false, error: sanitizeError(error) };
          throw error;
        }
      }

      if (this.config.destination === "filesystem" || this.config.destination === "both") {
        this.setPhase("saving_filesystem");
        await rename(encryptedPath, finalPath);
        await rename(sidecarPath, finalManifestPath);
        committedLocal = true;
        destinations.filesystem = { ok: true, location: finalPath };

        for (const local of this.config.localBackupPaths) {
          const packageCopy = path.join(local.mountPath, fileName);
          const manifestCopy = path.join(local.mountPath, manifestName);
          try {
            await mkdir(local.mountPath, { recursive: true, mode: 0o700 });
            await new Promise<void>((resolve, reject) => {
              copyFile(finalPath, packageCopy, (error) =>
                error ? reject(error) : resolve(),
              );
            });
            await new Promise<void>((resolve, reject) => {
              copyFile(finalManifestPath, manifestCopy, (error) =>
                error ? reject(error) : resolve(),
              );
            });
            const [copiedPackageHash, copiedManifestHash] = await Promise.all([
              sha256File(packageCopy),
              sha256File(manifestCopy),
            ]);
            if (
              copiedPackageHash !== record.sha256 ||
              copiedManifestHash !== (await sha256File(finalManifestPath))
            ) {
              throw new Error("نسخة المسار الإضافي لم تطابق بصمة المصدر");
            }
            destinations[`filesystem_${local.slot}`] = {
              ok: true,
              location: path.join(local.hostPath, fileName),
            };
          } catch (error) {
            // مسار إضافي غير مربوط أو غير قابل للكتابة لا يُفشل النسخة الأساسية:
            // نُسجّل السبب بوضوح بدلاً من إيقاف العملية كلها.
            const code = (error as NodeJS.ErrnoException)?.code;
            const unavailable = ["ENOENT", "ENODEV", "ENXIO", "EIO"].includes(code || "");
            const reason =
              code === "EACCES" || code === "EPERM"
                ? `تعذرت الكتابة في المسار ${local.mountPath} (${code}) — تأكد من ربط المسار ${local.hostPath} في ملف compose لحاوية backup-worker`
                : sanitizeError(error);
            await Promise.all([
              rm(packageCopy, { force: true }).catch(() => undefined),
              rm(manifestCopy, { force: true }).catch(() => undefined),
            ]);
            destinations[`filesystem_${local.slot}`] = {
              ok: false,
              skipped: unavailable,
              error: reason,
            };
            this.log(
              `additional path ${local.slot} ${unavailable ? "unavailable; skipped" : "failed"}: ${reason}`,
            );
          }
        }
      }

      record.status = "success";
      this.setPhase("retention");
      await this.applyRetention(client, fileName);
      record.completedAt = new Date().toISOString();
      await this.appendDurableLog(record);
      await this.writeDatabaseLog(client, record, context, dbLogId || undefined);
      this.state.lastSuccessAt = record.completedAt;
      this.log(`backup ${backupId} completed (${record.sizeBytes} bytes)`);
      return {
        ok: true,
        logId: dbLogId,
        fileName,
        sizeBytes: record.sizeBytes,
        sha256: record.sha256,
      };
    } catch (error) {
      record.status = "failed";
      record.error = sanitizeError(error);
      record.completedAt = new Date().toISOString();
      if (!destinations.filesystem && committedLocal) {
        destinations.filesystem = { ok: true, location: finalPath };
      }
      await this.appendDurableLog(record).catch((logError) =>
        this.log(`durable failure log failed: ${sanitizeError(logError)}`),
      );
      await this.writeDatabaseLog(client, record, context, dbLogId || undefined);
      this.state.lastFailureAt = record.completedAt;
      this.state.lastError = record.error;
      this.log(`backup ${backupId} failed: ${record.error}`);
      return { ok: false, logId: dbLogId, fileName, error: record.error };
    } finally {
      await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Verify / delete                                                     */
  /* ------------------------------------------------------------------ */

  private storageObjectUrl(objectKey: string): string {
    return `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}/${encodeObjectPath(objectKey)}`;
  }

  private async downloadStorageObject(objectKey: string, destination: string): Promise<boolean> {
    try {
      const response = await this.storageRequest(this.storageObjectUrl(objectKey));
      await pipeline(
        Readable.fromWeb(response.body as never),
        createWriteStream(destination, { flags: "wx" }),
      );
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Re-checks a stored package end to end without touching any database:
   * SHA-256 of every copy against its manifest, AES-GCM authentication (wrong
   * key or tampering fails here), archive contents, and the pg_dump table of
   * contents.
   */
  async verifyPackage(fileName: string): Promise<Record<string, unknown>> {
    const workDir = path.join(this.config.workDir, ".verify", randomUUID());
    await mkdir(workDir, { recursive: true, mode: 0o700 });
    const locations: Record<string, { found: boolean; sha256_ok?: boolean; size_bytes?: number }> =
      {};
    try {
      let manifest: Record<string, any> | null = null;
      let packagePath: string | null = null;

      const localPackage = path.join(this.config.workDir, fileName);
      const localExists = await stat(localPackage).then(
        (info) => info.isFile(),
        () => false,
      );
      if (localExists) {
        packagePath = localPackage;
        manifest = await readFile(`${localPackage}.manifest.json`, "utf8")
          .then((text) => JSON.parse(text))
          .catch(() => null);
        locations.filesystem = { found: true };
      } else {
        locations.filesystem = { found: false };
      }

      const remoteKey = `${this.config.storagePrefix}${fileName}`;
      const remoteCopy = path.join(workDir, "remote.vortexbak");
      const remoteFound = await this.downloadStorageObject(remoteKey, remoteCopy);
      locations.storage = { found: remoteFound };
      if (remoteFound) {
        if (!manifest) {
          const remoteManifest = path.join(workDir, "remote.manifest.json");
          if (await this.downloadStorageObject(`${remoteKey}.manifest.json`, remoteManifest)) {
            manifest = JSON.parse(await readFile(remoteManifest, "utf8"));
          }
        }
        packagePath = packagePath ?? remoteCopy;
      }

      if (!packagePath) {
        return {
          ok: false,
          error: "لم يُعثر على ملف النسخة في الجهاز ولا في التخزين السحابي",
          locations,
        };
      }
      if (!manifest?.package_sha256) {
        return {
          ok: false,
          error: "ملف البيان (manifest) مفقود؛ لا يمكن التحقق من البصمة",
          locations,
        };
      }

      for (const [name, filePath] of [
        ["filesystem", localExists ? localPackage : null],
        ["storage", remoteFound ? remoteCopy : null],
      ] as const) {
        if (!filePath) continue;
        const digest = await sha256File(filePath);
        locations[name] = {
          found: true,
          sha256_ok: digest === manifest.package_sha256,
          size_bytes: (await stat(filePath)).size,
        };
      }
      const hashMismatch = Object.values(locations).some(
        (location) => location.found && location.sha256_ok === false,
      );
      if (hashMismatch) {
        return {
          ok: false,
          error: "بصمة SHA-256 لا تطابق البيان — الملف تالف أو معدّل",
          locations,
        };
      }

      const archivePath = path.join(workDir, "snapshot.tar.gz");
      try {
        await decryptFileTo(packagePath, this.config.encryptionKey, archivePath);
      } catch {
        return {
          ok: false,
          error: "تعذر فك التشفير — مفتاح التشفير الحالي لا يطابق مفتاح هذه النسخة أو الملف معدّل",
          locations,
        };
      }
      const entries = (await runCommand("tar", ["-tzf", archivePath], process.env))
        .split(/\r?\n/)
        .filter(Boolean);
      if (!entries.includes("database.dump")) {
        return {
          ok: false,
          error: "الأرشيف لا يحتوي database.dump",
          locations,
          archive_entries: entries,
        };
      }
      const extractDir = path.join(workDir, "extracted");
      await mkdir(extractDir, { recursive: true, mode: 0o700 });
      await runCommand(
        "tar",
        ["-xzf", archivePath, "-C", extractDir, "database.dump"],
        process.env,
      );
      const dumpPath = path.join(extractDir, "database.dump");
      const dumpHash = await sha256File(dumpPath);
      const innerHashOk = manifest.database?.sha256 ? dumpHash === manifest.database.sha256 : null;
      const listing = await runCommand("pg_restore", ["--list", dumpPath], process.env);
      const lines = listing.split(/\r?\n/);
      const dumpEntries = lines.filter((line) => /^\s*\d+;/.test(line)).length;
      const tableDataEntries = lines.filter((line) => / TABLE DATA /.test(line)).length;
      const ok = dumpEntries > 0 && innerHashOk !== false;
      return {
        ok,
        error: ok ? undefined : "محتوى قاعدة البيانات داخل الحزمة لا يطابق البيان",
        locations,
        decrypt_ok: true,
        archive_entries: entries,
        dump_entries: dumpEntries,
        table_data_entries: tableDataEntries,
        database_sha256_ok: innerHashOk,
        storage_object_count: manifest.storage?.object_count ?? null,
        created_at: manifest.created_at ?? null,
        checked_at: new Date().toISOString(),
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async deletePackage(fileName: string): Promise<Record<string, unknown>> {
    const localPackage = path.join(this.config.workDir, fileName);
    if (path.dirname(localPackage) !== path.resolve(this.config.workDir)) {
      throw new Error("مسار ملف النسخة غير مسموح");
    }
    const localExisted = await stat(localPackage).then(
      () => true,
      () => false,
    );
    await rm(localPackage, { force: true });
    await rm(`${localPackage}.manifest.json`, { force: true });

    let storageDeleted = false;
    try {
      const prefix = this.config.storagePrefix;
      await this.storageRequest(
        `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}`,
        {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prefixes: [`${prefix}${fileName}`, `${prefix}${fileName}.manifest.json`],
          }),
        },
      );
      storageDeleted = true;
    } catch (error) {
      if (this.config.destination !== "filesystem") throw error;
    }
    return { filesystem_deleted: localExisted, storage_request_sent: storageDeleted };
  }

  private async nextSequence(): Promise<number> {
    const sequencePath = path.join(this.config.workDir, ".backup-sequence");
    let current = 0;
    try {
      current = Number.parseInt(await readFile(sequencePath, "utf8"), 10) || 0;
    } catch {
      current = 0;
    }
    const next = current + 1;
    const temporary = `${sequencePath}.${process.pid}.tmp`;
    await writeFile(temporary, String(next), { mode: 0o600 });
    await rename(temporary, sequencePath);
    return next;
  }

  private storageHeaders(): HeadersInit {
    return {
      apikey: this.config.supabaseSecretKey,
      authorization: `Bearer ${this.config.supabaseSecretKey}`,
    };
  }

  private async storageRequest(url: string, init?: RequestInit): Promise<Response> {
    const response = await fetch(url, {
      ...init,
      headers: { ...this.storageHeaders(), ...init?.headers },
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1000);
      throw new Error(`Supabase Storage request failed (${response.status}): ${detail}`);
    }
    return response;
  }

  private async assertDestinationBucket(): Promise<void> {
    const url = `${this.config.supabaseUrl}/storage/v1/bucket/${encodeURIComponent(this.config.storageBucket)}`;
    await this.storageRequest(url);
  }

  private async listStorageBuckets(): Promise<string[]> {
    const response = await this.storageRequest(`${this.config.supabaseUrl}/storage/v1/bucket`);
    const buckets = (await response.json()) as Array<{ id?: string; name?: string }>;
    return buckets.map((bucket) => bucket.name || bucket.id || "").filter(Boolean);
  }

  private async listBucketObjects(bucket: string): Promise<StorageObject[]> {
    const objects: StorageObject[] = [];
    const pendingPrefixes = [""];
    const visited = new Set<string>();

    while (pendingPrefixes.length > 0) {
      const prefix = pendingPrefixes.pop()!;
      if (visited.has(prefix)) continue;
      visited.add(prefix);
      let offset = 0;

      while (true) {
        const response = await this.storageRequest(
          `${this.config.supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              prefix,
              limit: 1000,
              offset,
              sortBy: { column: "name", order: "asc" },
            }),
          },
        );
        const entries = (await response.json()) as Array<{
          name: string;
          id?: string | null;
          metadata?: { size?: number } | null;
          updated_at?: string;
          created_at?: string;
        }>;
        for (const entry of entries) {
          if (!entry.name) continue;
          const objectName = `${prefix}${entry.name}`;
          if (!entry.id && !entry.metadata) {
            pendingPrefixes.push(`${objectName.replace(/\/$/, "")}/`);
          } else {
            objects.push({
              bucket,
              name: objectName,
              updatedAt: entry.updated_at || entry.created_at || "",
              size: Number(entry.metadata?.size || 0),
            });
          }
        }
        offset += entries.length;
        if (entries.length < 1000) break;
      }
    }
    return objects;
  }

  private async storageInventory(): Promise<StorageObject[]> {
    const buckets = await this.listStorageBuckets();
    const sourceBuckets = buckets.filter((bucket) => bucket !== this.config.storageBucket);
    const inventory: StorageObject[] = [];
    for (const bucket of sourceBuckets) inventory.push(...(await this.listBucketObjects(bucket)));
    return inventory.sort((left, right) =>
      `${left.bucket}/${left.name}`.localeCompare(`${right.bucket}/${right.name}`),
    );
  }

  private inventoryFingerprint(objects: StorageObject[]): string {
    return createHash("sha256")
      .update(
        objects
          .map((object) => `${object.bucket}\0${object.name}\0${object.size}\0${object.updatedAt}`)
          .join("\n"),
      )
      .digest("hex");
  }

  private async snapshotStorage(
    stageDir: string,
    archivePath: string,
    inventoryAtDatabaseStart: StorageObject[],
  ): Promise<{ objectCount: number; bytes: number; capturedAt: string }> {
    const storageDir = path.join(stageDir, "storage");
    let stableInventory: StorageObject[] = [];
    let stable = false;
    let capturedAt = "";

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await rm(storageDir, { recursive: true, force: true });
      await mkdir(storageDir, { recursive: true });
      const before = await this.storageInventory();
      if (
        this.inventoryFingerprint(before) !== this.inventoryFingerprint(inventoryAtDatabaseStart)
      ) {
        throw new Error(
          "Supabase Storage changed while the database dump was running; refusing an inconsistent combined snapshot",
        );
      }
      let bytes = 0;
      for (const object of before) {
        const destination = safeObjectPath(storageDir, object.bucket, object.name);
        await mkdir(path.dirname(destination), { recursive: true });
        const url = `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(object.bucket)}/${encodeObjectPath(object.name)}`;
        const response = await this.storageRequest(url);
        const file = createWriteStream(destination, { flags: "wx" });
        await pipeline(Readable.fromWeb(response.body as never), file);
        bytes += (await stat(destination)).size;
      }
      const after = await this.storageInventory();
      if (this.inventoryFingerprint(before) === this.inventoryFingerprint(after)) {
        stableInventory = before;
        capturedAt = new Date().toISOString();
        stable = true;
        await writeFile(
          path.join(storageDir, "objects-manifest.json"),
          JSON.stringify({ captured_at: capturedAt, objects: before }, null, 2),
        );
        await runCommand("tar", ["-czf", archivePath, "-C", stageDir, "storage"], process.env);
        return { objectCount: stableInventory.length, bytes, capturedAt };
      }
    }

    if (!stable)
      throw new Error(
        "Supabase Storage changed during snapshot twice; refusing to report an inconsistent object archive",
      );
    return { objectCount: stableInventory.length, bytes: 0, capturedAt };
  }

  private async uploadStorageFile(
    filePath: string,
    objectKey: string,
    contentType: string,
  ): Promise<void> {
    const size = (await stat(filePath)).size;
    const url = `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}/${encodeObjectPath(objectKey)}`;
    const stream = Readable.toWeb(createReadStream(filePath));
    await this.storageRequest(url, {
      method: "POST",
      headers: { "content-type": contentType, "content-length": String(size), "x-upsert": "false" },
      body: stream as unknown as BodyInit,
      duplex: "half",
    } as RequestInit & { duplex: "half" });
  }

  private async verifyStorageFile(
    objectKey: string,
    expectedHash: string,
    expectedSize: number,
  ): Promise<void> {
    const url = `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}/${encodeObjectPath(objectKey)}`;
    const response = await this.storageRequest(url);
    if (!response.body)
      throw new Error(`Storage returned an empty body while verifying ${objectKey}`);

    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of response.body) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      hash.update(buffer);
    }
    if (bytes !== expectedSize || hash.digest("hex") !== expectedHash) {
      throw new Error(`Storage verification failed for ${objectKey}`);
    }
  }

  private async applyRetention(client: Client, newestFile: string): Promise<void> {
    if (this.config.retentionCount === "all") return;
    const keep = this.config.retentionCount;
    const removed = new Set<string>();

    if (this.config.destination === "filesystem" || this.config.destination === "both") {
      const files = await readdir(this.config.workDir, { withFileTypes: true });
      const packages = await Promise.all(
        files
          .filter((entry) => entry.isFile() && isBackupFileName(entry.name))
          .map(async (entry) => ({
            name: entry.name,
            modified: (await stat(path.join(this.config.workDir, entry.name))).mtimeMs,
          })),
      );
      packages.sort((left, right) => right.modified - left.modified);
      for (const old of packages.slice(keep)) {
        if (old.name === newestFile) continue;
        await rm(path.join(this.config.workDir, old.name), { force: true });
        await rm(path.join(this.config.workDir, `${old.name}.manifest.json`), { force: true });
        removed.add(old.name);
      }
    }

    if (this.config.destination === "storage" || this.config.destination === "both") {
      const prefix = this.config.storagePrefix;
      const response = await this.storageRequest(
        `${this.config.supabaseUrl}/storage/v1/object/list/${encodeURIComponent(this.config.storageBucket)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prefix,
            limit: 1000,
            offset: 0,
            sortBy: { column: "created_at", order: "desc" },
          }),
        },
      );
      const entries = (await response.json()) as Array<{ name: string; created_at?: string }>;
      // Object names are the package file names (the old pattern never matched,
      // so cloud retention silently kept everything).
      const backups = entries.filter((entry) => isBackupFileName(entry.name));
      const sequence = (name: string) => Number(name.match(/ - (\d{6})\.vortexbak$/)?.[1] ?? 0);
      backups.sort(
        (left, right) =>
          (right.created_at || "").localeCompare(left.created_at || "") ||
          sequence(right.name) - sequence(left.name),
      );
      const expiredNames = backups
        .slice(keep)
        .map((entry) => entry.name)
        .filter((name) => name !== newestFile);
      if (expiredNames.length) {
        await this.storageRequest(
          `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}`,
          {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              prefixes: expiredNames.flatMap((name) => [
                `${prefix}${name}`,
                `${prefix}${name}.manifest.json`,
              ]),
            }),
          },
        );
        expiredNames.forEach((name) => removed.add(name));
      }
    }

    if (removed.size) {
      await client
        .query(
          `UPDATE public.backup_logs
              SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
                    'deleted_at', now(), 'deleted_reason', 'retention')
            WHERE file_name = ANY($1::text[])
              AND storage_type <> 'google_drive'`,
          [Array.from(removed)],
        )
        .catch((error) => this.log(`retention log update failed: ${sanitizeError(error)}`));
    }
  }
}

export function startBackupWorker(config: BackupWorkerConfig): BackupWorker {
  const worker = new BackupWorker(config);
  void worker.start().catch((error) => {
    console.error(`[backup-worker] startup failed: ${sanitizeError(error)}`);
    process.exitCode = 1;
  });
  return worker;
}
