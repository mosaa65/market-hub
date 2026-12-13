import assert from "node:assert/strict";
import { resolveInvoiceStatusBreakdown } from "@/lib/invoices/invoice-status";
import {
  filterAndSortReturns,
  prepareReturns,
  type ReturnRegisterRowBase,
} from "@/lib/invoices/return-register-helpers";

interface Row extends ReturnRegisterRowBase {
  customer_id: string | null;
  invoice_number: string | null;
  customer_name: string | null;
}

const invoice = {
  id: "inv-1",
  invoice_number: "INV-۱",
  status: "confirmed",
  payment_status: "unpaid",
  total: 500,
  paid: 0,
};

const rows: Row[] = [
  {
    id: "r1",
    invoice_id: "inv-1",
    return_number: "RET-001",
    note: null,
    created_at: "2026-03-10T10:00:00.000Z",
    refund_method: "cash",
    total: 200,
    warehouse_id: "w1",
    customer_id: "c1",
    invoice_number: "INV-１",
    customer_name: "أحمد",
  },
  {
    id: "r2",
    invoice_id: null,
    return_number: "RET-002",
    note: "ملاحظة خاصة",
    created_at: "2026-03-11T10:00:00.000Z",
    refund_method: "credit",
    total: 50,
    warehouse_id: "w2",
    customer_id: null,
    invoice_number: null,
    customer_name: null,
  },
  {
    id: "r3",
    invoice_id: "inv-1",
    return_number: "RET-003",
    note: null,
    created_at: "2026-03-12T10:00:00.000Z",
    refund_method: "cash",
    total: 300,
    warehouse_id: "w1",
    customer_id: "c2",
    invoice_number: "INV-１",
    customer_name: "سارة",
  },
];

const prepared = prepareReturns(rows, {
  breakdownOf: (r) =>
    r.invoice_id
      ? resolveInvoiceStatusBreakdown({
          status: invoice.status,
          payment_status: invoice.payment_status,
          total: invoice.total,
          paid: invoice.paid,
          returns: rows
            .filter((x) => x.invoice_id === r.invoice_id)
            .map((x) => ({ id: x.id, total: x.total ?? 0 })),
        })
      : null,
  partyId: (r) => r.customer_id,
  searchExtras: (r) => [r.invoice_number, r.customer_name],
});

const base = { partyFilterKey: "customer_id", sortKey: "date_desc", sort: null } as const;

// 1. Prepared rows carry the resolved status (never "standalone" when linked).
assert.equal(prepared[1].documentStatus, "standalone");
assert.equal(prepared[1].paymentStatus, "standalone");
assert.equal(prepared[0].documentStatus, "partial_return");
assert.equal(prepared[2].documentStatus, "partial_return");

// 2. No criteria keeps the default date-desc order.
assert.deepEqual(
  filterAndSortReturns(prepared, { ...base, filters: {}, search: "" }).map((r) => r.id),
  ["r3", "r2", "r1"],
);

// 3. Search matches party name and note.
assert.deepEqual(
  filterAndSortReturns(prepared, { ...base, filters: {}, search: "أحمد" }).map((r) => r.id),
  ["r1"],
);
assert.deepEqual(
  filterAndSortReturns(prepared, { ...base, filters: {}, search: "خاصة" }).map((r) => r.id),
  ["r2"],
);

// 4. Arabic-Indic digits in the query find ASCII digits in the data.
assert.deepEqual(
  filterAndSortReturns(prepared, { ...base, filters: {}, search: "٠٠٢" }).map((r) => r.id),
  ["r2"],
);

// 5. Status filter — linked partial returns only.
assert.deepEqual(
  filterAndSortReturns(prepared, {
    ...base,
    filters: { document_status: "partial_return" },
    search: "",
  }).map((r) => r.id),
  ["r3", "r1"],
);

// 6. Standalone filter — rows without a source invoice.
assert.deepEqual(
  filterAndSortReturns(prepared, {
    ...base,
    filters: { document_status: "standalone" },
    search: "",
  }).map((r) => r.id),
  ["r2"],
);

// 7. Party + warehouse + refund method combine.
assert.deepEqual(
  filterAndSortReturns(prepared, {
    ...base,
    filters: { customer_id: "c1", warehouse_id: "w1", refund_method: "cash" },
    search: "",
  }).map((r) => r.id),
  ["r1"],
);

// 8. Date range is inclusive of the local day.
const localDay = (d: number, h = 12) => new Date(2026, 2, d, h, 0, 0, 0).toISOString();
const ranged = prepareReturns([{ ...rows[0], created_at: localDay(11) }], {
  breakdownOf: () => null,
  partyId: () => null,
});
assert.equal(
  filterAndSortReturns(ranged, {
    ...base,
    filters: { created_at: { from: "2026-03-11", to: "2026-03-11" } },
    search: "",
  }).length,
  1,
);
assert.equal(
  filterAndSortReturns(ranged, {
    ...base,
    filters: { created_at: { to: "2026-03-10" } },
    search: "",
  }).length,
  0,
);

// 9. Header sort wins over the preset.
assert.deepEqual(
  filterAndSortReturns(prepared, {
    ...base,
    filters: {},
    search: "",
    sort: { key: "total", direction: "asc" },
  }).map((r) => r.id),
  ["r2", "r1", "r3"],
);

console.log("return-register-filters.test.ts: all assertions passed");
