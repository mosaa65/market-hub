import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { ModuleGuard } from "@/lib/modules";
import { PersonalLedgerRegister } from "@/components/personal-ledger/personal-ledger-register";

export const Route = createFileRoute("/_app/personal-ledger")({
  head: () => ({ meta: [{ title: "دفتر المالك الشخصي — Vortex ERP" }] }),
  component: () => (
    <ModuleGuard moduleId="core">
      <PersonalLedgerRouteContent />
    </ModuleGuard>
  ),
});

function PersonalLedgerRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/personal-ledger") return <Outlet />;
  return <PersonalLedgerRegister />;
}
