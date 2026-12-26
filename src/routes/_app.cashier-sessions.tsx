import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { CashierSessionsRegister } from "@/components/cashier/cashier-sessions-page";

/** E8 — سجل جلسات الكاشير. */
export const Route = createFileRoute("/_app/cashier-sessions")({
  head: () => ({ meta: [{ title: "جلسات الكاشير — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="pos">
      <CashierSessionsRouteContent />
    </ModuleGuard>
  ),
});

function CashierSessionsRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/cashier-sessions") return <Outlet />;
  return <CashierSessionsRegister />;
}
