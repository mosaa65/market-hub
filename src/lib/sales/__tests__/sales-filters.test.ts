import assert from "node:assert/strict";
import {
  computeSalesSummaryAndPartitions,
  countActiveToolbarFilters,
  filterAndSortSalesInvoices,
  getEffectiveSalesStatus,
  nextFiltersOnStatusTabChange,
  nextStatusTabOnFiltersChange,
  parseLocalDateEnd,
  parseLocalDateStart,
  resolveSalesDisplayStatus,
  sanitizePostgrestSearch,
  type SalesFilterableInvoice,
} from "../sales-filters";

// 1. resolveSalesDisplayStatus handles Postgres document status ('confirmed') + settlement math
assert.equal(
  resolveSalesDisplayStatus({
    status: "confirmed",
    payment_status: "unpaid",
    total: 200,
    paid: 200,
  }),
  "paid",
  "confirmed invoice with paid === total must resolve to paid even if payment_status column defaulted to unpaid",
);
assert.equal(
  resolveSalesDisplayStatus({
    status: "confirmed",
    payment_status: "unpaid",
    total: 200,
    paid: 50,
  }),
  "partial",
  "confirmed invoice with 0 < paid < total must resolve to partial",
);
assert.equal(
  resolveSalesDisplayStatus({ status: "confirmed", payment_status: "unpaid", total: 200, paid: 0 }),
  "unpaid",
  "confirmed invoice with paid === 0 must resolve to unpaid",
);
assert.equal(
  resolveSalesDisplayStatus({ status: "cancelled", payment_status: "paid", total: 200, paid: 200 }),
  "cancelled",
);
assert.equal(
  resolveSalesDisplayStatus({ status: "returned", payment_status: "paid", total: 200, paid: 200 }),
  "returned",
);
assert.equal(
  resolveSalesDisplayStatus({ status: "draft", payment_status: "unpaid", total: 200, paid: 0 }),
  "draft",
);

// 2. Local date boundaries avoid UTC off-by-one shifts
const start = parseLocalDateStart("2026-03-15");
const end = parseLocalDateEnd("2026-03-15");
assert.ok(start && end);
assert.equal(start.getFullYear(), 2026);
assert.equal(start.getMonth(), 2);
assert.equal(start.getDate(), 15);
assert.equal(start.getHours(), 0);
assert.equal(end.getHours(), 23);
assert.equal(end.getMinutes(), 59);
assert.equal(parseLocalDateStart("invalid"), null);

// 3. Search normalization & PostgREST injection stripping
assert.equal(sanitizePostgrestSearch("  INV-١٢٣,(drop) "), "INV-123 drop");
assert.equal(sanitizePostgrestSearch("٠٥٠%٩٩*"), "050 99");

// 4. computeSalesSummaryAndPartitions single-pass metrics & partitions
const cashId = "cust-cash-sys";
const creditId = "cust-ahmed";
const cashSet = new Set([cashId]);

const summary = computeSalesSummaryAndPartitions(
  [
    {
      id: "1",
      status: "confirmed",
      payment_status: "unpaid",
      total: 100,
      paid: 100,
      customer_id: cashId,
    },
    {
      id: "2",
      status: "confirmed",
      payment_status: "unpaid",
      total: 300,
      paid: 100,
      customer_id: creditId,
    },
    {
      id: "3",
      status: "confirmed",
      payment_status: "unpaid",
      total: 200,
      paid: 0,
      customer_id: creditId,
    },
    {
      id: "4",
      status: "cancelled",
      payment_status: "unpaid",
      total: 500,
      paid: 0,
      customer_id: creditId,
    },
    { id: "5", status: "returned", payment_status: "paid", total: 50, paid: 50, customer_id: null },
  ],
  cashSet,
);

assert.equal(summary.metrics.totalCount, 5);
assert.equal(summary.metrics.paidCount, 1);
assert.equal(summary.metrics.partialCount, 1);
assert.equal(summary.metrics.unpaidCount, 1);
assert.equal(summary.metrics.cancelledCount, 1);
assert.equal(summary.metrics.returnedCount, 1);
assert.equal(summary.metrics.cashCount, 2); // row 1 (is_system) + row 5 (null)
assert.equal(summary.metrics.totalRevenue, 650); // excludes cancelled (500)
assert.equal(summary.metrics.totalPaid, 250);
assert.equal(summary.metrics.totalPending, 400); // 200 (row 2) + 200 (row 3); excludes returned
assert.deepEqual(summary.paidIds, ["1"]);
assert.deepEqual(summary.partialIds, ["2"]);

