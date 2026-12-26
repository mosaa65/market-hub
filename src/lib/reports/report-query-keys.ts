import type { ReportDefinition } from "./types";

/** مفاتيح React Query لكل التقارير: إبطال `reportKeys.all` يحدّث كل تقرير مفتوح. */
export const reportKeys = {
  all: ["reports"] as const,
  report: (reportId: string) => ["reports", reportId] as const,
  run: (reportId: string, kind: string, request: unknown) =>
    ["reports", reportId, kind, request] as const,
};

/** الجداول التي يتغير بتغيرها كل مصدر تقرير؛ أي تعديل فيها يُبطل التقرير فورًا. */
const SALES_TABLES = ["sales_invoices", "sales_invoice_items", "sales_returns"];
const PURCHASE_TABLES = ["purchase_invoices", "purchase_invoice_items"];
const STOCK_TABLES = ["stock_movements", "inventory"];

export function reportSourceTables(definition: ReportDefinition): string[] {
  const source = `${definition.dataProviderId} ${definition.dataSourceName ?? ""}`;
  if (source.includes("purchase")) return [...PURCHASE_TABLES, "supplier_payments"];
  if (source.includes("supplier")) return [...PURCHASE_TABLES, "supplier_payments"];
  if (source.includes("customer")) return [...SALES_TABLES, "customer_payments"];
  if (source.includes("classification")) return ["products"];
  if (source.includes("inventory") || source.includes("movement"))
    return [...STOCK_TABLES, "products"];
  if (definition.domain === "operations_audit") return [...SALES_TABLES, ...PURCHASE_TABLES];
  return SALES_TABLES;
}
