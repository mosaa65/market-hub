import assert from "node:assert/strict";
import test from "node:test";
import {
  type StorageLike,
  alertStateStorageKey,
  computeAlertStateCounts,
  emptyAlertState,
  getAlertSnoozeUntil,
  isAlertRead,
  isAlertSnoozed,
  loadAlertState,
  markAlertRead,
  markAlertUnread,
  markAllAlertsRead,
  matchesAlertVisibilityView,
  saveAlertState,
  snoozeAlert,
  unsnoozeAlert,
} from "../alert-state";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test("marks alerts read, unread, and bulk read cleanly", () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  let state = emptyAlertState();
  state = markAlertRead(state, "a", now);
  assert.equal(isAlertRead(state, "a"), true);
  assert.equal(isAlertRead(state, "b"), false);

  state = markAllAlertsRead(state, ["a", "b", "c"], now + 1000);
  assert.equal(isAlertRead(state, "b"), true);
  assert.equal(isAlertRead(state, "c"), true);
  // Existing timestamp preserved
  assert.equal(state.readAt.a, new Date(now).toISOString());

  state = markAlertUnread(state, "b");
  assert.equal(isAlertRead(state, "b"), false);
});

test("snoozes alerts for 24h, 3d, 7d and expires automatically", () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  let state = emptyAlertState();
  state = snoozeAlert(state, "s1", "24h", now);
  state = snoozeAlert(state, "s3", "3d", now);
  state = snoozeAlert(state, "s7", "7d", now);

  assert.equal(isAlertSnoozed(state, "s1", now + 23 * 3600_000), true);
  assert.equal(isAlertSnoozed(state, "s1", now + 25 * 3600_000), false);
  assert.equal(getAlertSnoozeUntil(state, "s3", now), "2027-01-01T12:00:00.000Z");
  assert.equal(getAlertSnoozeUntil(state, "s7", now), "2027-01-05T12:00:00.000Z");

  state = unsnoozeAlert(state, "s3");
  assert.equal(isAlertSnoozed(state, "s3", now), false);
});

test("filters visibility views and computes read/snoozed counts", () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  let state = emptyAlertState();
  state = markAlertRead(state, "read-1", now);
  state = snoozeAlert(state, "snoozed-1", "24h", now);
  const ids = ["unread-1", "read-1", "snoozed-1"];

  assert.deepEqual(
    ids.filter((id) => matchesAlertVisibilityView(id, state, "active", now)),
    ["unread-1", "read-1"],
  );
  assert.deepEqual(
    ids.filter((id) => matchesAlertVisibilityView(id, state, "unread", now)),
    ["unread-1"],
  );
  assert.deepEqual(
    ids.filter((id) => matchesAlertVisibilityView(id, state, "snoozed", now)),
    ["snoozed-1"],
  );
  assert.deepEqual(computeAlertStateCounts(ids, state, now), {
    active: 2,
    unread: 1,
    snoozed: 1,
    read: 1,
  });
});

test("persists per-user state and prunes expired snoozes on load", () => {
  const storage = memoryStorage();
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  let state = emptyAlertState();
  state = markAlertRead(state, "a", now);
  state = snoozeAlert(state, "expired", "24h", now - 48 * 3600_000);
  state = snoozeAlert(state, "future", "3d", now);

  assert.equal(alertStateStorageKey("u1"), "vortex.notifications.state.v1:u1");
  saveAlertState(storage, "u1", state);

  const loadedU1 = loadAlertState(storage, "u1", now);
  assert.equal(isAlertRead(loadedU1, "a"), true);
  assert.equal("expired" in loadedU1.snoozedUntil, false);
  assert.equal(isAlertSnoozed(loadedU1, "future", now), true);

  const loadedU2 = loadAlertState(storage, "u2", now);
  assert.deepEqual(loadedU2, emptyAlertState());
});
