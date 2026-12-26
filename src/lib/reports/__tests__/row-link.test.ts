/**
 * اختبارات وجهة النقر على صف التقرير.
 * تشغيل: npx tsx src/lib/reports/__tests__/row-link.test.ts
 */
import assert from "node:assert/strict";
import { resolveRowLink } from "../row-link";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const sales = {
  id: "rep-sales-register",
  domain: "sales" as const,
  dataSourceName: "sales_register",
};
const purchases = {
  id: "rep-purchases-register",
  domain: "purchases" as const,
  dataSourceName: "purchase_register",
};

assert.deepEqual(resolveRowLink(sales, { invoice_id: A, customer_id: B })?.to, "/sales");
assert.deepEqual(resolveRowLink(sales, { invoice_id: A })?.search, { invoiceId: A });
assert.deepEqual(resolveRowLink(purchases, { invoice_id: A })?.to, "/purchases");

const byCustomer = resolveRowLink(sales, { customer_id: B, net_sales: 5 });
assert.equal(byCustomer?.to, "/statements/$entityType");
assert.deepEqual(byCustomer?.params, { entityType: "customer" });
assert.deepEqual(byCustomer?.search, { customerId: B });

const bySupplier = resolveRowLink(purchases, { supplier_id: B });
assert.deepEqual(bySupplier?.params, { entityType: "supplier" });
assert.deepEqual(bySupplier?.search, { entityId: B });

assert.deepEqual(resolveRowLink(sales, { product_id: A })?.search, {
  report: "rep-inventory-item-card",
  products: A,
});
// كشف حركة الصنف لا يفتح نفسه.
assert.equal(
  resolveRowLink(
    { id: "rep-inventory-item-card", domain: "inventory", dataSourceName: "stock_movements" },
    { product_id: A },
  ),
  null,
);
// معرّفات غير صالحة («walk-in» أو بلا مورد) لا تُفتح.
assert.equal(resolveRowLink(sales, { customer_id: "walk-in" }), null);
assert.equal(resolveRowLink(sales, {}), null);

// drillDown المعرّف في التقرير يتقدم على الاستنتاج.
const custom = resolveRowLink(
  {
    ...sales,
    drillDown: {
      route: "/sales-returns",
      idKey: "return_id",
      search: { returnId: "$id", tab: "items" },
    },
  },
  { return_id: A, invoice_id: B },
);
assert.deepEqual(custom, {
  to: "/sales-returns",
  search: { returnId: A, tab: "items" },
  label: "فتح التفاصيل",
});

console.log("row-link: all checks passed");
