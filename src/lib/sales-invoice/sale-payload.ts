import type { InvoiceLine } from "./index";

/** Map the invoice view model to the camelCase create-sale server contract. */
export function toCreateSaleItems(lines: InvoiceLine[]) {
  return lines.map((line) =>
    line.kind === "service"
      ? {
          productId: null,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          taxRate: Number(line.tax_rate ?? 0),
          isService: true,
          name: line.name,
        }
      : {
          productId: line.product_id,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          taxRate: Number(line.tax_rate),
          isService: line.is_service === true,
          name: line.name,
          batchId: line.batch_id ?? null,
          batchNumber: line.batch_number ?? null,
          uomId: line.uom_id ?? null,
        },
  );
}
