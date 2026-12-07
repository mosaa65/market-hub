import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { PurchaseInvoiceComposer } from "@/components/purchases/purchase-invoice-composer";

export const Route = createFileRoute("/_app/purchase-invoice")({
  head: () => ({ meta: [{ title: "فاتورة مشتريات — فورتيكس ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { editId?: string } => ({
    editId: typeof search.editId === "string" && search.editId ? search.editId : undefined,
  }),
  component: PurchaseInvoiceRoutePage,
});

function PurchaseInvoiceRoutePage() {
  const { editId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="purchases">
      <PurchaseInvoiceComposer editInvoiceId={editId} />
    </ModuleGuard>
  );
}
