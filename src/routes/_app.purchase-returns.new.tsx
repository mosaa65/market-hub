/**
 * /purchase-returns/new — شاشة إنشاء مرتجع المشتريات («الفاتورة أولاً»).
 * يقبل `?invoiceId=` لفتح الشاشة مباشرة على فاتورة من سجل المشتريات.
 */
import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { CreateReturnPage } from "@/components/returns/create-return-page";

type ReturnNewSearch = { invoiceId?: string };

export const Route = createFileRoute("/_app/purchase-returns/new")({
  head: () => ({ meta: [{ title: "إنشاء مرتجع مشتريات — Vortex ERP" }] }),
  validateSearch: (search: Record<string, unknown>): ReturnNewSearch => ({
    invoiceId:
      typeof search.invoiceId === "string" && search.invoiceId.trim()
        ? search.invoiceId.trim()
        : undefined,
  }),
  component: PurchaseReturnNewRoute,
});

function PurchaseReturnNewRoute() {
  const { invoiceId } = Route.useSearch();
  return (
    <ModuleGuard moduleId="returns">
      <CreateReturnPage key={invoiceId ?? "new"} kind="purchase" initialInvoiceId={invoiceId} />
    </ModuleGuard>
  );
}
