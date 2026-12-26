import { ReportRegistry } from "../registry";
import { reportKeys, reportSourceTables } from "../report-query-keys";

let failed = 0;
function check(name: string, ok: boolean) {
  if (!ok) {
    failed++;
    console.error(`✗ ${name}`);
  }
}

const key = reportKeys.run("rep-sales-product", "grouped", { page: 1 });
check(
  "run key is nested under the report key",
  key[0] === "reports" && key[1] === "rep-sales-product",
);

for (const definition of ReportRegistry.getAll()) {
  check(`${definition.id} has source tables`, reportSourceTables(definition).length > 0);
}
const sales = ReportRegistry.get("rep-sales-product");
check(
  "sales reports refresh on sales invoices",
  Boolean(sales) && reportSourceTables(sales!).includes("sales_invoices"),
);
const purchases = ReportRegistry.get("rep-purchases-register");
check(
  "purchase reports refresh on purchase invoices",
  Boolean(purchases) && reportSourceTables(purchases!).includes("purchase_invoices"),
);
const stock = ReportRegistry.get("rep-inventory-item-card");
check(
  "stock reports refresh on stock movements",
  Boolean(stock) && reportSourceTables(stock!).includes("stock_movements"),
);

if (failed) {
  console.error(`report-query-keys: ${failed} failed`);
  process.exit(1);
}
console.log("report-query-keys: all checks passed");
