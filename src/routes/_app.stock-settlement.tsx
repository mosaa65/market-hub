/**
 * /stock-settlement — واجهة التسوية الجردية الكاملة.
 *
 * واجهة مستقلة (وليست فورمًا منبثقًا) بأسلوب شاشات الاستلام الفاخرة:
 * مستودع → أصناف وجرد فعلي → ملخص واعتماد مع القيد المحاسبي المتوقع.
 */
import { createFileRoute, useSearch } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { StockSettlementForm } from "@/components/stock/stock-settlement-form";

export const Route = createFileRoute("/_app/stock-settlement")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { warehouseId?: string; productId?: string } => ({
    warehouseId: typeof search.warehouseId === "string" ? search.warehouseId : undefined,
    productId: typeof search.productId === "string" ? search.productId : undefined,
  }),
  head: () => ({ meta: [{ title: "التسوية الجردية — فورتيكس ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="core">
      <StockSettlementRoute />
    </ModuleGuard>
  ),
});

function StockSettlementRoute() {
  const { warehouseId, productId } = useSearch({ from: "/_app/stock-settlement" });
  return <StockSettlementForm initialWarehouseId={warehouseId} initialProductId={productId} />;
}
