import test from "node:test";
import assert from "node:assert/strict";
import {
  customerCollectionStatus,
  enrichCustomerSalesRows,
  filterCustomerSalesRows,
  hasCustomerPostFilter,
  recomputeCustomerSalesMetrics,
} from "../customer-sales";

const sampleRows = [
  {
    id: "c1",
    customer_name: "أحمد محمد",
    invoice_count: 4,
    gross_sales: 1000,
    discounts: 50,
    net_sales: 950,
    sales_returns: 150,
    net_after_returns: 800,
    tax: 0,
    total_with_tax: 800,
    invoices_total: 800,
    paid_amount: 800,
    remaining_amount: 0,
    quantity: 10,
    returned_quantity: 2,
    total_cost: 500,
    gross_margin: 300,
    uncosted_lines: 0,
    uncosted_net_sales: 0,
  },
  {
    id: "c2",
    customer_name: "شركة النور",
    invoice_count: 2,
    gross_sales: 200,
    discounts: 0,
    net_sales: 200,
    sales_returns: 0,
    net_after_returns: 200,
    tax: 0,
    total_with_tax: 200,
    invoices_total: 200,
    paid_amount: 50,
    remaining_amount: 150,
    quantity: 2,
    returned_quantity: 0,
    total_cost: 120,
    gross_margin: 80,
    uncosted_lines: 0,
    uncosted_net_sales: 0,
  },
  {
    id: "walk-in",
    customer_name: "عميل نقدي",
    invoice_count: 1,
    gross_sales: 100,
    discounts: 0,
    net_sales: 100,
    sales_returns: 0,
    net_after_returns: 100,
    tax: 0,
    total_with_tax: 100,
    invoices_total: 100,
    paid_amount: 0,
    remaining_amount: 100,
    quantity: 1,
    returned_quantity: 0,
    total_cost: 60,
    gross_margin: 40,
    uncosted_lines: 0,
    uncosted_net_sales: 0,
  },
];

const info = new Map([
  ["c1", { phone: "777111222" }],
  ["c2", { phone: "771333444" }],
]);

test("computes customer collection status accurately", () => {
  assert.equal(customerCollectionStatus(0, 0, 0), "no_balance");
  assert.equal(customerCollectionStatus(500, 500, 0), "settled");
  assert.equal(customerCollectionStatus(500, 200, 300), "partial");
  assert.equal(customerCollectionStatus(500, 0, 500), "unpaid");
});

test("enriches customer rows with phone, sales share, and collection status", () => {
  const enriched = enrichCustomerSalesRows(sampleRows, info);
  assert.equal(enriched[0].phone, "777111222");
  assert.equal(enriched[0].sales_share, 72.73);
  assert.equal(enriched[0].collection_status, "settled");
  assert.equal(enriched[1].sales_share, 18.18);
  assert.equal(enriched[1].collection_status, "partial");
  assert.equal(enriched[2].phone, null);
  assert.equal(enriched[2].collection_status, "unpaid");
});

test("filters by collection status, walk-in exclusion, min net sales, and phone search", () => {
  const enriched = enrichCustomerSalesRows(sampleRows, info);
  assert.equal(hasCustomerPostFilter({}), false);
  assert.equal(hasCustomerPostFilter({ collectionStatus: "all" }), false);
  assert.equal(hasCustomerPostFilter({ excludeWalkIn: true }), true);

  assert.deepEqual(
    filterCustomerSalesRows(enriched, { collectionStatus: "has_remaining" }).map((r) => r.id),
    ["c2", "walk-in"],
  );
  assert.deepEqual(
    filterCustomerSalesRows(enriched, { collectionStatus: "has_returns" }).map((r) => r.id),
    ["c1"],
  );
  assert.deepEqual(
    filterCustomerSalesRows(enriched, { excludeWalkIn: true }).map((r) => r.id),
    ["c1", "c2"],
  );
  assert.deepEqual(
    filterCustomerSalesRows(enriched, { minNetSales: 500 }).map((r) => r.id),
    ["c1"],
  );
  assert.deepEqual(
    filterCustomerSalesRows(enriched, { search: "771333" }).map((r) => r.id),
    ["c2"],
  );
});

test("recomputes customer sales metrics accurately after post-filtering", () => {
  const enriched = enrichCustomerSalesRows(sampleRows, info);
  const filtered = filterCustomerSalesRows(enriched, { excludeWalkIn: true });
  const metrics = recomputeCustomerSalesMetrics(filtered, {});
  assert.equal(metrics.customerCount, 2);
  assert.equal(metrics.invoiceCount, 6);
  assert.equal(metrics.netSalesAfterReturns, 1000);
  assert.equal(metrics.paidAmount, 850);
  assert.equal(metrics.remainingAmount, 150);
  assert.equal(metrics.collectionRate, 85);
  assert.equal(metrics.averageInvoice, 166.67);
  assert.equal(metrics.grossMarginAfterReturns, 380);
  assert.equal(metrics.marginPercentageAfterReturns, 38);
});
