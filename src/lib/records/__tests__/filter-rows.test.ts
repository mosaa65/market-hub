import assert from "node:assert/strict";
import {
  applyFilterAndSort,
  prepareRows,
  withinDateRange,
  type PreparedRow,
  type SortSpec,
} from "../filter-rows";

interface Row {
  id: string;
  name: string;
  amount: number;
  created_at: string;
  is_active: boolean;
}

const rows: Row[] = [
  {
    id: "a",
    name: "Alpha",
    amount: 300,
    created_at: "2026-03-10T10:00:00.000Z",
    is_active: true,
  },
  {
    id: "b",
    name: "Beta",
    amount: 100,
    created_at: "2026-03-11T10:00:00.000Z",
    is_active: false,
  },
  {
    id: "c",
    name: "Gamma",
    amount: 200,
    created_at: "2026-03-12T10:00:00.000Z",
    is_active: true,
  },
];

const prepare = (input: Row[]): PreparedRow<Row>[] =>
  prepareRows(input, {
    searchFields: (r) => [r.name, r.id],
    numbers: (r) => ({ amount: r.amount }),
    keys: (r) => ({ name: r.name.toLowerCase() }),
    dateField: (r) => r.created_at,
  });

const preparedA = prepare(rows);
const preparedB = prepare(rows);

// 1. prepareRows is pure and stable in shape.
assert.deepEqual(preparedA, preparedB);
assert.equal(preparedA.length, 3);
assert.equal(preparedA[0].numbers.amount, 300);
assert.equal(preparedA[0].keys.name, "alpha");
assert.ok(preparedA[0].haystack.includes("alpha"));
assert.ok(preparedA[0].haystack.includes("a"));

// 2. No filter and no sort returns the same order.
assert.deepEqual(
  applyFilterAndSort(preparedA, { comparators: {}, sort: null }).map((r) => r.id),
  ["a", "b", "c"],
);

// 3. Search is a lower-cased substring and does not need recomputation.
assert.deepEqual(
  applyFilterAndSort(preparedA, { query: "bet", comparators: {}, sort: null }).map((r) => r.id),
  ["b"],
);

// 4. Numeric sort ascending/descending.
const byAmount: SortSpec = { key: "amount", direction: "asc" };
const comparators = {
  amount: (x: PreparedRow<Row>, y: PreparedRow<Row>) => x.numbers.amount - y.numbers.amount,
  name: (x: PreparedRow<Row>, y: PreparedRow<Row>) => x.keys.name.localeCompare(y.keys.name),
};

assert.deepEqual(
  applyFilterAndSort(preparedA, { comparators, sort: byAmount }).map((r) => r.id),
  ["b", "c", "a"],
);
assert.deepEqual(
  applyFilterAndSort(preparedA, {
    comparators,
    sort: { key: "amount", direction: "desc" },
  }).map((r) => r.id),
  ["a", "c", "b"],
);

// 5. Unknown sort key falls back to the fallback comparator (default order).
assert.deepEqual(
  applyFilterAndSort(preparedA, {
    comparators,
    sort: { key: "missing", direction: "asc" },
    fallback: (x, y) => y.timeMs - x.timeMs,
  }).map((r) => r.id),
  ["c", "b", "a"],
);

// 6. Predicate + search + date range combine in one pass.
assert.deepEqual(
  applyFilterAndSort(preparedA, {
    query: "a",
    predicate: (p) => p.row.is_active,
    dateRange: { from: "2026-03-10", to: "2026-03-11" },
    comparators,
    sort: { key: "name", direction: "asc" },
  }).map((r) => r.id),
  ["a"],
);

// 7. Date range is inclusive for the local day (calendar days, never UTC).
const localDay = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min, 0, 0).getTime();
assert.equal(withinDateRange(localDay(2026, 3, 11, 23, 59), { to: "2026-03-11" }), true);
assert.equal(withinDateRange(localDay(2026, 3, 12, 0, 0), { to: "2026-03-11" }), false);
assert.equal(withinDateRange(localDay(2026, 3, 10, 0, 0), { from: "2026-03-10" }), true);
assert.equal(withinDateRange(localDay(2026, 3, 9, 23, 59), { from: "2026-03-10" }), false);
assert.equal(
  withinDateRange(localDay(2026, 3, 10), { from: "2026-03-10", to: "2026-03-11" }),
  true,
);
assert.equal(withinDateRange(123, null), true);

// 8. An unparsable date never survives an active date filter.
const brokenPrepared = prepareRows<Row & { created_at: string }>(
  [{ ...rows[0], id: "z", created_at: "not-a-date" }],
  { searchFields: (r) => [r.name], dateField: (r) => r.created_at },
);
assert.deepEqual(
  applyFilterAndSort(brokenPrepared, {
    dateRange: { from: "2026-01-01" },
    comparators: {},
    sort: null,
  }),
  [],
);

// 9. Empty input is handled without throwing.
assert.deepEqual(applyFilterAndSort([], { comparators, sort: byAmount }), []);

console.log("filter-rows.test.ts: all assertions passed");