// 5. Status tab <-> toolbar filter synchronization
assert.equal(getEffectiveSalesStatus("paid", undefined), "paid");
assert.equal(getEffectiveSalesStatus("paid", "partial"), "partial");
assert.equal(getEffectiveSalesStatus("cash", undefined), undefined);
assert.deepEqual(nextFiltersOnStatusTabChange({ status: "paid", warehouse_id: "w1" }), {
  warehouse_id: "w1",
});
assert.equal(nextStatusTabOnFiltersChange("paid", { status: "unpaid" }), "unpaid");
assert.equal(nextStatusTabOnFiltersChange("paid", { status: "returned" }), "returned");
assert.equal(nextStatusTabOnFiltersChange("paid", { status: "draft" }), "all");
assert.equal(nextStatusTabOnFiltersChange("cash", { warehouse_id: "w1" }), "cash");
assert.equal(nextStatusTabOnFiltersChange("paid", { warehouse_id: "w1" }), "all");
assert.equal(
  countActiveToolbarFilters({
    status: "paid",
    created_at: { from: "2026-03-01" },
    warehouse_id: "",
  }),
  2,
);

// 6. filterAndSortSalesInvoices end-to-end checks
const sampleInvoices: SalesFilterableInvoice[] = [
  {
    id: "a",
    invoice_number: "INV-001",
    status: "confirmed",
    payment_status: "unpaid",
    total: 500,
    paid: 500,
    payment_method: "cash",
    note: null,
    created_at: new Date(2026, 2, 10, 14, 0, 0).toISOString(),
    customer_id: cashId,
    warehouse_id: "w1",
    customers: { id: cashId, name: "عميل نقدي", phone: null, is_system: true },
  },
  {
    id: "b",
    invoice_number: "INV-002",
    status: "confirmed",
    payment_status: "unpaid",
    total: 800,
    paid: 200,
    payment_method: "cash",
    note: "[دفع مجزأ: نقد 100 + شبكة 100]",
    created_at: new Date(2026, 2, 11, 10, 30, 0).toISOString(),
    customer_id: creditId,
    warehouse_id: "w2",
    customers: { id: creditId, name: "أحمد علي", phone: "0501234567", is_system: false },
  },
  {
    id: "c",
    invoice_number: "INV-003",
    status: "confirmed",
    payment_status: "unpaid",
    total: 300,
    paid: 0,
    payment_method: "credit",
    note: null,
    created_at: new Date(2026, 2, 12, 9, 0, 0).toISOString(),
    customer_id: creditId,
    warehouse_id: "w1",
    customers: { id: creditId, name: "أحمد علي", phone: "0501234567", is_system: false },
  },
];

assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "partial",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["b"],
);

assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "cash",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: null,
    cashCustomerIds: cashSet,
  }).map((r) => r.id),
  ["a"],
);

// Split payment filter catches split note and excludes it from 'cash'
assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "all",
    filters: { payment_method: "split" },
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["b"],
);
assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "all",
    filters: { payment_method: "cash" },
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["a"],
);

// Arabic-Indic digit search & local date range
assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "all",
    filters: { created_at: { from: "2026-03-11", to: "2026-03-11" } },
    search: "٠٥٠١٢٣",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["b"],
);

// Header sort takes precedence over sortKey preset
assert.deepEqual(
  filterAndSortSalesInvoices(sampleInvoices, {
    statusTab: "all",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: { key: "total", direction: "asc" },
  }).map((r) => r.id),
  ["c", "a", "b"],
);

