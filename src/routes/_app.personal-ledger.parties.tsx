import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { PersonalLedgerPartiesPage } from "@/components/personal-ledger/personal-ledger-parties-page";

export const Route = createFileRoute("/_app/personal-ledger/parties")({
  head: () => ({ meta: [{ title: "أشخاص الدفتر الشخصي — Vortex ERP" }] }),
  component: PersonalLedgerPartiesRouteContent,
});

function PersonalLedgerPartiesRouteContent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname !== "/personal-ledger/parties") return <Outlet />;
  return <PersonalLedgerPartiesPage />;
}
