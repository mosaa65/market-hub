import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { OwnerDrawingsRegister } from "@/components/owner-drawings/owner-drawings-register";

export const Route = createFileRoute("/_app/owner-drawings")({
  head: () => ({ meta: [{ title: "مسحوبات المالك — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="core">
      <OwnerDrawingsRouteContent />
    </ModuleGuard>
  ),
});

function OwnerDrawingsRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/owner-drawings") return <Outlet />;
  return <OwnerDrawingsRegister />;
}
