/** /purchase-returns/new — شاشة إنشاء مرتجع المشتريات. */
import { createFileRoute } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { CreateReturnPage } from "@/components/returns/create-return-page";

export const Route = createFileRoute("/_app/purchase-returns/new")({
  head: () => ({ meta: [{ title: "إنشاء مرتجع مشتريات — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="returns">
      <CreateReturnPage kind="purchase" />
    </ModuleGuard>
  ),
});
