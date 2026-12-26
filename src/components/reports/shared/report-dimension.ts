import type { ReportDefinition } from "@/lib/reports/types";
import type { ReportDimensionKey } from "@/lib/reports/registry/groupby-registry";

export type SalesDimension = "product" | "customer" | "branch" | "warehouse" | "payment_method";
export type PurchaseDimension = "supplier" | "product" | "warehouse" | "payment_method";

const SALES_DIMENSIONS = new Set<string>([
  "product",
  "customer",
  "branch",
  "warehouse",
  "payment_method",
]);
const PURCHASE_DIMENSIONS = new Set<string>(["supplier", "product", "warehouse", "payment_method"]);

/** هل يُقرأ التقرير من بيانات المشتريات (المشتريات والموردون)؟ */
export function isPurchasesReport(definition: ReportDefinition): boolean {
  return (
    definition.dataProviderId === "dp-purchase-register" ||
    definition.domain === "purchases" ||
    definition.domain === "suppliers"
  );
}

/**
 * البعد الثابت للتقرير التجميعي. كل تقرير له تجميع واحد من تعريفه
 * («المبيعات حسب العميل» تقرير، و«حسب الصنف» تقرير آخر)، فلا يختاره المستخدم.
 *
 * يُقرأ `fixedDimension` من التعريف أولًا (عقد القسم 7.2)، ثم من معرّف التقرير
 * للتعريفات التي لم تُحدَّث بعد.
 */
export function resolveFixedDimension(definition: ReportDefinition): ReportDimensionKey {
  const purchases = isPurchasesReport(definition);
  const allowed = purchases ? PURCHASE_DIMENSIONS : SALES_DIMENSIONS;
  const declared =
    definition.fixedDimension ?? (definition as { customGroupBy?: string }).customGroupBy;
  if (declared && allowed.has(declared)) return declared as ReportDimensionKey;

  switch (definition.id) {
    case "rep-customers-sales-turnover":
    case "rep-sales-customer":
      return "customer";
    case "rep-sales-branch":
      return "branch";
    case "rep-sales-warehouse":
      return "warehouse";
    case "rep-sales-payment-method":
      return "payment_method";
    default:
      return purchases ? "supplier" : "product";
  }
}