// 7. Partial return vs partial payment separation
const mixedReturnInvoices: SalesFilterableInvoice[] = [
  {
    id: "pr-unpaid",
    invoice_number: "INV-PR1",
    status: "confirmed",
    payment_status: "partial",
    total: 500,
    paid: 200, // debt reduction from return of 200 (0 cash paid)
    payment_method: "credit",
    note: null,
    created_at: new Date(2026, 2, 13, 10, 0, 0).toISOString(),
    customer_id: creditId,
    warehouse_id: "w1",
    sales_returns: [{ id: "ret-1", total: 200 }],
  },
  {
    id: "pr-partial",
    invoice_number: "INV-PR2",
    status: "confirmed",
    payment_status: "partial",
    total: 500,
    paid: 350, // 150 cash paid + 200 return
    payment_method: "cash",
    note: null,
    created_at: new Date(2026, 2, 13, 11, 0, 0).toISOString(),
    customer_id: creditId,
    warehouse_id: "w1",
    sales_returns: [{ id: "ret-2", total: 200 }],
  },
  {
    id: "full-ret",
    invoice_number: "INV-FR1",
    status: "returned",
    payment_status: "paid",
    total: 400,
    paid: 400,
    payment_method: "cash",
    note: null,
    created_at: new Date(2026, 2, 13, 12, 0, 0).toISOString(),
    customer_id: creditId,
    warehouse_id: "w1",
    sales_returns: [{ id: "ret-3", total: 400 }],
  },
];

const mixedSummary = computeSalesSummaryAndPartitions(mixedReturnInvoices, cashSet);
assert.equal(mixedSummary.metrics.partialReturnCount, 2);
assert.equal(mixedSummary.metrics.returnedCount, 1);
assert.equal(mixedSummary.metrics.unpaidCount, 1);
assert.equal(mixedSummary.metrics.partialCount, 1);
assert.deepEqual(mixedSummary.partialReturnIds, ["pr-unpaid", "pr-partial"]);
assert.deepEqual(mixedSummary.returnedIds, ["full-ret"]);
assert.deepEqual(mixedSummary.unpaidIds, ["pr-unpaid"]);
assert.deepEqual(mixedSummary.partialIds, ["pr-partial"]);

// 'partial_return' filter is independent and does not get mixed into 'partial' payment filter
assert.deepEqual(
  filterAndSortSalesInvoices(mixedReturnInvoices, {
    statusTab: "partial_return",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["pr-partial", "pr-unpaid"],
);
assert.deepEqual(
  filterAndSortSalesInvoices(mixedReturnInvoices, {
    statusTab: "partial",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["pr-partial"],
);
assert.deepEqual(
  filterAndSortSalesInvoices(mixedReturnInvoices, {
    statusTab: "returned",
    filters: {},
    search: "",
    sortKey: "date_desc",
    sort: null,
  }).map((r) => r.id),
  ["full-ret"],
);
assert.equal(getEffectiveSalesStatus("partial_return", undefined), "partial_return");
assert.equal(getEffectiveSalesStatus("returned", undefined), "returned");
assert.equal(nextStatusTabOnFiltersChange("all", { status: "partial_return" }), "partial_return");
assert.equal(nextStatusTabOnFiltersChange("all", { status: "returned" }), "returned");

console.log("sales-filters.test.ts: all assertions passed");

// Walk-in names on cash-party invoices are searchable, both in the list and alongside the cash party.
{
  const base = {
    status: "confirmed",
    payment_status: "paid",
    total: 100,
    paid: 100,
    payment_method: "cash",
    note: null,
    created_at: "2026-03-15T10:00:00.000Z",
    warehouse_id: null,
  };
  const walkInRows: SalesFilterableInvoice[] = [
    {
      ...base,
      id: "w1",
      invoice_number: "INV-901",
      customer_id: "cash",
      walk_in_name: "أبو سالم",
      customers: { id: "cash", name: "عميل نقدي", is_system: true },
    },
    {
      ...base,
      id: "r1",
      invoice_number: "INV-902",
      customer_id: "c1",
      // A registered customer never shows a stale walk-in name.
      walk_in_name: "أبو سالم",
      customers: { id: "c1", name: "محمد", is_system: false },
    },
  ];
  const opts = { statusTab: "all" as const, filters: {}, sortKey: "created_at", sort: null };
  assert.deepEqual(
    filterAndSortSalesInvoices(walkInRows, { ...opts, search: "سالم" }).map((r) => r.id),
    ["w1"],
  );
  assert.deepEqual(
    filterAndSortSalesInvoices(walkInRows, { ...opts, search: "عميل نقدي" }).map((r) => r.id),
    ["w1"],
  );
}
console.log("walk-in search assertions passed");
