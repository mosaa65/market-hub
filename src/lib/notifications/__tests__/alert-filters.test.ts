import assert from "node:assert/strict";
import test from "node:test";
import {
  type FilterableAlert,
  computeAlertCounts,
  matchesAlertLimit,
  matchesAlertPeriod,
  matchesAlertSearch,
  matchesAlertTab,
  normalizeAlertDay,
} from "../alert-filters";

const sampleAlerts: FilterableAlert[] = [
  {
    id: "1",
    kind: "out",
    severity: "danger",
    title: "دقيق أبيض",
    sub: "نفد المخزون",
    date: "2026-12-20",
  },
  {
    id: "2",
    kind: "expiry",
    severity: "warn",
    title: "دفعة B-12",
    sub: "قريبة الانتهاء",
    date: "2026-12-25",
  },
  {
    id: "3",
    kind: "cash_variance",
    severity: "danger",
    title: "صندوق رئيسي",
    sub: "عجز نقدي",
    date: "2026-12-27",
  },
  {
    id: "4",
    kind: "invoice_audit",
    severity: "warn",
    title: "تعديل فاتورة",
    sub: "INV-102",
    date: "2026-12-28",
  },
  { id: "5", kind: "backup_due", severity: "warn", title: "نسخ احتياطي", sub: "متأخر" },
];

const fakeLocalDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("normalizes bare YYYY-MM-DD without timezone shift", () => {
  assert.equal(normalizeAlertDay("2026-12-29", fakeLocalDay), "2026-12-29");
  assert.equal(normalizeAlertDay(null, fakeLocalDay), undefined);
  assert.equal(normalizeAlertDay("not-a-date", fakeLocalDay), undefined);
});

test("period filter strictly filters alerts and does not let undated alerts bypass", () => {
  const period = { from: "2026-12-21", to: "2026-12-28" };
  const kept = sampleAlerts.filter((a) => matchesAlertPeriod(a, period)).map((a) => a.id);
  assert.deepEqual(kept, ["2", "3", "4"]);
});

test("counts and tabs include expiry, cash, and invoice audit alerts accurately", () => {
  const counts = computeAlertCounts(sampleAlerts);
  assert.deepEqual(counts, {
    total: 5,
    danger: 2,
    stock: 2,
    finance: 1,
    audit: 1,
    backup: 1,
  });

  assert.deepEqual(
    sampleAlerts.filter((a) => matchesAlertTab(a, "stock")).map((a) => a.id),
    ["1", "2"],
  );
  assert.deepEqual(
    sampleAlerts.filter((a) => matchesAlertTab(a, "finance")).map((a) => a.id),
    ["3"],
  );
  assert.deepEqual(
    sampleAlerts.filter((a) => matchesAlertTab(a, "audit")).map((a) => a.id),
    ["4"],
  );
  assert.equal(matchesAlertLimit(sampleAlerts[1], "expiring"), true);
  assert.equal(matchesAlertLimit(sampleAlerts[2], "cash_alert"), true);
  assert.equal(matchesAlertLimit(sampleAlerts[3], "invoice_audit"), true);
  assert.equal(matchesAlertSearch(sampleAlerts[3], "INV-102"), true);
});
