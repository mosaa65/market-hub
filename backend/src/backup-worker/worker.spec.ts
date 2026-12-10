import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { buildBackupFileName, getMostRecentDueSlot, readWorkerConfig } from "./worker";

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
