/**
 * /sales-returns/new — شاشة إنشاء مرتجع المبيعات («الفاتورة أولاً»).
 * يقبل `?invoiceId=` لفتح الشاشة مباشرة على فاتورة من سجل المبيعات.
 */
import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { CreateReturnPage } from "@/components/returns/create-return-page";

type ReturnNewSearch = { invoiceId?: string };

export const Route = createFileRoute("/_app/sales-returns/new")({
  head: () => ({ meta: [{ title: "إنشاء مرتجع مبيعات — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>): ReturnNewSearch => ({
    invoiceId:
      typeof search.invoiceId === "string" && search.invoiceId.trim()
        ? search.invoiceId.trim()
        : undefined,
  }),
  component: SalesReturnNewRoute,
});

function SalesReturnNewRoute() {
  const { invoiceId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="returns">
      <CreateReturnPage key={invoiceId ?? "new"} kind="sales" initialInvoiceId={invoiceId} />
    </ModuleGuard>
  );
}
