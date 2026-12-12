import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  buildBackupFileName,
  getMostRecentDueSlot,
  getNextDueSlot,
  isBackupFileName,
  mergeDatabaseSettings,
  readWorkerConfig,
} from "./worker";

describe("backup worker configuration", () => {
  it("requires a 32-byte encryption key and valid schedule", () => {
    const env = {
      BACKUP_DATABASE_URL: "postgresql://backup:secret@supabase-db:5432/postgres",
      SUPABASE_URL: "http://api-gw:8000",
      SUPABASE_SECRET_KEY: "test-secret",
      BACKUP_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 7).toString("base64"),
      BACKUP_WORK_DIR: "/var/lib/vortex-backups",
      BACKUP_DESTINATION: "both",
      BACKUP_EXECUTION_TIME: "02:15",
      BACKUP_TIMEZONE: "Asia/Aden",
    } as NodeJS.ProcessEnv;

    assert.equal(readWorkerConfig(env).encryptionKey.length, 32);
    assert.throws(
      () => readWorkerConfig({ ...env, BACKUP_ENCRYPTION_KEY_BASE64: "short" }),
      /exactly 32 bytes/,
    );
    assert.throws(
      () => readWorkerConfig({ ...env, BACKUP_TIMEZONE: "Not/A_Zone" }),
      /Invalid IANA timezone/,
    );
  });
});

describe("backup scheduler", () => {
  it("uses configured timezone and execution hour for daily slots", () => {
    const slot = getMostRecentDueSlot(new Date("2026-12-09T00:00:00.000Z"), {
      frequency: "daily",
      executionTime: "03:00",
      timezone: "Asia/Aden",
      weeklyDay: 0,
    });

    assert.equal(slot?.instant.toISOString(), "2026-12-09T00:00:00.000Z");
  });

  it("schedules two slots twelve hours apart", () => {
    const slot = getMostRecentDueSlot(new Date("2026-12-09T12:30:00.000Z"), {
      frequency: "twice_daily",
      executionTime: "00:00",
      timezone: "UTC",
      weeklyDay: 0,
    });

    assert.equal(slot?.instant.toISOString(), "2026-12-09T12:00:00.000Z");
  });

  it("schedules weekly backups on the configured weekday", () => {
    const slot = getMostRecentDueSlot(new Date("2026-12-09T13:00:00.000Z"), {
      frequency: "weekly",
      executionTime: "12:00",
      timezone: "UTC",
      weeklyDay: 1,
    });

    assert.equal(slot?.instant.toISOString(), "2026-12-07T12:00:00.000Z");
  });

  it("generates readable 12-hour UTC names with a padded sequence", () => {
    assert.equal(
      buildBackupFileName(new Date("2026-12-09T13:02:03.456Z"), 42),
      "VortexERP - Backup - 2026-12-09 - 01-02-03-PM-UTC - 000042.vortexbak",
    );
  });
});

describe("backup control plane", () => {
  const env = {
    BACKUP_DATABASE_URL: "postgresql://backup:secret@supabase-db:5432/postgres",
    SUPABASE_URL: "http://api-gw:8000",
    SUPABASE_SECRET_KEY: "test-secret",
    BACKUP_WORK_DIR: "/var/lib/vortex-backups",
    BACKUP_DESTINATION: "filesystem",
    BACKUP_FREQUENCY: "daily",
    BACKUP_EXECUTION_TIME: "00:00",
    BACKUP_TIMEZONE: "Asia/Aden",
    BACKUP_RETENTION_COUNT: "all",
  } as NodeJS.ProcessEnv;

  it("reports whether the encryption key is explicit or derived", () => {
    assert.equal(readWorkerConfig(env).encryptionKeySource, "derived");
    assert.equal(
      readWorkerConfig({
        ...env,
        BACKUP_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 1).toString("base64"),
      }).encryptionKeySource,
      "explicit",
    );
  });

  it("keeps environment defaults when no settings row exists", () => {
    const merged = mergeDatabaseSettings(readWorkerConfig(env), null);
    assert.equal(merged.source, "environment");
    assert.equal(merged.scheduleEnabled, true);
    assert.equal(merged.config.destination, "filesystem");
  });

  it("applies valid UI settings and ignores invalid fields individually", () => {
    const merged = mergeDatabaseSettings(readWorkerConfig(env), {
      schedule_enabled: false,
      frequency: "weekly",
      execution_time: "25:99",
      timezone: "Not/A_Zone",
      weekly_day: 5,
      retention_count: 14,
      destination: "both",
    });
    assert.equal(merged.source, "database");
    assert.equal(merged.scheduleEnabled, false);
    assert.equal(merged.config.frequency, "weekly");
    assert.equal(merged.config.executionTime, "00:00");
    assert.equal(merged.config.timezone, "Asia/Aden");
    assert.equal(merged.config.weeklyDay, 5);
    assert.equal(merged.config.retentionCount, 14);
    assert.equal(merged.config.destination, "both");
  });

  it("treats a NULL retention as keep-all", () => {
    const base = readWorkerConfig({ ...env, BACKUP_RETENTION_COUNT: "7" });
    assert.equal(
      mergeDatabaseSettings(base, { retention_count: null }).config.retentionCount,
      "all",
    );
  });

  it("computes the next run in the configured timezone", () => {
    const next = getNextDueSlot(new Date("2026-12-09T22:00:00.000Z"), {
      frequency: "daily",
      executionTime: "03:00",
      timezone: "Asia/Aden",
      weeklyDay: 0,
    });
    assert.equal(next?.instant.toISOString(), "2026-12-10T00:00:00.000Z");

    const weekly = getNextDueSlot(new Date("2026-12-09T13:00:00.000Z"), {
      frequency: "weekly",
      executionTime: "12:00",
      timezone: "UTC",
      weeklyDay: 1,
    });
    assert.equal(weekly?.instant.toISOString(), "2026-12-14T12:00:00.000Z");
  });

  it("accepts only worker package names", () => {
    assert.equal(
      isBackupFileName("VortexERP - Backup - 2026-12-09 - 01-02-03-PM-UTC - 000042.vortexbak"),
      true,
    );
    assert.equal(isBackupFileName("../etc/passwd"), false);
    assert.equal(isBackupFileName("VortexERP_Backup_2026.vortexbak"), false);
  });
});
