import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeProtectionState,
  describeSchedule,
  formatBytes,
  packageDateFromName,
  packageSequence,
  settingsFromWorker,
  upcomingRuns,
  workerApplied,
  type BackupLogRow,
  type BackupSettingsRow,
  type BackupWorkerStatus,
} from "../control-plane";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const settings = { stale_after_hours: 36, alerts_enabled: true };

function status(patch: Partial<BackupWorkerStatus> = {}): BackupWorkerStatus {
  return {
    worker_version: "2",
    hostname: "backup-worker",
    started_at: "2026-12-10T00:00:00.000Z",
    checked_at: new Date(NOW - 5_000).toISOString(),
    running: false,
    current_job_id: null,
    phase: "idle",
    phase_started_at: null,
    settings_source: "database",
    effective_config: {},
    next_run_at: null,
    last_success_at: null,
    last_failure_at: null,
    last_error: null,
    package_count: 0,
    package_bytes: 0,
    disk_free_bytes: null,
    disk_total_bytes: null,
    pg_dump_version: "pg_dump (PostgreSQL) 17.2",
    encryption_key_source: "explicit",
    ...patch,
  };
}

function log(created: string, state: BackupLogRow["status"]): BackupLogRow {
  return {
    id: created,
    actor_id: null,
    actor_name: "Backup worker",
    action_type: "auto_scheduled",
    storage_type: "both",
    status: state,
    file_name: "VortexERP - Backup - 2026-12-10 - 01-02-03-PM-UTC - 000007.vortexbak",
    file_size_bytes: 1024,
    metadata: null,
    error_message: null,
    created_at: created,
  };
}

describe("protection state", () => {
  it("is setup before the worker ever connects", () => {
    assert.equal(
      computeProtectionState({ status: null, logs: [], settings, now: NOW }).level,
      "setup",
    );
  });

  it("is offline when the heartbeat is older than 90 seconds", () => {
    const state = computeProtectionState({
      status: status({ checked_at: new Date(NOW - 120_000).toISOString() }),
      logs: [log("2026-12-10T11:00:00.000Z", "success")],
      settings,
      now: NOW,
    });
    assert.equal(state.level, "offline");
    assert.equal(state.alert, true);
  });

  it("is protected after a recent success and does not alert", () => {
    const state = computeProtectionState({
      status: status(),
      logs: [log("2026-12-10T11:00:00.000Z", "success")],
      settings,
      now: NOW,
    });
    assert.equal(state.level, "protected");
    assert.equal(state.alert, false);
  });

  it("is stale past the threshold and failing when the latest run failed", () => {
    assert.equal(
      computeProtectionState({
        status: status(),
        logs: [log("2026-12-08T00:00:00.000Z", "success")],
        settings,
        now: NOW,
      }).level,
      "stale",
    );
    assert.equal(
      computeProtectionState({
        status: status(),
        logs: [
          log("2026-12-10T11:30:00.000Z", "failed"),
          log("2026-12-10T01:00:00.000Z", "success"),
        ],
        settings,
        now: NOW,
      }).level,
      "failing",
    );
  });

  it("is running while a backup phase is active", () => {
    assert.equal(
      computeProtectionState({
        status: status({ running: true, phase: "dumping_database" }),
        logs: [],
        settings,
        now: NOW,
      }).level,
      "running",
    );
  });
});

describe("schedule helpers", () => {
  it("lists upcoming runs in the configured timezone", () => {
    const runs = upcomingRuns(
      { frequency: "twice_daily", execution_time: "03:00", timezone: "Asia/Aden", weekly_day: 0 },
      new Date(NOW),
      3,
    );
    assert.deepEqual(
      runs.map((run) => run.toISOString()),
      ["2026-12-11T00:00:00.000Z", "2026-12-11T12:00:00.000Z", "2026-12-12T00:00:00.000Z"],
    );
  });

  it("describes the schedule in Arabic", () => {
    assert.equal(
      describeSchedule(
        { schedule_enabled: true, frequency: "daily", execution_time: "00:00", weekly_day: 0 },
        true,
      ),
      "يومياً الساعة 12:00 ص",
    );
  });

  it("detects when the worker applied the saved settings", () => {
    const saved: BackupSettingsRow = {
      ...settingsFromWorker(null),
      frequency: "weekly",
      weekly_day: 5,
    };
    const effective = {
      schedule_enabled: saved.schedule_enabled,
      frequency: saved.frequency,
      execution_time: saved.execution_time,
      timezone: saved.timezone,
      weekly_day: saved.weekly_day,
      retention_count: saved.retention_count,
      destination: saved.destination,
    };
    assert.equal(workerApplied(saved, status({ effective_config: effective })), true);
    assert.equal(
      workerApplied(saved, status({ effective_config: { ...effective, weekly_day: 1 } })),
      false,
    );
  });
});

describe("formatting", () => {
  it("parses package names", () => {
    const name = "VortexERP - Backup - 2026-12-09 - 01-02-03-PM-UTC - 000042.vortexbak";
    assert.equal(packageDateFromName(name)?.toISOString(), "2026-12-09T13:02:03.000Z");
    assert.equal(packageSequence(name), "000042");
  });

  it("formats sizes", () => {
    assert.equal(formatBytes(1536, false), "1.5 KB");
    assert.equal(formatBytes(0, false), "0 B");
  });
});
