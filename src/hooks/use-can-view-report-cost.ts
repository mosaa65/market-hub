import { useAuth } from "@/lib/auth";
import type { ReportDefinition } from "@/lib/reports/types";
import { isCostColumn } from "@/lib/reports/cost-visibility";

/** نفس قاعدة شاشة الأصناف وفاتورة البيع: المالك والمدير والمحاسب ومشرفو المنصة. */
export function useCanViewReportCost(): boolean {
  const { hasRole, isPlatformAdmin, isPlatformSuperadmin } = useAuth();
  return (
    isPlatformAdmin ||
    isPlatformSuperadmin ||
    hasRole("owner") ||
    hasRole("manager") ||
    hasRole("accountant")
  );
}

/**
 * تقارير المشتريات تعرض سعر الشراء كمحتوى أساسي لا كتكلفة داخلية، فلا تُطبق عليها القاعدة
 * هنا؛ الإخفاء للمبيعات والمخزون حيث التكلفة والهامش معلومة داخلية.
 */
export function shouldHideCostColumn(
  definition: Pick<ReportDefinition, "domain" | "dataProviderId">,
  columnKey: string,
  canViewCost: boolean,
): boolean {
  if (canViewCost) return false;
  const isPurchaseReport =
    definition.dataProviderId === "dp-purchase-register" ||
    definition.domain === "purchases" ||
    definition.domain === "suppliers";
  return !isPurchaseReport && isCostColumn(columnKey);
}
