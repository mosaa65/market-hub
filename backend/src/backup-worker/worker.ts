import { randomBytes, randomUUID, createCipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import {
  appendFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import * as path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Client } from "pg";

const PACKAGE_MAGIC = Buffer.from("VTXDBAK1");
const SCHEDULE_POLL_MS = 30_000;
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
  workDir: string;
  destination: BackupDestination;
  storageBucket: string;
  storagePrefix: string;
  frequency: BackupFrequency;
  executionTime: string;
  timezone: string;
  weeklyDay: number;
  retentionCount: number | "all";
}

interface ScheduledSlot {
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

  return {
    databaseUrl,
    supabaseUrl: required(env, "SUPABASE_URL").replace(/\/$/, ""),
    supabaseSecretKey,
    encryptionKey,
    workDir: path.resolve(required(env, "BACKUP_WORK_DIR")),
    destination,
    storageBucket: env.BACKUP_STORAGE_BUCKET || "tenant-backups",
    storagePrefix: (env.BACKUP_STORAGE_PREFIX || "system/").replace(/^\/+|\/+$/g, "") + "/",
    frequency,
    executionTime,
    timezone,
    weeklyDay,
    retentionCount,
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

export class BackupWorker {
  private readonly config: BackupWorkerConfig;
  private readonly log = (message: string) => console.log(`[backup-worker] ${message}`);
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;
  private retryAfter = 0;
  private statePath = "";
  private healthPath = "";
  private lastSuccessfulSlot = "";

  constructor(config: BackupWorkerConfig) {
    this.config = config;
  }

  async start(): Promise<void> {
    await mkdir(this.config.workDir, { recursive: true, mode: 0o700 });
    this.statePath = path.join(this.config.workDir, ".backup-worker-state.json");
    this.healthPath = path.join(this.config.workDir, ".backup-worker-health.json");
    try {
      const state = JSON.parse(await readFile(this.statePath, "utf8")) as {
        lastSuccessfulSlot?: string;
      };
      this.lastSuccessfulSlot = state.lastSuccessfulSlot || "";
    } catch {
      this.lastSuccessfulSlot = "";
    }

    await this.writeHealth();
    this.timer = setInterval(() => void this.tick(), SCHEDULE_POLL_MS);
    await this.tick();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    if (this.running) await this.running;
  }

  private async writeHealth(): Promise<void> {
    await writeFile(
      this.healthPath,
      JSON.stringify({ checked_at: new Date().toISOString(), running: Boolean(this.running) }),
    );
  }

  private async tick(): Promise<void> {
    if (this.stopping) return;
    await this.writeHealth();
    if (this.running) return;
    const slot = getMostRecentDueSlot(new Date(), this.config);
    if (!slot || slot.id <= this.lastSuccessfulSlot) return;
    if (Date.now() < this.retryAfter) return;

    this.running = this.runBackup(slot)
      .then(async (success) => {
        if (success) {
          this.lastSuccessfulSlot = slot.id;
          this.retryAfter = 0;
          await writeFile(this.statePath, JSON.stringify({ lastSuccessfulSlot: slot.id }));
        } else {
          this.retryAfter = Date.now() + RETRY_DELAY_MS;
        }
      })
      .catch((error) => {
        this.retryAfter = Date.now() + RETRY_DELAY_MS;
        this.log(`scheduled run failed: ${sanitizeError(error)}`);
      })
      .finally(() => {
        this.running = null;
        void this.writeHealth();
      });
    await this.running;
  }

  async runNow(): Promise<boolean> {
    if (this.running) return false;
    const slot = getMostRecentDueSlot(new Date(), this.config);
    if (!slot) return false;

    let success = false;
    this.running = this.runBackup(slot)
      .then(async (result) => {
        success = result;
        if (result) {
          this.lastSuccessfulSlot = slot.id;
          this.retryAfter = 0;
          await writeFile(this.statePath, JSON.stringify({ lastSuccessfulSlot: slot.id }));
        } else {
          this.retryAfter = Date.now() + RETRY_DELAY_MS;
        }
      })
      .finally(() => {
        this.running = null;
        void this.writeHealth();
      });

    await this.running;
    return success;
  }

  private async appendDurableLog(record: BackupLogState): Promise<void> {
    const filePath = path.join(this.config.workDir, "backup-worker.jsonl");
    await appendFile(filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
  }

  private async writeDatabaseLog(
    client: Client,
    record: BackupLogState,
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
          (tenant_id, actor_name, action_type, storage_type, status, file_name, file_size_bytes, metadata, error_message, created_at)
         VALUES ('system', 'backup-worker', 'auto_scheduled', $1, $2, $3, $4, $5::jsonb, $6, $7)
         RETURNING id`,
        [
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

  private async runBackup(slot: ScheduledSlot): Promise<boolean> {
    const client = new Client({
      connectionString: this.config.databaseUrl,
      application_name: "vortex-backup-worker",
    });
    let locked = false;
    try {
      await client.connect();
      const lock = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1, $2) AS locked",
        [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_ID],
      );
      locked = Boolean(lock.rows[0]?.locked);
      if (!locked) {
        this.log("another worker holds the backup advisory lock; skipping this slot");
        return false;
      }
      return await this.runLockedBackup(slot, client);
    } catch (error) {
      this.log(`backup setup failed: ${sanitizeError(error)}`);
      return false;
    } finally {
      if (locked) {
        await client
          .query("SELECT pg_advisory_unlock($1, $2)", [ADVISORY_LOCK_NAMESPACE, ADVISORY_LOCK_ID])
          .catch(() => undefined);
      }
      await client.end().catch(() => undefined);
    }
  }

  private async runLockedBackup(slot: ScheduledSlot, client: Client): Promise<boolean> {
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
      dbLogId = await this.writeDatabaseLog(client, record);

      const dbDumpPath = path.join(stageDir, "database.dump");
      const globalsPath = path.join(stageDir, "globals.sql");
      const storageArchivePath = path.join(stageDir, "storage.tar.gz");
      const archivePath = path.join(stageDir, "snapshot.tar.gz");
      const pgVersion = (await runCommand("pg_dump", ["--version"], databaseEnv)).trim();
      if (!pgVersion.includes("17."))
        throw new Error(`PostgreSQL 17 client required, found: ${pgVersion}`);

      const storageInventoryBeforeDump = await this.storageInventory();
      await runCommand(
        "pg_dump",
        ["--no-password", "--format=custom", "--file", dbDumpPath],
        databaseEnv,
      );
      const archiveList = await runCommand("pg_restore", ["--list", dbDumpPath], databaseEnv);
      const dumpEntries = archiveList.split(/\r?\n/).filter((line) => /^\s*\d+;/.test(line)).length;
      if (dumpEntries === 0) throw new Error("pg_restore found no entries in the database archive");
      await runCommand(
        "pg_dumpall",
        ["--no-password", "--globals-only", "--no-role-passwords", "--file", globalsPath],
        databaseEnv,
      );

      const storageResult = await this.snapshotStorage(
        stageDir,
        storageArchivePath,
        storageInventoryBeforeDump,
      );
      record.storageObjectCount = storageResult.objectCount;
      record.storageBytes = storageResult.bytes;

      const sourceManifest = {
        backup_id: backupId,
        sequence,
        created_at: startedAt.toISOString(),
        schedule_slot: slot.id,
        timezone: this.config.timezone,
        scope: "complete_database_and_storage_objects",
        database: {
          format: "postgresql-custom",
          pg_dump_version: pgVersion,
          archive_entries: dumpEntries,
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
          version: 1,
        },
        destinations: this.config.destination,
      };
      const sidecarPath = path.join(stageDir, manifestName);
      await writeFile(sidecarPath, JSON.stringify(manifest, null, 2), { flag: "wx" });

      if (this.config.destination === "filesystem" || this.config.destination === "both") {
        await rename(encryptedPath, finalPath);
        await rename(sidecarPath, finalManifestPath);
        committedLocal = true;
        destinations.filesystem = { ok: true, location: finalPath };
      }

      if (this.config.destination === "storage" || this.config.destination === "both") {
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

      record.status = "success";
      await this.applyRetention();
      record.completedAt = new Date().toISOString();
      await this.appendDurableLog(record);
      await this.writeDatabaseLog(client, record, dbLogId || undefined);
      this.log(`backup ${backupId} completed (${record.sizeBytes} bytes)`);
      return true;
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
      await this.writeDatabaseLog(client, record, dbLogId || undefined);
      this.log(`backup ${backupId} failed: ${record.error}`);
      return false;
    } finally {
      await rm(stageDir, { recursive: true, force: true }).catch(() => undefined);
    }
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

  private async applyRetention(): Promise<void> {
    if (this.config.retentionCount === "all") return;
    const keep = this.config.retentionCount;

    if (this.config.destination === "filesystem" || this.config.destination === "both") {
      const files = await readdir(this.config.workDir, { withFileTypes: true });
      const packages = await Promise.all(
        files
          .filter(
            (entry) => entry.isFile() && /^VortexERP - Backup - .*\.vortexbak$/.test(entry.name),
          )
          .map(async (entry) => ({
            name: entry.name,
            modified: (await stat(path.join(this.config.workDir, entry.name))).mtimeMs,
          })),
      );
      packages.sort((left, right) => right.modified - left.modified);
      for (const old of packages.slice(keep)) {
        await rm(path.join(this.config.workDir, old.name), { force: true });
        await rm(path.join(this.config.workDir, `${old.name}.manifest.json`), { force: true });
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
      const backups = entries.filter((entry) =>
        /^VortexERP_Backup_.*\.vortexbak$/.test(entry.name),
      );
      backups.sort((left, right) => (right.created_at || "").localeCompare(left.created_at || ""));
      const expired = backups
        .slice(keep)
        .flatMap((entry) => [`${prefix}${entry.name}`, `${prefix}${entry.name}.manifest.json`]);
      if (expired.length) {
        await this.storageRequest(
          `${this.config.supabaseUrl}/storage/v1/object/${encodeURIComponent(this.config.storageBucket)}`,
          {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ prefixes: expired }),
          },
        );
      }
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
