import assert from "node:assert/strict";
import test from "node:test";
import {
  type SortableAlert,
  buildAlertExportPayload,
  extractAlertNumericValue,
  formatLastCheckedLabel,
  sortAlerts,
} from "../alert-sort-export";

const items: SortableAlert[] = [
  { id: "a", kind: "debt_s", severity: "warn", title: "مورد ب", sub: "ذمة", meta: "1,500 ر.ي", date: "2026-12-20" },
  { id: "b", kind: "out", severity: "danger", title: "دقيق أ", sub: "نفاد", date: "2026-12-25" },
  { id: "c", kind: "debt_c", severity: "info", title: "عميل ج", sub: "ذمة", balanceAmount: 9000, meta: "9,000 ر.ي", date: "2026-12-28" },
  { id: "d", kind: "cash_variance", severity: "danger", title: "صندوق رئيسي", sub: "عجز", meta: "-٥٠٠.٥٠ YER" },
];

test("extracts numeric values from explicit fields and localized meta strings", () => {
  assert.equal(extractAlertNumericValue(items[0]), 1500);
  assert.equal(extractAlertNumericValue(items[1]), 0);
  assert.equal(extractAlertNumericValue(items[2]), 9000);
  assert.equal(extractAlertNumericValue(items[3]), 500.5);
});

test("sorts alerts deterministically by severity, date, amount, and title without mutating input", () => {
  assert.deepEqual(
    sortAlerts(items, "severity_desc").map((i) => i.id),
    ["b", "d", "a", "c"],
  );
  assert.deepEqual(
    sortAlerts(items, "date_desc").map((i) => i.id),
    ["c", "b", "a", "d"],
  );
  assert.deepEqual(
    sortAlerts(items, "date_asc").map((i) => i.id),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(
    sortAlerts(items, "amount_desc").map((i) => i.id),
    ["c", "a", "d", "b"],
  );
  assert.deepEqual(items.map((i) => i.id), ["a", "b", "c", "d"]);
});

test("builds export payload columns and rows for CSV/HTML export", () => {
  const payload = buildAlertExportPayload(items.slice(0, 2), {
    isAr: true,
    getKindLabel: (k) => (k === "debt_s" ? "ذمم موردين" : "نفاد مخزون"),
    getSeverityLabel: (s) => (s === "danger" ? "حرج" : "تحذير"),
    getStatusLabel: (id) => (id === "a" ? "مقروء" : "جديد"),
  });
  assert.equal(payload.columns.length, 7);
  assert.equal(payload.rows.length, 2);
  assert.equal(payload.rows[0].title, "مورد ب");
  assert.equal(payload.rows[0].status, "مقروء");
  assert.equal(payload.rows[1].severity, "حرج");
});

test("formats last checked timestamp cleanly", () => {
  const ts = new Date(2026, 11, 31, 9, 5).getTime();
  assert.equal(formatLastCheckedLabel(ts, true), "آخر فحص: 09:05");
  assert.equal(formatLastCheckedLabel(ts, false), "Last check: 09:05");
  assert.equal(formatLastCheckedLabel(0, true), "");
});
