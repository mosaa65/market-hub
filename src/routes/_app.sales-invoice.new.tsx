import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { SalesInvoiceComposer } from "@/components/sales/sales-invoice-composer";

export const Route = createFileRoute("/_app/sales-invoice/new")({
  head: () => ({ meta: [{ title: "فاتورة مبيعات — فورتيكس ERP" }] }),
  validateSearch: (search: Record<string, unknown>): { editId?: string; customerId?: string } => ({
    editId: typeof search.editId === "string" && search.editId ? search.editId : undefined,
    customerId:
      typeof search.customerId === "string" && search.customerId ? search.customerId : undefined,
  }),
  component: SalesInvoiceNewRoutePage,
});

function SalesInvoiceNewRoutePage() {
  const { editId, customerId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="core">
      <SalesInvoiceComposer editInvoiceId={editId} initialCustomerId={customerId} />
    </ModuleGuard>
  );
}
