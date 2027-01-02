import assert from "node:assert/strict";
import test from "node:test";
import type { StorageLike } from "../alert-state";
import {
  alertCategoryForKind,
  alertPreferencesStorageKey,
  clampAlertThresholds,
  defaultPreferencesForRoles,
  loadAlertPreferences,
  matchesAlertPreferences,
  saveAlertPreferences,
} from "../alert-preferences";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test("derives sensible default categories per role and unions multiple roles", () => {
  const warehouse = defaultPreferencesForRoles(["warehouse"], 45);
  assert.equal(warehouse.enabledCategories.stock, true);
  assert.equal(warehouse.enabledCategories.expiry, true);
  assert.equal(warehouse.enabledCategories.stagnant, true);
  assert.equal(warehouse.enabledCategories.cash, false);
  assert.equal(warehouse.enabledCategories.audit, false);
  assert.equal(warehouse.batchWarningDays, 45);

  const accountant = defaultPreferencesForRoles(["accountant"]);
  assert.equal(accountant.enabledCategories.debts, true);
  assert.equal(accountant.enabledCategories.cash, true);
  assert.equal(accountant.enabledCategories.audit, true);
  assert.equal(accountant.enabledCategories.stock, false);

  const combo = defaultPreferencesForRoles(["warehouse", "cashier"]);
  assert.equal(combo.enabledCategories.stock, true);
  assert.equal(combo.enabledCategories.cash, true);
  assert.equal(combo.enabledCategories.debts, true);
  assert.equal(combo.enabledCategories.audit, false);

  const owner = defaultPreferencesForRoles(["owner"]);
  assert.equal(owner.enabledCategories.stock, true);
  assert.equal(owner.enabledCategories.audit, true);
  assert.equal(owner.enabledCategories.backup, true);
});

test("clamps numeric thresholds safely", () => {
  assert.deepEqual(
    clampAlertThresholds({ batchWarningDays: 0, stagnantDays: 999, cashLowThreshold: -50 }),
    { batchWarningDays: 1, stagnantDays: 365, cashLowThreshold: 0 },
  );
  assert.deepEqual(
    clampAlertThresholds({ batchWarningDays: 14.6, stagnantDays: 2, cashLowThreshold: 250.456 }),
    { batchWarningDays: 15, stagnantDays: 7, cashLowThreshold: 250.46 },
  );
});

test("filters alerts according to enabled categories and critical-only toggle", () => {
  const prefs = defaultPreferencesForRoles(["accountant"]);
  assert.equal(alertCategoryForKind("cash_variance"), "cash");
  assert.equal(matchesAlertPreferences({ kind: "cash_variance", severity: "danger" }, prefs), true);
  assert.equal(matchesAlertPreferences({ kind: "debt_s", severity: "warn" }, prefs), true);
  assert.equal(matchesAlertPreferences({ kind: "out", severity: "danger" }, prefs), false);

  const criticalOnly = { ...prefs, onlyCritical: true };
  assert.equal(matchesAlertPreferences({ kind: "debt_s", severity: "warn" }, criticalOnly), false);
  assert.equal(
    matchesAlertPreferences({ kind: "cash_variance", severity: "danger" }, criticalOnly),
    true,
  );
});

test("persists preferences per user with fallback to role defaults", () => {
  const storage = memoryStorage();
  assert.equal(alertPreferencesStorageKey("u-1"), "vortex.notifications.prefs.v1:u-1");

  const defaults = loadAlertPreferences(storage, "u-1", ["warehouse"], 21);
  assert.equal(defaults.batchWarningDays, 21);
  assert.equal(defaults.enabledCategories.cash, false);

  saveAlertPreferences(storage, "u-1", {
    ...defaults,
    enabledCategories: { ...defaults.enabledCategories, cash: true },
    stagnantDays: 90,
    cashLowThreshold: 1200,
    onlyCritical: true,
  });

  const reloaded = loadAlertPreferences(storage, "u-1", ["warehouse"], 21);
  assert.equal(reloaded.enabledCategories.cash, true);
  assert.equal(reloaded.stagnantDays, 90);
  assert.equal(reloaded.cashLowThreshold, 1200);
  assert.equal(reloaded.onlyCritical, true);

  const otherUser = loadAlertPreferences(storage, "u-2", ["warehouse"], 21);
  assert.equal(otherUser.enabledCategories.cash, false);
  assert.equal(otherUser.onlyCritical, false);
});
