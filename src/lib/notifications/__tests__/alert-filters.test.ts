import test from "node:test";
import assert from "node:assert/strict";
import {
  computeAlertCounts,
  matchesAlertPeriod,
  matchesAlertSearch,
  matchesAlertTab,
  normalizeAlertDay,
  type FilterableAlert,
} from "../alert-filters";

const alerts: FilterableAlert[] = [
  { id: "1", kind: "out", severity: "danger", title: "دقيق أبيض", sub: "نفد المخزون", date: "2026-12-29" },
  { id: "2", kind: "low", severity: "warn", title: "سكر", sub: "حد أمان", date: "2026-12-20" },
  { id: "3", kind: "debt_c", severity: "info", title: "أحمد", sub: "ذمة عميل", date: "2026-12-10", overLimit: false },
  { id: "4", kind: "backup_due", severity: "warn", title: "نسخ احتياطي", sub: "متأخر" },
];

test("normalizes bare YYYY-MM-DD without timezone shift", () => {
  const localDay = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  assert.equal(normalizeAlertDay("2026-12-29", localDay), "2026-12-29");
  assert.equal(normalizeAlertDay(null, localDay), undefined);
  assert.equal(normalizeAlertDay("not-a-date", localDay), undefined);
});

test("period filter strictly filters alerts and does not let undated alerts bypass", () => {
  assert.equal(
    alerts.filter((a) => matchesAlertPeriod(a, { from: "", to: "" })).length,
    4,
  );
  assert.deepEqual(
    alerts.filter((a) => matchesAlertPeriod(a, { from: "2026-12-25", to: "2026-12-29" })).map((a) => a.id),
    ["1"],
  );
  assert.deepEqual(
    alerts.filter((a) => matchesAlertPeriod(a, { from: "2026-12-01", to: "2026-12-20" })).map((a) => a.id),
    ["2", "3"],
  );
  assert.deepEqual(
    alerts.filter((a) => matchesAlertPeriod(a, { from: "2026-11-01", to: "2026-11-30" })),
    [],
  );
});

test("counts reflect period-scoped alerts accurately", () => {
  const scoped = alerts.filter((a) =>
    matchesAlertPeriod(a, { from: "2026-12-15", to: "2026-12-29" }),
  );
  const counts = computeAlertCounts(scoped);
  assert.deepEqual(counts, { total: 2, danger: 1, stock: 2, finance: 0, backup: 0 });
  assert.equal(scoped.filter((a) => matchesAlertTab(a, "stock")).length, 2);
  assert.equal(scoped.filter((a) => matchesAlertSearch(a, "دقيق")).length, 1);
});
