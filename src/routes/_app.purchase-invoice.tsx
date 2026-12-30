import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { PurchaseInvoiceComposer } from "@/components/purchases/purchase-invoice-composer";
import { parseProductIdsParam } from "@/lib/notifications/alert-actions";

export const Route = createFileRoute("/_app/purchase-invoice")({
  head: () => ({ meta: [{ title: "فاتورة مشتريات — فورتيكس ERP" }] }),
  validateSearch: (
    search: Record<string, unknown>,
  ): { editId?: string; supplierId?: string; productId?: string; productIds?: string } => ({
    editId: typeof search.editId === "string" && search.editId ? search.editId : undefined,
    supplierId:
      typeof search.supplierId === "string" && search.supplierId ? search.supplierId : undefined,
    productId:
      typeof search.productId === "string" && search.productId ? search.productId : undefined,
    productIds:
      typeof search.productIds === "string" && search.productIds ? search.productIds : undefined,
  }),
  component: PurchaseInvoiceRoutePage,
});

function PurchaseInvoiceRoutePage() {
  const { editId, supplierId, productId, productIds } = Route.useSearch();
  const parsedProductIds = parseProductIdsParam(productIds);
  return (
    <ModuleGuard moduleId="purchases">
      <PurchaseInvoiceComposer
        editInvoiceId={editId}
        initialSupplierId={supplierId}
        initialProductId={productId}
        initialProductIds={parsedProductIds.length > 0 ? parsedProductIds : undefined}
      />
    </ModuleGuard>
  );
}
